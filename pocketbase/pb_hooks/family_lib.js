/// <reference path="../pb_data/types.d.ts" />

// Shared helpers for family.pb.js. PocketBase runs every hook handler in its
// own context, so handlers load this module with require() instead of closures.

const PASSWORD_ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const INVITE_HOURS = 72;
const IMPORT_FORMAT = "semeyny-byudzhet/pocketbase-import@1";
const BUDGET_COLLECTIONS = ["expenses", "envelope_groups", "envelopes", "goals", "workday_overrides"];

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

function saveAccountBreakdown(app, auth, id, body) {
  const { items, updated, reset } = body;
  if (!reset && (!Array.isArray(items) || items.length > 80)) throw new BadRequestError("Можно указать до 80 назначений");
  const labels = reset ? [] : items.map(item => {
    const name = typeof item?.name === "string" ? item.name.trim() : "";
    const amount = item?.amount;
    if (!name || name.length > 120 || !Number.isFinite(amount) || amount <= 0 || amount !== round2(amount)) {
      throw new BadRequestError("Укажите название и сумму для каждого назначения");
    }
    return { name, amount };
  });
  let account;
  app.runInTransaction((txApp) => {
    account = ownAccount(txApp, auth, id);
    if (account.getBool("archived")) throw new BadRequestError("Счёт в архиве");
    if (account.getString("updated") !== updated) throw new BadRequestError("Счёт изменился. Откройте список назначений заново");
    const balance = account.getFloat("balance");
    if (round2(labels.reduce((total, label) => total + label.amount, 0)) > balance) {
      throw new BadRequestError("Сумма назначений больше остатка на счёте");
    }
    const since = new Date().toISOString().replace("T", " ");
    account.set("manual_breakdown", reset ? null : { items: labels, balance, since });
    txApp.save(account);
  });
  return account;
}

// "Карта Visa · *3100": the name with the subtitle, as the history shows it.
function accountLabel(account) {
  const subtitle = account.getString("subtitle");
  return (account.getString("name") + (subtitle ? ` · ${subtitle}` : "")).slice(0, 120);
}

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

// Linked purchases and outgoing transfers use the named part of an envelope.
function envelopePurposes(app, envelope) {
  const entries = app.findRecordsByFilter("operations", "envelope = {:id} && purpose_name != ''", "", 0, 0, { id: envelope.id });
  const purposes = new Map();
  for (const entry of entries) {
    if (entry.getString("type") === "deposit") {
      purposes.set(entry.id, { name: entry.getString("purpose_name"), amount: entry.getFloat("amount") });
    }
  }
  for (const entry of entries) {
    const purpose = purposes.get(entry.getString("purpose_deposit"));
    if (purpose) purpose.amount = round2(purpose.amount - entry.getFloat("amount"));
  }
  return purposes;
}

const jsonField = (record, name) => JSON.parse(record.getString(name) || "null");

// Remaining amounts after purchases and transfers out of each plan item.
function reserveItems(app, envelope) {
  const plan = jsonField(envelope, "reserve_plan");
  if (!plan) return [];
  const spent = new Map();
  app.findRecordsByFilter("operations", "envelope = {:id} && (type = 'purchase' || type = 'transfer') && reserve != ''", "", 0, 0, { id: envelope.id })
    .forEach((entry) => {
      const id = entry.getString("reserve");
      spent.set(id, round2((spent.get(id) || 0) + entry.getFloat("amount")));
    });
  return plan.items.map(({ id, name, amount }) => {
    const used = spent.get(id) || 0;
    return { id, name, spent: used, amount: Math.max(0, round2(amount - used)) };
  });
}

const sumAmounts = (items) => round2(items.reduce((sum, item) => sum + item.amount, 0));

// Money of an envelope that no named deposit holds.
function unassignedMoney(app, envelope) {
  return round2(envelope.getFloat("balance") - sumAmounts([...envelopePurposes(app, envelope).values()]));
}

// Money leaves an envelope from a named deposit (`purposeId`), from an item of its
// plan (`reserveId`) or from what neither of them holds.
function moveEnvelopeMoney(app, envelope, change, refusal = envelopeShort, { purposeId = "", reserveId = "" } = {}) {
  let purpose;
  if (change < 0) {
    const notEnough = "На это назначение отложено меньше указанной суммы";
    if (purposeId) {
      purpose = envelopePurposes(app, envelope).get(purposeId);
      if (!purpose || purpose.amount < -change) throw new BadRequestError(notEnough);
    } else {
      const items = reserveItems(app, envelope);
      const unassigned = unassignedMoney(app, envelope);
      const free = round2(unassigned - sumAmounts(items));
      if (reserveId) {
        const item = items.find((entry) => entry.id === reserveId);
        if (!item || item.amount < -change) throw new BadRequestError(notEnough);
        if (free < 0) throw new BadRequestError(`В «${envelope.getString("name")}» не хватает денег на все назначения. Сначала измените их суммы`);
      } else if (free !== envelope.getFloat("balance") && -change > free) {
        throw new BadRequestError(`В «${envelope.getString("name")}» без назначения ${rubles(Math.max(0, free))}`);
      }
    }
  }
  moveMoney(app, envelope, change, refusal);
  return purpose;
}

function inTransaction(app, task) {
  let result;
  app.runInTransaction((txApp) => { result = task(txApp); });
  return result;
}

function cleanReserves(items) {
  if (!Array.isArray(items) || items.length > 80) throw new BadRequestError("Можно указать до 80 назначений");
  const ids = new Set();
  return items.map((item) => {
    const id = String(item?.id || "");
    const name = typeof item?.name === "string" ? item.name.trim() : "";
    const amount = item?.amount;
    if (!name || name.length > 120 || !Number.isFinite(amount) || amount < 0 || amount > 100000000) {
      throw new BadRequestError("Укажите название и сумму для каждого назначения");
    }
    if (!/^[a-zA-Z0-9-]{1,60}$/.test(id) || ids.has(id)) throw new BadRequestError("Проверьте список назначений");
    ids.add(id);
    return { id, name, amount: round2(amount) };
  });
}

// Splits the unassigned money of an envelope between things to pay for. `items` say how
// much is left for each; `expected` is the plan the person was looking at, so an edit
// never overwrites a plan or a purchase made on another device meanwhile.
function saveEnvelopeReserves(app, auth, id, { items, on_home, expected }) {
  const rows = cleanReserves(items);
  return inTransaction(app, (txApp) => {
    const envelope = ownEnvelope(txApp, auth, id);
    if (envelope.getBool("archived")) throw new BadRequestError("Конверт в архиве");
    const plan = jsonField(envelope, "reserve_plan");
    const current = reserveItems(txApp, envelope);
    const snapshot = (onHome, list) => JSON.stringify([Boolean(onHome), list.map((item) => [item.id, item.name, item.amount])]);
    const seen = expected ? snapshot(expected.on_home, expected.items || []) : "";
    if (seen !== (plan ? snapshot(plan.on_home, current) : "")) throw new BadRequestError("Назначения изменились. Откройте их заново");
    if (sumAmounts(rows) > unassignedMoney(txApp, envelope)) throw new BadRequestError("Сумма назначений больше остатка в конверте");
    const spent = Object.fromEntries(current.map((item) => [item.id, item.spent]));
    envelope.set("reserve_plan", rows.length || on_home ? {
      on_home: Boolean(on_home),
      items: rows.map((row) => ({ ...row, amount: round2(row.amount + (spent[row.id] || 0)) }))
    } : null);
    envelope.set("account_only", null);
    txApp.save(envelope);
    return envelope;
  });
}

function groupsOf(app, household) {
  return app.findRecordsByFilter("envelope_groups", "household = {:household}", "created", 0, 0, { household });
}

const groupMembers = (group) => Array.from(group.getStringSlice("members"));

// Several envelopes shown as one. An envelope belongs to one group at most.
function putEnvelopeGroup(txApp, auth, id, body) {
  const household = auth.getString("household");
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const members = [...new Set(Array.isArray(body.members) ? body.members.map(String) : [])];
  if (!name || name.length > 120) throw new BadRequestError("Укажите название конверта");
  if (!members.length || members.length > 200) throw new BadRequestError("Выберите конверты, которые станут статьями");
  const group = id
    ? ownRecord(txApp, auth, "envelope_groups", id, "Эти конверты уже разъединили")
    : new Record(txApp.findCollectionByNameOrId("envelope_groups"));
  if (id && group.getString("updated") !== body.updated) throw new BadRequestError("Состав конверта изменился. Откройте его заново");
  const envelopes = members.map((member) => ownEnvelope(txApp, auth, member));
  if (groupsOf(txApp, household).some((other) => other.id !== id && groupMembers(other).some((member) => members.includes(member)))) {
    throw new BadRequestError("Одна из статей уже входит в другой конверт");
  }
  envelopes.filter((envelope) => jsonField(envelope, "account_only")).forEach((envelope) => {
    envelope.set("account_only", null);
    txApp.save(envelope);
  });
  group.set("household", household);
  group.set("name", name);
  group.set("category", String(body.category || ""));
  group.set("members", members);
  txApp.save(group);
  return group;
}

const saveEnvelopeGroup = (app, auth, id, body) => inTransaction(app, (txApp) => putEnvelopeGroup(txApp, auth, id, body));

// Leaves an envelope out of the list: its money is then seen only on the accounts.
// `name` and `amount` are what the person saw when they decided so.
function putAccountOnly(txApp, auth, id, { enabled, name, amount }) {
  const envelope = ownEnvelope(txApp, auth, id);
  if (enabled) {
    const balance = envelope.getFloat("balance");
    const plain = !envelope.getBool("archived") && balance > 0 && balance === amount && envelope.getString("name") === name
      && !jsonField(envelope, "reserve_plan") && unassignedMoney(txApp, envelope) === balance
      && !groupsOf(txApp, auth.getString("household")).some((group) => groupMembers(group).includes(envelope.id));
    if (!plain) throw new BadRequestError("Конверт изменился. Проверьте его остаток и назначения");
  }
  envelope.set("account_only", enabled ? { name, amount } : null);
  txApp.save(envelope);
  return envelope;
}

const setEnvelopeAccountOnly = (app, auth, id, body) => inTransaction(app, (txApp) => putAccountOnly(txApp, auth, id, body));

// Takes over what one browser kept before these settings were shared. Whatever the
// family has already arranged stays as it is: such entries are skipped, not replaced.
function importEnvelopeSettings(app, auth, body) {
  const list = (value) => (Array.isArray(value) ? value.slice(0, 200) : []);
  const counts = { groups: 0, reserves: 0, account_only: 0, skipped: 0 };
  app.runInTransaction((txApp) => {
    // Every check comes before the first write, so a skipped entry leaves nothing behind.
    const each = (key, entries, take) => list(entries).forEach((entry) => {
      try {
        take(entry);
        counts[key] += 1;
      } catch (err) {
        if (!(err instanceof BadRequestError || err instanceof NotFoundError)) throw err;
        counts.skipped += 1;
      }
    });
    each("reserves", body.reserves, ({ id, items, on_home }) => {
      const rows = cleanReserves(items);
      const envelope = ownEnvelope(txApp, auth, id);
      if (envelope.getBool("archived") || jsonField(envelope, "reserve_plan")) throw new BadRequestError("Назначения уже есть");
      rows.forEach((row, index) => list(items[index].purchases).forEach((purchase) => {
        const [operation] = txApp.findRecordsByFilter("operations",
          "id = {:id} && envelope = {:envelope} && (type = 'purchase' || type = 'transfer') && purpose_deposit = '' && reserve = ''", "", 1, 0,
          { id: String(purchase), envelope: envelope.id });
        if (!operation) return;
        operation.set("reserve", row.id);
        txApp.save(operation);
      }));
      envelope.set("reserve_plan", { on_home: Boolean(on_home), items: rows });
      txApp.save(envelope);
    });
    const categories = categoryIds(txApp);
    each("groups", body.groups, ({ name, category, members }) => {
      putEnvelopeGroup(txApp, auth, "", { name, members, category: categories[category] || categories.other });
    });
    each("account_only", body.account_only, ({ id, name, amount }) => {
      putAccountOnly(txApp, auth, id, { enabled: true, name, amount });
    });
  });
  return counts;
}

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
  const name = String(body.name || "").trim().slice(0, 200);
  const purposeName = String(body.purpose_name || "").trim().slice(0, 120);
  const purposeDeposit = String(body.purpose_deposit || "");
  const reserve = String(body.reserve || "");
  if ((purposeName && type !== "deposit") || (purposeDeposit && reserve) ||
      ((purposeDeposit || reserve) && type !== "purchase" && type !== "transfer")) {
    throw new BadRequestError("Проверьте назначение операции");
  }
  const incomeId = String(body.other_income || "");
  const paydayId = String(body.payday_actual || "");
  if ((incomeId || paydayId) && type !== "deposit") throw new BadRequestError("Доход можно распределить только пополнением конверта");

  const parts = { operation: null, envelope: null, toEnvelope: null, account: null, toAccount: null };
  app.runInTransaction((txApp) => {
    const operation = new Record(txApp.findCollectionByNameOrId("operations"));
    const source = resolveAllocationSource(txApp, auth, incomeId, paydayId, amount);
    if (source.income) operation.set("other_income", source.income.id);
    if (source.payday) {
      operation.set("payday_actual", source.payday.id);
      operation.set("payday_deposit", true);
    }
    const allocation = { purposeId: purposeDeposit, reserveId: reserve };
    let purpose;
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
      purpose = moveEnvelopeMoney(txApp, parts.envelope, -amount, envelopeShort, allocation);
      moveMoney(txApp, parts.toEnvelope, amount);
    } else {
      parts.envelope = ownEnvelope(txApp, auth, body.envelope);
      parts.account = chosenAccount(txApp, auth, body.account);
      const change = type === "deposit" ? amount : -amount;
      purpose = moveEnvelopeMoney(txApp, parts.envelope, change, envelopeShort, allocation);
      moveMoney(txApp, parts.account, change, accountShort);
    }
    if (reserve) operation.set("reserve", reserve);
    if (purpose) operation.set("purpose_deposit", purposeDeposit);
    if (purpose || purposeName) operation.set("purpose_name", purpose?.name || purposeName);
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
      operation.set("account_name", accountLabel(parts.account));
    }
    if (parts.toAccount) {
      operation.set("to_account", parts.toAccount.id);
      operation.set("to_account_name", accountLabel(parts.toAccount));
    }
    operation.set("type", type);
    operation.set("name", name || source.name || OPERATION_NAMES[type]);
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
      moveEnvelopeMoney(txApp, parts.toEnvelope, -amount, (title, left) => `Нельзя отменить перевод: в «${title}» осталось ${left}`);
      moveMoney(txApp, parts.envelope, amount);
    } else {
      parts.envelope = ownEnvelope(txApp, auth, operation.getString("envelope"));
      parts.account = chosenAccount(txApp, auth, operation.getString("account"));
      const deposit = type === "deposit";
      const purposeId = deposit && operation.getString("purpose_name") ? operation.id : "";
      const change = deposit ? -amount : amount;
      moveEnvelopeMoney(txApp, parts.envelope, change, (title, left) => `Нельзя отменить пополнение: в «${title}» осталось ${left}`, { purposeId });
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
    moveEnvelopeMoney(txApp, parts.envelope, change);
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

function ownOtherIncome(app, auth, id) {
  const household = auth.getString("household");
  const [income] = app.findRecordsByFilter("other_income", "id = {:id} && household = {:household}", "", 1, 0, { id, household });
  if (!income) throw new NotFoundError("Доход не найден");
  return income;
}

function allocatedOtherIncome(app, id) {
  const deposits = app.findRecordsByFilter("operations", "other_income = {:id} && type = 'deposit'", "", 0, 0, { id });
  const contributions = app.findRecordsByFilter("income_goal_contributions", "income = {:id}", "", 0, 0, { id });
  return [...deposits, ...contributions].reduce((sum, item) => sum + Math.round(item.getFloat("amount") * 100), 0) / 100;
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
  const goals = app.findRecordsByFilter("payday_goal_contributions", filter, "", 0, 0, params);
  const committed = [...paid, ...envelopes, ...goals]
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
  importEnvelopeSettings,
  joinByInvite,
  moveEnvelope,
  moveGoal,
  normalizeUsername,
  ownerOf,
  recordOperation,
  refuseDeleteWithHistory,
  saveAccountBreakdown,
  saveEnvelopeGroup,
  saveEnvelopeReserves,
  savePaydayActual,
  setEnvelopeAccountOnly,
  setEnvelopeBalance,
  singleHousehold,
  undoOperation,
  undoPaydayGoalPlan,
  updateOtherIncome,
  validateGoalSchedule
};
