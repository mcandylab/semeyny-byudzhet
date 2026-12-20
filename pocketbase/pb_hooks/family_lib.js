/// <reference path="../pb_data/types.d.ts" />

// Shared helpers for family.pb.js. PocketBase runs every hook handler in its
// own context, so handlers load this module with require() instead of closures.

const PASSWORD_ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const INVITE_HOURS = 72;
const IMPORT_FORMAT = "semeyny-byudzhet/pocketbase-import@1";
const BUDGET_COLLECTIONS = ["expenses", "envelopes", "goals", "workday_overrides"];

function normalizeUsername(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeCode(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function formatCode(code) {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function generatePassword() {
  return $security.randomStringWithAlphabet(16, PASSWORD_ALPHABET);
}

function inHours(hours) {
  return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
}

function nowIso() {
  return new Date().toISOString();
}

// PocketBase date strings ("2026-11-20 00:00:00.000Z") as a calendar date.
function dateOnly(value) {
  return String(value || "").slice(0, 10);
}

function households(app) {
  return app.findAllRecords("households");
}

// The app serves one family: every command works with the only household.
function singleHousehold(app, createIfMissing) {
  const list = households(app);
  if (list.length > 1) throw new Error("В базе больше одной семьи, команда рассчитана на одну");
  if (list.length) return list[0];
  if (!createIfMissing) throw new Error("Семья ещё не создана. Запустите family:owner или family:import");
  const record = new Record(app.findCollectionByNameOrId("households"));
  record.set("name", "Семейный бюджет");
  record.set("tithe_rate", 10);
  app.save(record);
  createDefaultAccounts(app, record, 0);
  return record;
}

function findUser(app, username) {
  try {
    return app.findFirstRecordByData("users", "username", normalizeUsername(username));
  } catch {
    return null;
  }
}

function ownerOf(app, household) {
  const owners = app.findRecordsByFilter("users", "household = {:household} && role = 'owner'", "created", 1, 0, { household: household.id });
  return owners[0] || null;
}

function createInvite(app, household, author, hours) {
  const invite = new Record(app.findCollectionByNameOrId("invites"));
  invite.set("household", household.id);
  if (author) invite.set("created_by", author.id);
  invite.set("expires_at", inHours(hours || INVITE_HOURS));
  app.save(invite);
  return invite;
}

// Creates a member from a valid invite in one transaction and marks the invite used.
function joinByInvite(app, body) {
  const code = normalizeCode(body.code);
  const username = normalizeUsername(body.username);
  const password = String(body.password || "");
  const name = String(body.name || "").trim();
  if (code.length !== 8) throw new BadRequestError("Введите код приглашения из 8 символов");
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
    throw new BadRequestError("Логин: 3–32 символа, латиница, цифры, точка, дефис или подчёркивание");
  }
  if (password.length < 8) throw new BadRequestError("Пароль должен быть не короче 8 символов");
  if (body.passwordConfirm !== undefined && body.passwordConfirm !== password) {
    throw new BadRequestError("Пароли не совпадают");
  }

  let user;
  app.runInTransaction((txApp) => {
    let invite;
    try {
      invite = txApp.findFirstRecordByData("invites", "code", code);
    } catch {
      throw new BadRequestError("Код приглашения не найден");
    }
    if (invite.getString("used_by") || invite.getString("used_at")) throw new BadRequestError("Этот код уже использован");
    if (invite.getString("expires_at") <= new DateTime().string()) throw new BadRequestError("Срок действия кода истёк");
    if (findUser(txApp, username)) throw new BadRequestError("Этот логин уже занят");

    user = new Record(txApp.findCollectionByNameOrId("users"));
    user.set("username", username);
    user.set("name", name || username);
    user.set("household", invite.getString("household"));
    user.set("role", "member");
    user.set("verified", true);
    user.setPassword(password);
    txApp.save(user);

    invite.set("used_by", user.id);
    invite.set("used_at", nowIso());
    txApp.save(invite);
  });
  return user;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

// "12 450 ₽" without Intl, which the JS runtime of PocketBase does not localize.
function rubles(value) {
  const [whole, cents] = String(round2(Math.abs(value))).split(".");
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ")}${cents ? `,${cents.padEnd(2, "0")}` : ""} ₽`;
}

// A record of the signed-in user's household, or 404 for anything else.
function ownRecord(app, auth, collection, id, missing) {
  let record;
  try {
    record = app.findRecordById(collection, String(id || ""));
  } catch {
    throw new NotFoundError(missing);
  }
  if (record.getString("household") !== auth.getString("household")) throw new NotFoundError(missing);
  return record;
}

const ownEnvelope = (app, auth, id) => ownRecord(app, auth, "envelopes", id, "Конверт не найден");
const ownAccount = (app, auth, id) => ownRecord(app, auth, "accounts", id, "Счёт не найден");

// The first account of the household that is not archived: where money goes
// when nobody said where (agents, operations recorded before accounts existed).
function mainAccount(app, householdId) {
  const list = app.findRecordsByFilter("accounts", "household = {:household} && archived = false", "position,created", 1, 0, { household: householdId });
  if (!list.length) throw new BadRequestError("Сначала добавьте счёт: деньги должны где-то лежать");
  return list[0];
}

// The account named in a request, or the main one when none is named.
function chosenAccount(app, auth, id) {
  return id ? ownAccount(app, auth, id) : mainAccount(app, auth.getString("household"));
}

// Adds `change` to the balance of an envelope or an account that is not archived.
// Money only leaves where there is enough of it; `refusal(title, left)` explains the shortage.
function moveMoney(txApp, record, change, refusal) {
  const title = record.getString("name");
  const what = record.collection().name === "accounts" ? "Счёт" : "Конверт";
  if (record.getBool("archived")) throw new BadRequestError(`${what} «${title}» в архиве. Верните его из архива, чтобы менять остаток`);
  const balance = record.getFloat("balance");
  if (change < 0 && -change > balance) throw new BadRequestError(refusal(title, rubles(balance)));
  record.set("balance", round2(balance + change));
  txApp.save(record);
}

const shortIn = (where) => (title, left) => `${where} «${title}» недостаточно: есть ${left}`;
const envelopeShort = shortIn("В конверте");
const accountShort = shortIn("На счёте");

const OPERATION_NAMES = { purchase: "Покупка", deposit: "Пополнение", transfer: "Перевод", account_transfer: "Перевод между счетами" };

// The records an operation changed, for the app to update its cache.
function moved(parts) {
  const result = {};
  Object.keys(parts).forEach((key) => { if (parts[key]) result[key] = parts[key]; });
  return result;
}

// A purchase takes money out of an envelope and an account, a deposit puts it
// into both, a transfer moves it between two envelopes or between two accounts.
// The operation and the new balances are saved in one transaction, so envelopes
// and accounts always hold the same money.
function recordOperation(app, auth, body) {
  const type = Object.keys(OPERATION_NAMES).includes(body.type) ? body.type : "";
  if (!type) throw new BadRequestError("Выберите покупку, пополнение или перевод");
  const amount = round2(Number(body.amount));
  if (!(amount > 0)) throw new BadRequestError("Укажите сумму больше нуля");
  if (amount > 100000000) throw new BadRequestError("Слишком большая сумма");
  const date = String(body.date || "");
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)) throw new BadRequestError("Укажите дату операции");
  const days = type === "purchase" ? Math.round(Number(body.days) || 0) : 0;
  if (days < 0 || days > 366) throw new BadRequestError("Дней покупки: от 0 до 366");
  const name = String(body.name || "").trim().slice(0, 200) || OPERATION_NAMES[type];

  const parts = { operation: null, envelope: null, toEnvelope: null, account: null, toAccount: null };
  app.runInTransaction((txApp) => {
    const operation = new Record(txApp.findCollectionByNameOrId("operations"));
    if (type === "account_transfer") {
      parts.account = ownAccount(txApp, auth, body.account);
      parts.toAccount = ownAccount(txApp, auth, body.to_account);
      if (parts.toAccount.id === parts.account.id) throw new BadRequestError("Выберите другой счёт, куда переводить");
      moveMoney(txApp, parts.account, -amount, accountShort);
      moveMoney(txApp, parts.toAccount, amount);
    } else if (type === "transfer") {
      parts.envelope = ownEnvelope(txApp, auth, body.envelope);
      parts.toEnvelope = ownEnvelope(txApp, auth, body.to_envelope);
      if (parts.toEnvelope.id === parts.envelope.id) throw new BadRequestError("Выберите другой конверт, куда переводить");
      moveMoney(txApp, parts.envelope, -amount, envelopeShort);
      moveMoney(txApp, parts.toEnvelope, amount);
    } else {
      parts.envelope = ownEnvelope(txApp, auth, body.envelope);
      parts.account = chosenAccount(txApp, auth, body.account);
      const change = type === "deposit" ? amount : -amount;
      moveMoney(txApp, parts.envelope, change, envelopeShort);
      moveMoney(txApp, parts.account, change, accountShort);
    }
    if (parts.envelope) {
      operation.set("envelope", parts.envelope.id);
      operation.set("envelope_name", parts.envelope.getString("name"));
    }
    if (parts.toEnvelope) {
      operation.set("to_envelope", parts.toEnvelope.id);
      operation.set("to_envelope_name", parts.toEnvelope.getString("name"));
    }
    if (parts.account) {
      operation.set("account", parts.account.id);
      operation.set("account_name", parts.account.getString("name"));
    }
    if (parts.toAccount) {
      operation.set("to_account", parts.toAccount.id);
      operation.set("to_account_name", parts.toAccount.getString("name"));
    }
    operation.set("type", type);
    operation.set("name", name);
    operation.set("amount", amount);
    operation.set("days", days);
    operation.set("date", `${date} 00:00:00.000Z`);
    operation.set("created_by", auth.id);
    txApp.save(operation);
    parts.operation = operation;
  });
  return moved(parts);
}

// Undo puts the money back where it was: a purchase returns to its envelope and
// account, a deposit leaves both, a transfer goes back to where it came from.
function undoOperation(app, auth, id) {
  const parts = { envelope: null, toEnvelope: null, account: null, toAccount: null };
  app.runInTransaction((txApp) => {
    let operation;
    try {
      operation = txApp.findRecordById("operations", String(id || ""));
    } catch {
      throw new NotFoundError("Операция не найдена");
    }
    const type = operation.getString("type");
    const amount = operation.getFloat("amount");
    if (type === "account_transfer") {
      parts.account = ownAccount(txApp, auth, operation.getString("account"));
      parts.toAccount = ownAccount(txApp, auth, operation.getString("to_account"));
      moveMoney(txApp, parts.toAccount, -amount, (title, left) => `Нельзя отменить перевод: на счёте «${title}» осталось ${left}`);
      moveMoney(txApp, parts.account, amount);
    } else if (type === "transfer") {
      parts.envelope = ownEnvelope(txApp, auth, operation.getString("envelope"));
      parts.toEnvelope = ownEnvelope(txApp, auth, operation.getString("to_envelope"));
      moveMoney(txApp, parts.toEnvelope, -amount, (title, left) => `Нельзя отменить перевод: в «${title}» осталось ${left}`);
      moveMoney(txApp, parts.envelope, amount);
    } else {
      parts.envelope = ownEnvelope(txApp, auth, operation.getString("envelope"));
      parts.account = chosenAccount(txApp, auth, operation.getString("account"));
      const deposit = type === "deposit";
      moveMoney(txApp, parts.envelope, deposit ? -amount : amount, (title, left) => `Нельзя отменить пополнение: в «${title}» осталось ${left}`);
      moveMoney(txApp, parts.account, deposit ? -amount : amount, (title, left) => `Нельзя отменить пополнение: на счёте «${title}» осталось ${left}`);
    }
    txApp.delete(operation);
  });
  return moved(parts);
}

// Sets the balance of an envelope by hand. The difference comes from an account
// or goes back to it, so the money stays on accounts; it is not in the history.
function setEnvelopeBalance(app, auth, id, body) {
  const balance = round2(Number(body.balance));
  if (!(balance >= 0)) throw new BadRequestError("Укажите остаток: ноль или больше");
  if (balance > 100000000) throw new BadRequestError("Слишком большая сумма");
  const parts = { envelope: null, account: null };
  app.runInTransaction((txApp) => {
    parts.envelope = ownEnvelope(txApp, auth, id);
    const change = round2(balance - parts.envelope.getFloat("balance"));
    if (!change) return;
    parts.account = chosenAccount(txApp, auth, body.account);
    moveMoney(txApp, parts.envelope, change);
    moveMoney(txApp, parts.account, change, (title, left) => `На счёте «${title}» только ${left}: столько из конверта не убрать. Выберите другой счёт`);
  });
  return moved(parts);
}

// Money has to lie somewhere: a new household starts with an account and cash.
function createDefaultAccounts(app, household, balance) {
  const collection = app.findCollectionByNameOrId("accounts");
  const accounts = [
    { name: "Основной счёт", kind: "account", balance: round2(balance || 0) },
    { name: "Наличные", kind: "cash", balance: 0 }
  ].map((values, position) => {
    const record = new Record(collection);
    record.set("household", household.id);
    record.set("name", values.name);
    record.set("kind", values.kind);
    record.set("balance", values.balance);
    record.set("position", position);
    app.save(record);
    return record;
  });
  return accounts[0];
}

// Operations point at envelopes and accounts without cascading, so a record
// with history is archived instead of deleted (pb_hooks/family.pb.js).
function refuseDeleteWithHistory(app, record) {
  const accounts = record.collection().name === "accounts";
  const filter = accounts ? "account = {:id} || to_account = {:id}" : "envelope = {:id} || to_envelope = {:id}";
  if (app.findRecordsByFilter("operations", filter, "", 1, 0, { id: record.id }).length) {
    throw new BadRequestError(`У ${accounts ? "счёта" : "конверта"} «${record.getString("name")}» есть операции, его можно только убрать в архив`);
  }
}

function categoryIds(app) {
  const ids = {};
  app.findAllRecords("categories").forEach((record) => { ids[record.getString("code")] = record.id; });
  return ids;
}

function householdRecords(app, collection, household, sort) {
  return app.findRecordsByFilter(collection, "household = {:household}", sort || "", 0, 0, { household: household.id });
}

function countBudgetRecords(app, household) {
  return BUDGET_COLLECTIONS.reduce((total, name) => total + householdRecords(app, name, household).length, 0);
}

function deleteBudgetRecords(app, household) {
  // Operations first: envelopes and accounts with history cannot be deleted.
  app.findRecordsByFilter("operations", "envelope.household = {:household} || account.household = {:household}", "", 0, 0, { household: household.id })
    .forEach((operation) => app.delete(operation));
  BUDGET_COLLECTIONS.forEach((name) => householdRecords(app, name, household).forEach((record) => app.delete(record)));
}

function saveNew(app, collectionName, values, created) {
  const record = new Record(app.findCollectionByNameOrId(collectionName));
  Object.keys(values).forEach((key) => record.set(key, values[key]));
  if (created) {
    const stamp = new DateTime(created).string();
    record.setRaw("created", stamp);
    record.setRaw("updated", stamp);
  }
  app.save(record);
  return record;
}

// Imports the file written by scripts/legacy-export.mjs into the only household.
function importBudget(app, data, replace) {
  if (data.format !== IMPORT_FORMAT) throw new Error(`Ожидался файл формата ${IMPORT_FORMAT}`);
  const counts = { expenses: 0, expense_payments: 0, envelopes: 0, accounts: 0, operations: 0, goals: 0, workday_overrides: 0 };

  app.runInTransaction((txApp) => {
    const household = singleHousehold(txApp, true);
    const existing = countBudgetRecords(txApp, household);
    if (existing && !replace) {
      throw new Error(`В семье уже есть ${existing} записей бюджета. Для повторного переноса добавьте --replace`);
    }
    if (existing) deleteBudgetRecords(txApp, household);

    household.set("salary", data.household.salary);
    household.set("tithe_rate", data.household.tithe_rate);
    household.set("credit_note", data.household.credit_note);
    txApp.save(household);

    const categories = categoryIds(txApp);
    const category = (code) => {
      if (!categories[code]) throw new Error(`Неизвестная категория: ${code}`);
      return categories[code];
    };

    data.expenses.forEach((item) => {
      const expense = saveNew(txApp, "expenses", {
        household: household.id,
        category: category(item.category),
        name: item.name,
        amount: item.amount,
        payday: item.payday,
        position: item.position
      }, item.created);
      counts.expenses += 1;
      item.paid_months.forEach((month) => {
        saveNew(txApp, "expense_payments", { expense: expense.id, month });
        counts.expense_payments += 1;
      });
    });

    const envelopes = {};
    data.envelopes.forEach((item) => {
      envelopes[item.key] = saveNew(txApp, "envelopes", {
        household: household.id,
        category: category(item.category),
        name: item.name,
        balance: item.balance,
        archived: item.archived,
        position: item.position
      }, item.created).id;
      counts.envelopes += 1;
    });

    // The old app knew no accounts: all its money goes to the main account.
    householdRecords(txApp, "accounts", household).forEach((record) => txApp.delete(record));
    const total = data.envelopes.reduce((sum, item) => sum + (Number(item.balance) || 0), 0);
    const main = createDefaultAccounts(txApp, household, total);
    counts.accounts = 2;

    data.operations.forEach((item, index) => {
      if (!envelopes[item.envelope]) throw new Error(`Операция ${item.key} ссылается на неизвестный конверт`);
      // Without a legacy timestamp keep the original order with millisecond steps.
      const created = item.created || new Date(Date.now() - (data.operations.length - index)).toISOString();
      saveNew(txApp, "operations", {
        envelope: envelopes[item.envelope],
        envelope_name: item.envelope_name,
        account: main.id,
        account_name: main.getString("name"),
        type: item.type,
        name: item.name,
        amount: item.amount,
        days: item.days,
        date: `${item.date} 00:00:00.000Z`
      }, created);
      counts.operations += 1;
    });

    data.goals.forEach((item) => {
      saveNew(txApp, "goals", {
        household: household.id,
        name: item.name,
        target: item.target,
        saved: item.saved,
        planned: item.planned,
        due_date: item.due_date ? `${item.due_date} 00:00:00.000Z` : "",
        payday: item.payday,
        closed: item.closed,
        position: item.position
      }, item.created);
      counts.goals += 1;
    });

    data.workday_overrides.forEach((item) => {
      saveNew(txApp, "workday_overrides", {
        household: household.id,
        month: item.month,
        first_days: item.first_days,
        second_days: item.second_days
      });
      counts.workday_overrides += 1;
    });
  });
  return counts;
}

// Rebuilds the state in the old app's backup format (the file "Скачать копию"
// produces), so a migration can be compared with the source or rolled back.
function exportBudget(app) {
  const household = singleHousehold(app, false);
  const codes = {};
  app.findAllRecords("categories").forEach((record) => { codes[record.id] = record.getString("code"); });

  const paid = {};
  const expenses = householdRecords(app, "expenses", household, "position,created");
  expenses.forEach((expense) => {
    paid[expense.id] = app.findRecordsByFilter("expense_payments", "expense = {:expense}", "month", 0, 0, { expense: expense.id })
      .map((payment) => payment.getString("month"));
  });

  const envelopes = householdRecords(app, "envelopes", household, "position,created");
  const operations = [];
  envelopes.forEach((envelope) => {
    app.findRecordsByFilter("operations", "envelope = {:envelope}", "", 0, 0, { envelope: envelope.id }).forEach((operation) => operations.push(operation));
  });
  operations.sort((a, b) => a.getString("created").localeCompare(b.getString("created")) || a.id.localeCompare(b.id));

  const workdays = {};
  householdRecords(app, "workday_overrides", household, "month").forEach((record) => {
    workdays[record.getString("month")] = { first: record.getInt("first_days"), second: record.getInt("second_days") };
  });

  const all = [household, ...expenses, ...envelopes, ...operations];
  const updatedAt = all.map((record) => record.getString("updated")).filter(Boolean).sort().pop() || "";
  const now = new Date();

  return {
    version: 1,
    month: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`,
    settings: { salary: household.getFloat("salary"), titheRate: household.getFloat("tithe_rate") },
    workdays,
    expenses: expenses.map((expense) => ({
      id: expense.id,
      name: expense.getString("name"),
      amount: expense.getFloat("amount"),
      payday: Number(expense.getString("payday")),
      category: codes[expense.getString("category")],
      paidMonths: paid[expense.id]
    })),
    balances: envelopes.filter((envelope) => !envelope.getBool("archived")).map((envelope) => ({
      id: envelope.id,
      name: envelope.getString("name"),
      amount: envelope.getFloat("balance"),
      category: codes[envelope.getString("category")]
    })),
    goals: householdRecords(app, "goals", household, "position,created").map((goal) => ({
      id: goal.id,
      name: goal.getString("name"),
      target: goal.getFloat("target"),
      saved: goal.getFloat("saved"),
      planned: goal.getFloat("planned"),
      dueDate: dateOnly(goal.getString("due_date")),
      payday: Number(goal.getString("payday")) || 0,
      closed: goal.getBool("closed")
    })),
    // The old app knows only purchases and deposits: a transfer becomes both.
    purchases: operations.flatMap((operation) => {
      const entry = {
        id: operation.id,
        type: operation.getString("type"),
        name: operation.getString("name"),
        amount: operation.getFloat("amount"),
        balanceId: operation.getString("envelope"),
        balanceName: operation.getString("envelope_name"),
        days: operation.getInt("days"),
        date: dateOnly(operation.getString("date"))
      };
      if (entry.type !== "transfer") return [entry];
      return [
        { ...entry, id: `${entry.id}-out`, type: "purchase" },
        { ...entry, id: `${entry.id}-in`, type: "deposit", balanceId: operation.getString("to_envelope"), balanceName: operation.getString("to_envelope_name") }
      ];
    }),
    creditNote: household.getString("credit_note"),
    updatedAt: updatedAt ? updatedAt.replace(" ", "T") : now.toISOString()
  };
}

module.exports = {
  INVITE_HOURS,
  createInvite,
  exportBudget,
  findUser,
  formatCode,
  generatePassword,
  importBudget,
  joinByInvite,
  normalizeUsername,
  ownerOf,
  recordOperation,
  refuseDeleteWithHistory,
  setEnvelopeBalance,
  singleHousehold,
  undoOperation
};
