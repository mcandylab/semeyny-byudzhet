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

function validateGoalSchedule(record) {
  const schedule = JSON.parse(record.getString("schedule") || "null");
  if (schedule === null) return;
  if (!Array.isArray(schedule)) throw new BadRequestError("Укажите даты и суммы взносов");
  const ids = new Set();
  const entries = schedule.map((item, index) => {
    const id = item?.id || `entry-${index + 1}`;
    const date = item?.date;
    const value = new Date(`${date}T00:00:00.000Z`);
    const cents = Math.round(item?.amount * 100);
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith("0000")
      || !Number.isFinite(value.valueOf()) || value.toISOString().slice(0, 10) !== date
      || typeof item.amount !== "number" || !Number.isSafeInteger(cents) || cents <= 0) {
      throw new BadRequestError("Укажите дату и положительную сумму для каждого взноса");
    }
    if (typeof id !== "string" || !/^[a-zA-Z0-9-]{1,60}$/.test(id) || ids.has(id)) {
      throw new BadRequestError("Проверьте список взносов");
    }
    ids.add(id);
    return { id, date, amount: cents / 100 };
  });
  entries.sort((a, b) => a.date.localeCompare(b.date));
  record.set("schedule", entries);
}

// "12 450 ₽" without Intl, which the JS runtime of PocketBase does not localize.
function rubles(value) {
  const [whole, cents] = String(round2(Math.abs(value))).split(".");
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ")}${cents ? `,${cents.padEnd(2, "0")}` : ""} ₽`;
}

// An envelope of the signed-in user's household, or 404 for anything else.
function ownEnvelope(app, auth, id) {
  let envelope;
  try {
    envelope = app.findRecordById("envelopes", String(id || ""));
  } catch {
    throw new NotFoundError("Конверт не найден");
  }
  if (envelope.getString("household") !== auth.getString("household")) throw new NotFoundError("Конверт не найден");
  return envelope;
}

function moveListItem(app, auth, collection, { id, target, side }, groupOf, missingMessage) {
  if (id === target || !["before", "after"].includes(side)) throw new BadRequestError("Выберите новое место");
  const updated = [];
  app.runInTransaction((txApp) => {
    const items = txApp.findRecordsByFilter(collection, "household = {:household}", "position,created,id", 0, 0,
      { household: auth.getString("household") });
    const dragged = items.find(item => item.id === id);
    const group = dragged ? groupOf(dragged) : null;
    if (group === null) throw new NotFoundError(missingMessage);
    const sameGroup = item => groupOf(item) === group;
    const ordered = items.filter(item => sameGroup(item) && item.id !== id);
    const index = ordered.findIndex(item => item.id === target);
    if (index === -1) throw new BadRequestError("Порядок изменился. Попробуйте ещё раз");
    ordered.splice(index + (side === "after" ? 1 : 0), 0, dragged);

    // Keep the saved slots of the other groups when filling this group's slots.
    let slot = 0;
    items.forEach((item, position) => {
      const record = sameGroup(item) ? ordered[slot++] : item;
      if (record.getInt("position") === position) return;
      record.set("position", position);
      txApp.save(record);
      updated.push(record);
    });
  });
  return updated;
}

function moveEnvelope(app, auth, form) {
  return moveListItem(app, auth, "envelopes", form,
    item => item.getBool("archived") ? null : item.getFloat("balance") === 0, "Конверт не найден");
}

function moveGoal(app, auth, form) {
  return moveListItem(app, auth, "goals", form, item => item.getBool("closed"), "Цель не найдена");
}

// Adds `change` to the balance of an envelope that is not archived. Money only
// leaves an envelope that has enough of it; `refusal(title, left)` explains the shortage.
function moveMoney(txApp, envelope, change, refusal) {
  const title = envelope.getString("name");
  if (envelope.getBool("archived")) throw new BadRequestError(`Конверт «${title}» в архиве. Верните его из архива, чтобы менять остаток`);
  const balance = envelope.getFloat("balance");
  if (change < 0 && -change > balance) throw new BadRequestError(refusal(title, rubles(balance)));
  envelope.set("balance", round2(balance + change));
  txApp.save(envelope);
}

// A purchase takes money out of an envelope, a deposit puts it in, a transfer
// moves it from one envelope to another. The operation and the new balances are
// saved in one transaction, so they can never disagree.
function recordOperation(app, auth, body) {
  const type = ["purchase", "deposit", "transfer"].includes(body.type) ? body.type : "";
  if (!type) throw new BadRequestError("Выберите покупку, пополнение или перевод");
  const amount = round2(Number(body.amount));
  if (!(amount > 0)) throw new BadRequestError("Укажите сумму больше нуля");
  if (amount > 100000000) throw new BadRequestError("Слишком большая сумма");
  const date = String(body.date || "");
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)) throw new BadRequestError("Укажите дату операции");
  const days = type === "purchase" ? Math.round(Number(body.days) || 0) : 0;
  if (days < 0 || days > 366) throw new BadRequestError("Дней покупки: от 0 до 366");
  const name = String(body.name || "").trim().slice(0, 200);
  const incomeId = String(body.other_income || "");
  const paydayId = String(body.payday_actual || "");
  const moneyAccountId = String(body.money_account || "");
  const toMoneyAccountId = String(body.to_money_account || "");
  if ((incomeId || paydayId) && type !== "deposit") throw new BadRequestError("Доход можно распределить только пополнением конверта");
  if (moneyAccountId && type === "transfer") throw new BadRequestError("Укажите перевод между конвертами");
  if (toMoneyAccountId && (type !== "purchase" || moneyAccountId)) throw new BadRequestError("Укажите перевод из конверта на счёт");

  let operation;
  let envelope;
  let toEnvelope = null;
  app.runInTransaction((txApp) => {
    envelope = ownEnvelope(txApp, auth, body.envelope);
    operation = new Record(txApp.findCollectionByNameOrId("operations"));
    const source = resolveAllocationSource(txApp, auth, incomeId, paydayId, amount);
    if (source.income) operation.set("other_income", source.income.id);
    if (source.payday) {
      operation.set("payday_actual", source.payday.id);
      operation.set("payday_deposit", true);
    }
    if (moneyAccountId) {
      const account = ownMoneyAccount(txApp, auth.getString("household"), moneyAccountId);
      operation.set("money_account", account.id);
      operation.set("money_account_name", moneyAccountName(account));
    }
    if (toMoneyAccountId) {
      const account = ownMoneyAccount(txApp, auth.getString("household"), toMoneyAccountId);
      operation.set("to_money_account", account.id);
      operation.set("to_money_account_name", moneyAccountName(account));
    }
    if (type === "transfer") {
      toEnvelope = ownEnvelope(txApp, auth, body.to_envelope);
      if (toEnvelope.id === envelope.id) throw new BadRequestError("Выберите другой конверт, куда переводить");
      moveMoney(txApp, envelope, -amount, (title, left) => `В конверте «${title}» недостаточно: есть ${left}`);
      moveMoney(txApp, toEnvelope, amount);
      operation.set("to_envelope", toEnvelope.id);
      operation.set("to_envelope_name", toEnvelope.getString("name"));
    } else {
      moveMoney(txApp, envelope, type === "deposit" ? amount : -amount, (title, left) => `В конверте «${title}» недостаточно: есть ${left}`);
    }
    operation.set("envelope", envelope.id);
    operation.set("envelope_name", envelope.getString("name"));
    operation.set("type", type);
    const defaultName = source.name || (toMoneyAccountId ? "Перевод на счёт"
      : { purchase: "Покупка", deposit: "Пополнение", transfer: "Перевод" }[type]);
    operation.set("name", name || defaultName);
    operation.set("amount", amount);
    operation.set("days", days);
    operation.set("date", `${date} 00:00:00.000Z`);
    operation.set("created_by", auth.id);
    txApp.save(operation);
  });
  return toEnvelope ? { operation, envelope, toEnvelope } : { operation, envelope };
}

// Undo returns the money of a purchase to its envelope, takes a deposit back out,
// or moves a transfer back to the envelope it came from.
function undoOperation(app, auth, id) {
  let envelope;
  let toEnvelope = null;
  app.runInTransaction((txApp) => {
    let operation;
    try {
      operation = txApp.findRecordById("operations", String(id || ""));
    } catch {
      throw new NotFoundError("Операция не найдена");
    }
    envelope = ownEnvelope(txApp, auth, operation.getString("envelope"));
    const type = operation.getString("type");
    const amount = operation.getFloat("amount");
    if (type === "transfer") {
      toEnvelope = ownEnvelope(txApp, auth, operation.getString("to_envelope"));
      moveMoney(txApp, toEnvelope, -amount, (title, left) => `Нельзя отменить перевод: в «${title}» осталось ${left}`);
      moveMoney(txApp, envelope, amount);
    } else {
      const deposit = type === "deposit";
      moveMoney(txApp, envelope, deposit ? -amount : amount, (title, left) => `Нельзя отменить пополнение: в «${title}» осталось ${left}`);
    }
    txApp.delete(operation);
  });
  return toEnvelope ? { envelope, toEnvelope } : { envelope };
}

// The same top-up can only come from one payday. Save the receipt and the
// deposit assignments together, without changing any envelope balances.
function savePaydayActual(app, auth, body) {
  const { month, payday, received, goalsAllocated, depositIds, updated } = body;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !["5", "20"].includes(payday)) {
    throw new BadRequestError("Выберите выплату");
  }
  if (![received, goalsAllocated].every(amount => Number.isFinite(amount) && amount >= 0 && amount <= 100000000)) {
    throw new BadRequestError("Укажите суммы от 0 до 100 000 000 ₽");
  }
  if (!Array.isArray(depositIds) || !depositIds.every(id => typeof id === "string" && /^[a-z0-9]{15}$/.test(id))) {
    throw new BadRequestError("Проверьте выбранные пополнения");
  }

  const household = auth.getString("household");
  const selected = new Set(depositIds);
  const operations = [];
  let actual;
  app.runInTransaction((txApp) => {
    [actual] = txApp.findRecordsByFilter(
      "payday_actuals", "household = {:household} && month = {:month} && payday = {:payday}", "", 1, 0,
      { household, month, payday }
    );
    if ((actual ? actual.getString("updated") : "") !== updated) {
      throw new BadRequestError("Выплата изменилась. Откройте её заново");
    }
    if (!actual) {
      actual = new Record(txApp.findCollectionByNameOrId("payday_actuals"));
      actual.set("household", household);
      actual.set("month", month);
      actual.set("payday", payday);
    }
    actual.set("received", round2(received));
    actual.set("goals_allocated", round2(goalsAllocated));
    txApp.save(actual);

    const assigned = txApp.findRecordsByFilter("operations", "payday_actual = {:id}", "", 0, 0, { id: actual.id });
    for (const operation of assigned) {
      if (selected.delete(operation.id) || operation.getBool("payday_deposit")) continue;
      operation.set("payday_actual", "");
      txApp.save(operation);
      operations.push(operation);
    }
    for (const id of selected) {
      const [operation] = txApp.findRecordsByFilter(
        "operations", "id = {:id} && type = 'deposit' && envelope.household = {:household}", "", 1, 0,
        { id, household }
      );
      if (!operation) throw new BadRequestError("Одно из пополнений больше недоступно");
      if (operation.getString("payday_actual")) throw new BadRequestError("Одно из пополнений уже учтено в другой выплате");
      if (operation.getString("other_income")) throw new BadRequestError("Одно из пополнений уже учтено в другом доходе");
      operation.set("payday_actual", actual.id);
      txApp.save(operation);
      operations.push(operation);
    }
  });
  return { actual, operations };
}

// A transfer is a single record, so it always affects both account balances.
function recordAccountOperation(app, auth, body) {
  const { type, amount, date } = body;
  const labels = { purchase: "Расход", deposit: "Пополнение", transfer: "Перевод" };
  if (!["purchase", "deposit", "transfer"].includes(type)) throw new BadRequestError("Выберите тип операции");
  const rounded = round2(amount);
  if (!Number.isFinite(amount) || amount > 100000000 || rounded <= 0) throw new BadRequestError("Укажите сумму от 0,01 до 100 000 000 ₽");
  if (typeof date !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)) {
    throw new BadRequestError("Укажите дату операции");
  }
  const day = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(day.valueOf()) || day.toISOString().slice(0, 10) !== date) throw new BadRequestError("Укажите дату операции");

  const incomeId = String(body.other_income || "");
  const paydayId = String(body.payday_actual || "");
  if ((incomeId || paydayId) && type !== "deposit") throw new BadRequestError("Доход можно зачислить только пополнением счёта");
  const household = auth.getString("household");
  let operation;
  app.runInTransaction((txApp) => {
    const from = ownMoneyAccount(txApp, household, body.account);
    const to = type === "transfer" ? ownMoneyAccount(txApp, household, body.toAccount) : null;
    if (to?.id === from.id) throw new BadRequestError("Выберите другой счёт");
    const source = resolveAllocationSource(txApp, auth, incomeId, paydayId, rounded);

    operation = new Record(txApp.findCollectionByNameOrId("money_account_operations"));
    operation.set("household", household);
    operation.set("account", from.id);
    operation.set("to_account", to ? to.id : "");
    operation.set("type", type);
    operation.set("amount", rounded);
    operation.set("name", (String(body.name || "").trim() || source.name || labels[type]).slice(0, 120));
    operation.set("date", `${date} 00:00:00.000Z`);
    if (source.income) operation.set("other_income", source.income.id);
    if (source.payday) operation.set("payday_actual", source.payday.id);
    txApp.save(operation);
  });
  return operation;
}

function ownMoneyAccount(app, household, id) {
  const [account] = app.findRecordsByFilter("money_accounts", "id = {:id} && household = {:household}", "", 1, 0, { id: String(id || ""), household });
  if (!account) throw new NotFoundError("Карта или счёт не найдены");
  return account;
}

function moneyAccountName(account) {
  const subtitle = account.getString("subtitle");
  return account.getString("name") + (subtitle ? " · " + subtitle : "");
}

function ownOtherIncome(app, auth, id) {
  const household = auth.getString("household");
  const [income] = app.findRecordsByFilter("other_income", "id = {:id} && household = {:household}", "", 1, 0, { id, household });
  if (!income) throw new NotFoundError("Доход не найден");
  return income;
}

function allocatedOtherIncome(app, id) {
  const deposits = app.findRecordsByFilter("operations", "other_income = {:id} && type = 'deposit'", "", 0, 0, { id });
  const contributions = app.findRecordsByFilter("income_goal_contributions", "income = {:id}", "", 0, 0, { id });
  const accountDeposits = app.findRecordsByFilter("money_account_operations", "other_income = {:id} && type = 'deposit'", "", 0, 0, { id });
  return [...deposits, ...contributions, ...accountDeposits].reduce((sum, item) => sum + Math.round(item.getFloat("amount") * 100), 0) / 100;
}

function requireAvailableIncome(app, income, amount) {
  const available = round2(income.getFloat("amount") - allocatedOtherIncome(app, income.id));
  if (amount > available) throw new BadRequestError(`В этом доходе доступно только ${rubles(available)}`);
}

function resolveAllocationSource(app, auth, incomeId, paydayId, amount) {
  if (incomeId && paydayId) throw new BadRequestError("Выберите один источник денег");
  if (incomeId) {
    const income = ownOtherIncome(app, auth, incomeId);
    requireAvailableIncome(app, income, amount);
    return { income, name: `Из дохода «${income.getString("source")}»` };
  }
  if (paydayId) {
    const household = auth.getString("household");
    const [payday] = app.findRecordsByFilter(
      "payday_actuals", "id = {:id} && household = {:household}", "", 1, 0, { id: paydayId, household }
    );
    if (!payday) throw new NotFoundError("Выплата не найдена");
    requireAvailablePayday(app, payday, amount);
    return { payday, name: `Из выплаты ${payday.getString("payday")}-го` };
  }
  return {};
}

function requireAvailablePayday(app, actual, amount) {
  const payments = app.findRecordsByFilter(
    "expense_payments", "month = {:month} && expense.household = {:household} && expense.payday = {:payday}", "", 0, 0,
    { month: actual.getString("month"), household: actual.getString("household"), payday: actual.getString("payday") }
  );
  const paid = payments.map(item => app.findRecordById("expenses", item.getString("expense")));
  const filter = "payday_actual = {:id}";
  const params = { id: actual.id };
  const envelopes = app.findRecordsByFilter("operations", filter + " && type = 'deposit'", "", 0, 0, params);
  const accounts = app.findRecordsByFilter("money_account_operations", filter + " && type = 'deposit'", "", 0, 0, params);
  const goals = app.findRecordsByFilter("payday_goal_contributions", filter, "", 0, 0, params);
  const committed = [...paid, ...envelopes, ...accounts, ...goals]
    .reduce((sum, item) => sum + Math.round(item.getFloat("amount") * 100), Math.round(actual.getFloat("goals_allocated") * 100));
  const available = Math.max(0, Math.round(actual.getFloat("received") * 100) - committed);
  if (Math.round(amount * 100) > available) throw new BadRequestError(`В этой выплате доступно только ${rubles(available / 100)}`);
}

function contributeIncomeToGoal(app, auth, body) {
  const amount = round2(body.amount);
  if (!Number.isFinite(body.amount) || body.amount > 100000000 || amount <= 0) {
    throw new BadRequestError("Укажите сумму от 0,01 до 100 000 000 ₽");
  }
  const household = auth.getString("household");
  const goalId = String(body.goal || "");
  const incomeId = String(body.income || "");
  const paydayId = String(body.payday_actual || "");
  const fromPlan = body.plan_amount != null;
  const entryId = String(body.schedule_entry || "");
  if (!incomeId && !paydayId) throw new BadRequestError("Выберите источник денег");
  if (fromPlan && (!paydayId || incomeId || entryId || !Number.isFinite(body.plan_amount) || round2(body.plan_amount) < amount)) {
    throw new BadRequestError("Проверьте сумму по плану выплаты");
  }
  let contribution;
  let goal;
  app.runInTransaction((txApp) => {
    [goal] = txApp.findRecordsByFilter("goals", "id = {:id} && household = {:household}", "", 1, 0, { id: goalId, household });
    if (!goal) throw new NotFoundError("Цель не найдена");
    if (goal.getBool("closed")) throw new BadRequestError("Эта цель закрыта");
    const schedule = JSON.parse(goal.getString("schedule") || "null");
    const dated = Array.isArray(schedule);
    if (entryId || (fromPlan && dated)) {
      if (body.expected?.updated !== goal.getString("updated") || body.expected?.saved !== goal.getFloat("saved")) {
        throw new BadRequestError("Цель изменилась. Откройте перевод заново");
      }
    }
    if (entryId) {
      const entry = dated && schedule.find((item, index) => (item.id || `entry-${index + 1}`) === entryId);
      if (!entry) throw new NotFoundError("Взнос не найден");
      const params = { entry: entryId, goal: goalId };
      const filter = "schedule_entry = {:entry} && goal = {:goal}";
      const fromPaydays = txApp.findRecordsByFilter("payday_goal_contributions", filter, "", 0, 0, params);
      const fromIncome = txApp.findRecordsByFilter("income_goal_contributions", filter, "", 0, 0, params);
      const paid = [...fromPaydays, ...fromIncome].reduce((total, item) => total + Math.round(item.getFloat("amount") * 100), 0);
      if (Math.round(amount * 100) + paid > Math.round(entry.amount * 100)) {
        throw new BadRequestError("Сумма превышает остаток взноса");
      }
    }
    if (fromPlan) {
      const filter = "payday_actual = {:payday} && goal = {:goal} && payday_actual.household = {:household}";
      const payments = txApp.findRecordsByFilter("payday_goal_contributions",
        dated ? filter + " && schedule_entry = ''" : filter, "", 0, 0,
        { payday: paydayId, goal: goalId, household });
      const paid = payments.reduce((total, record) => total + Math.round(record.getFloat("amount") * 100), 0);
      const remaining = Math.round(body.plan_amount * 100) - paid;
      contribution = payments.find(record => record.getBool("from_plan"));
      if (remaining <= 0 && contribution) return;
      if (remaining !== Math.round(amount * 100)) throw new BadRequestError("Взносы изменились. Откройте перевод заново");
    }
    const source = resolveAllocationSource(txApp, auth, incomeId, paydayId, amount);
    goal.set("saved", round2(goal.getFloat("saved") + amount));
    txApp.save(goal);
    contribution ||= new Record(txApp.findCollectionByNameOrId(source.payday ? "payday_goal_contributions" : "income_goal_contributions"));
    if (source.payday) contribution.set("payday_actual", source.payday.id);
    else contribution.set("income", source.income.id);
    contribution.set("goal", goal.id);
    contribution.set("goal_name", goal.getString("name"));
    contribution.set("amount", round2(contribution.getFloat("amount") + amount));
    if (fromPlan) contribution.set("from_plan", true);
    if (entryId) contribution.set("schedule_entry", entryId);
    txApp.save(contribution);
  });
  return { contribution, goal };
}

function undoPaydayGoalPlan(app, auth, id, expectedAmount) {
  const household = auth.getString("household");
  let goal;
  app.runInTransaction((txApp) => {
    const [contribution] = txApp.findRecordsByFilter("payday_goal_contributions",
      "id = {:id} && from_plan = true && payday_actual.household = {:household}", "", 1, 0, { id, household });
    if (!contribution) throw new NotFoundError("Пополнение не найдено");
    const amount = contribution.getFloat("amount");
    if (amount !== expectedAmount) throw new BadRequestError("Взносы изменились. Откройте отмену заново");
    [goal] = txApp.findRecordsByFilter("goals", "id = {:id} && household = {:household}", "", 1, 0,
      { id: contribution.getString("goal"), household });
    if (!goal) throw new NotFoundError("Цель не найдена");
    const saved = goal.getFloat("saved");
    if (amount > saved) throw new BadRequestError("На цели осталось меньше суммы этого пополнения");
    goal.set("saved", round2(saved - amount));
    txApp.save(goal);
    txApp.delete(contribution);
  });
  return { goal };
}

function updateOtherIncome(app, auth, id, body) {
  const { source, amount, date } = body;
  const name = String(source || "").trim();
  const rounded = round2(amount);
  if (!name || name.length > 120) throw new BadRequestError("Укажите источник дохода");
  if (!Number.isFinite(amount) || amount > 100000000 || rounded <= 0) throw new BadRequestError("Укажите сумму от 0,01 до 100 000 000 ₽");
  if (typeof date !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)) {
    throw new BadRequestError("Укажите дату дохода");
  }
  const day = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(day.valueOf()) || day.toISOString().slice(0, 10) !== date) throw new BadRequestError("Укажите дату дохода");

  let income;
  app.runInTransaction((txApp) => {
    income = ownOtherIncome(txApp, auth, id);
    const allocated = allocatedOtherIncome(txApp, income.id);
    if (rounded < allocated) throw new BadRequestError(`Уже распределено ${rubles(allocated)}`);
    income.set("source", name);
    income.set("amount", rounded);
    income.set("date", `${date} 00:00:00.000Z`);
    txApp.save(income);
  });
  return income;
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
  // Operations first: their required envelope relation blocks deleting envelopes.
  householdRecords(app, "envelopes", household, "position,created").forEach((envelope) => {
    app.findRecordsByFilter("operations", "envelope = {:envelope}", "", 0, 0, { envelope: envelope.id }).forEach((operation) => app.delete(operation));
  });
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
  const counts = { expenses: 0, expense_payments: 0, envelopes: 0, operations: 0, goals: 0, workday_overrides: 0 };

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

    data.operations.forEach((item, index) => {
      if (!envelopes[item.envelope]) throw new Error(`Операция ${item.key} ссылается на неизвестный конверт`);
      // Without a legacy timestamp keep the original order with millisecond steps.
      const created = item.created || new Date(Date.now() - (data.operations.length - index)).toISOString();
      saveNew(txApp, "operations", {
        envelope: envelopes[item.envelope],
        envelope_name: item.envelope_name,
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
        schedule: item.schedule || null,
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
      schedule: JSON.parse(goal.getString("schedule") || "null"),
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
  contributeIncomeToGoal,
  createInvite,
  exportBudget,
  findUser,
  formatCode,
  generatePassword,
  importBudget,
  joinByInvite,
  moveEnvelope,
  moveGoal,
  normalizeUsername,
  ownerOf,
  recordAccountOperation,
  recordOperation,
  savePaydayActual,
  singleHousehold,
  undoOperation,
  undoPaydayGoalPlan,
  updateOtherIncome,
  validateGoalSchedule
};
