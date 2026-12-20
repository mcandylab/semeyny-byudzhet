// A made-up family budget kept in memory, with the same interface as
// createPocketbaseApi. The design pages (/mobile) use it, so they show every
// screen without a server, and nothing typed there is saved anywhere.

import { currentPayday, dateKey, normalizeGoalSchedule } from "./budget";
import { byPosition, CATEGORY_META, dayToPb, monthKey } from "./family";
import { moneyAccountLabel } from "./money-accounts";
import { otherIncomeBalances } from "./other-income";
import { actualPaydayBalance, paydayGoalProgress } from "./payday-actual";

const clone = value => JSON.parse(JSON.stringify(value));
const stamp = (date = new Date()) => date.toISOString().replace("T", " ");
const newId = () => Math.random().toString(36).slice(2, 17).padEnd(15, "0");

function daysAgo(count) {
  const date = new Date();
  date.setDate(date.getDate() - count);
  return dayToPb(dateKey(date));
}

function fail(message) {
  const error = new Error(message);
  error.friendly = true;
  throw error;
}

function snapshot() {
  const household = "demohousehold01";
  const month = monthKey();
  const current = currentPayday({ settings: { salary: 180000 }, expenses: [], balances: [], goals: [] }, dateKey(new Date()));
  const actual = {
    id: "demoactual00001", household, month: current.month, payday: String(current.payday),
    received: current.salary, goals_allocated: 9000, updated: stamp()
  };
  const everyday = "demomoneycard01";
  const common = "demomoneyacct02";
  const savings = "demomoneyacct03";
  const moneyAccount = (id, name, subtitle, opening_balance, index) => ({
    id, household, name, subtitle, kind: "card", opening_balance, created: stamp(new Date(2026, 0, index))
  });
  const movement = (id, account, type, name, amount, ago, to_account = "") => ({
    id, household, account, type, name, amount, to_account, date: daysAgo(ago), created: stamp()
  });
  const categories = Object.entries(CATEGORY_META).map(([code, meta], position) => ({ id: `cat_${code}`, code, name: meta.label, position }));
  const rows = (list, extra) => list.map((item, position) => ({ id: item.id, household, position, created: stamp(), updated: stamp(), ...extra(item) }));

  const expenses = rows([
    { id: "demoexpense0001", name: "Продукты", amount: 18000, payday: "20", category: "food" },
    { id: "demoexpense0002", name: "Кредитная карта", amount: 8000, payday: "20", category: "bank" },
    { id: "demoexpense0003", name: "Бензин", amount: 6000, payday: "20", category: "auto" },
    { id: "demoexpense0004", name: "Секция для детей", amount: 4500, payday: "20", category: "family" },
    { id: "demoexpense0005", name: "Корм и наполнитель", amount: 2200, payday: "20", category: "pets" },
    { id: "demoexpense0006", name: "Интернет и связь", amount: 1300, payday: "20", category: "housing" },
    { id: "demoexpense0007", name: "Ипотека", amount: 34500, payday: "5", category: "housing" },
    { id: "demoexpense0008", name: "Продукты", amount: 18000, payday: "5", category: "food" },
    { id: "demoexpense0009", name: "Потребительский кредит", amount: 9400, payday: "5", category: "bank" },
    { id: "demoexpense0010", name: "Коммунальные услуги", amount: 7800, payday: "5", category: "housing" },
    { id: "demoexpense0011", name: "Страховка авто", amount: 3200, payday: "5", category: "auto" },
    { id: "demoexpense0012", name: "Подписки", amount: 1100, payday: "5", category: "personal" }
  ], item => ({ ...item, category: `cat_${item.category}` }));

  const envelopes = rows([
    { id: "demoenvelope001", name: "Подушка", balance: 182000, category: "plans" },
    { id: "demoenvelope002", name: "Отпуск", balance: 96000, category: "personal" },
    { id: "demoenvelope003", name: "Еда", balance: 12450, category: "food" },
    { id: "demoenvelope004", name: "Подарки", balance: 7000, category: "obligations" },
    { id: "demoenvelope005", name: "Детям", balance: 5200, category: "family" },
    { id: "demoenvelope006", name: "Бензин", balance: 3800, category: "auto" }
  ], item => ({ ...item, archived: false, category: `cat_${item.category}` }));

  const operation = (id, envelope, type, name, amount, days, ago) => {
    const target = envelopes.find(item => item.id === envelope);
    const created = new Date(Date.now() - ago * 86400000 - Number(id.slice(-2)) * 60000);
    return { id, envelope, envelope_name: target.name, type, name, amount, days, date: daysAgo(ago), created_by: "demouserowner01", created: stamp(created), updated: stamp(created) };
  };

  return {
    households: [{ id: household, name: "Семейный бюджет", salary: 180000, tithe_rate: 10, created: stamp(), updated: stamp() }],
    users: [
      { id: "demouserowner01", username: "anna", name: "Анна", role: "owner", household, created: stamp(), updated: stamp() },
      { id: "demousermember1", username: "sergey", name: "Сергей", role: "member", household, created: stamp(), updated: stamp() }
    ],
    categories,
    expenses,
    expense_payments: ["demoexpense0001", "demoexpense0002", "demoexpense0003", "demoexpense0006"].map((expense, index) => ({ id: `demopayment000${index}`, expense, month, created: stamp() })),
    envelopes,
    operations: [
      operation("demooperation01", "demoenvelope003", "purchase", "Продукты", 2340, 2, 0),
      { ...operation("demooperation02", "demoenvelope004", "deposit", "Пополнение", 5000, 0, 1), payday_actual: actual.id },
      operation("demooperation03", "demoenvelope006", "purchase", "Бензин", 2200, 0, 1),
      operation("demooperation04", "demoenvelope003", "purchase", "Продукты", 1870, 1, 3),
      operation("demooperation05", "demoenvelope005", "purchase", "Аптека", 940, 0, 3),
      operation("demooperation06", "demoenvelope003", "deposit", "Пополнение", 18000, 0, 7)
    ],
    goals: rows([
      { id: "demogoal0000001", name: "Отпуск на море", target: 220000, saved: 96000, planned: 15000, payday: "20", due_date: "2027-06-01" },
      { id: "demogoal0000002", name: "Подушка безопасности", target: 300000, saved: 182000, planned: 10000, payday: "20", due_date: "" },
      { id: "demogoal0000003", name: "Ремонт детской", target: 120000, saved: 41000, planned: 8000, payday: "5", due_date: "2027-03-15" },
      { id: "demogoal0000004", name: "Новый ноутбук", target: 90000, saved: 12000, planned: 5000, payday: "", due_date: "2027-09-01" },
      { id: "demogoal0000005", name: "Зимняя резина", target: 48000, saved: 48000, planned: 0, payday: "", due_date: "", closed: true }
    ], item => ({ closed: false, ...item, due_date: dayToPb(item.due_date) })),
    workday_overrides: [],
    payday_actuals: [actual],
    other_income: [{ id: "demoincome00001", household, source: "Подработка", amount: 80000, date: daysAgo(0), created: stamp(), updated: stamp() }],
    income_goal_contributions: [],
    payday_goal_contributions: [],
    money_accounts: [
      moneyAccount(everyday, "Озон", "Общий", 26000, 1),
      moneyAccount(common, "Кредитка Алены", "*3100", 38400, 2),
      moneyAccount(savings, "Кредитка Андрея", "*1566", 54000, 3)
    ],
    money_account_operations: [
      movement("demoaccountop01", everyday, "purchase", "Продукты", 2340.5, 0),
      movement("demoaccountop02", everyday, "deposit", "Пополнение", 5000, 1),
      movement("demoaccountop03", everyday, "transfer", "На кредитку", 2500, 1, common)
    ],
    invites: []
  };
}

export function createDemoApi({ signedIn = true } = {}) {
  const db = snapshot();
  let user = signedIn ? db.users[0] : null;
  const find = (name, id) => db[name].find(record => record.id === id) || fail("Запись не найдена");

  function allocationSource(incomeId, paydayId, amount) {
    if (incomeId && paydayId) fail("Выберите один источник денег");
    if (incomeId) {
      const income = find("other_income", incomeId);
      const [balance] = otherIncomeBalances([income], db.operations, db.income_goal_contributions, db.money_account_operations);
      if (!(amount > 0) || amount > balance.remaining) fail("Сумма превышает доступный остаток дохода");
      return { fields: { other_income: income.id }, name: `Из дохода «${income.source}»` };
    }
    if (paydayId) {
      const actual = find("payday_actuals", paydayId);
      const paidKeys = new Set(db.expense_payments.map(item => `${item.expense}:${item.month}`));
      const balance = actualPaydayBalance(actual, db.expenses, paidKeys, db.operations, db.money_account_operations, db.payday_goal_contributions);
      if (!(amount > 0) || amount > balance.remaining) fail("Сумма превышает доступный остаток выплаты");
      return { fields: { payday_actual: actual.id }, name: `Из выплаты ${actual.payday}-го` };
    }
    return { fields: {} };
  }

  return {
    demo: true,
    currentUser: () => user,
    snapshot: () => clone(db),

    async login(username) {
      user = db.users.find(item => item.username === username.trim().toLowerCase()) || db.users[0];
      return clone(user);
    },
    async join(form) {
      if (!form.code) fail("Введите код приглашения из 8 символов");
      user = { id: newId(), username: form.username.trim().toLowerCase(), name: form.name || form.username, role: "member", household: db.households[0].id, created: stamp(), updated: stamp() };
      db.users.push(user);
      return clone(user);
    },
    refresh: async () => clone(user),
    async logout() {
      user = null;
    },
    load: async () => clone(db),

    async create(name, data) {
      const record = { id: newId(), created: stamp(), updated: stamp(), ...data };
      if (name === "invites") {
        const code = Array.from({ length: 8 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 32)]).join("");
        Object.assign(record, { code, created_by: user.id, expires_at: stamp(new Date(Date.now() + 72 * 3600000)), used_by: "", used_at: "" });
      }
      db[name].push(record);
      return clone(record);
    },
    async update(name, id, data) {
      return clone(Object.assign(find(name, id), data, { updated: stamp() }));
    },
    async remove(name, id) {
      find(name, id);
      if (name === "envelopes" && db.operations.some(item => item.envelope === id)) fail("У конверта есть операции, его можно только убрать в архив");
      db[name] = db[name].filter(record => record.id !== id);
      if (name === "expenses") db.expense_payments = db.expense_payments.filter(record => record.expense !== id);
    },

    async moveListItem(name, { id, target, side }) {
      const dragged = find(name, id);
      const groupOf = name === "goals"
        ? item => Boolean(item.closed)
        : item => item.archived ? null : item.balance === 0;
      const group = groupOf(dragged);
      const sameGroup = item => groupOf(item) === group;
      const records = [...db[name]].sort(byPosition);
      const ordered = records.filter(item => sameGroup(item) && item.id !== id);
      const index = ordered.findIndex(item => item.id === target);
      if (group === null || index === -1 || !["before", "after"].includes(side)) fail("Порядок изменился");
      ordered.splice(index + (side === "after" ? 1 : 0), 0, dragged);
      let slot = 0;
      return clone(records.flatMap((item, position) => {
        const record = sameGroup(item) ? ordered[slot++] : item;
        if (record.position === position) return [];
        Object.assign(record, { position, updated: stamp() });
        return [record];
      }));
    },

    async savePaydayActual({ month, payday, received, goalsAllocated, depositIds, updated }) {
      let actual = db.payday_actuals.find(record => record.month === month && record.payday === payday);
      if ((actual?.updated || "") !== updated) fail("Выплата изменилась. Откройте её заново");
      const selected = depositIds.map(id => find("operations", id));
      if (selected.some(item => item.type !== "deposit" || item.other_income || (item.payday_actual && item.payday_actual !== actual?.id))) {
        fail("Одно из пополнений больше недоступно");
      }
      if (!actual) {
        actual = { id: newId(), household: db.households[0].id, month, payday };
        db.payday_actuals.push(actual);
      }
      Object.assign(actual, { received, goals_allocated: goalsAllocated, updated: stamp() });
      const operations = db.operations.filter(item => !item.payday_deposit && (item.payday_actual === actual.id || selected.includes(item)));
      for (const item of operations) item.payday_actual = selected.includes(item) ? actual.id : "";
      return clone({ actual, operations });
    },

    async updateOtherIncome(id, { source, amount, date }) {
      const record = find("other_income", id);
      const [income] = otherIncomeBalances([record], db.operations, db.income_goal_contributions, db.money_account_operations);
      if (amount < income.allocated) fail("Нельзя уменьшить доход ниже уже распределённой суммы");
      return clone(Object.assign(record, { source, amount, date: dayToPb(date), updated: stamp() }));
    },

    async contributeIncomeToGoal({ income, payday_actual, goal, amount, plan_amount, schedule_entry, expected }) {
      const target = find("goals", goal);
      if (target.closed) fail("Эта цель закрыта");
      if (!income && !payday_actual) fail("Выберите источник денег");
      const schedule = normalizeGoalSchedule(target.schedule);
      if (schedule_entry || (plan_amount != null && schedule)) {
        if (expected?.updated !== target.updated || expected?.saved !== (target.saved || 0)) fail("Цель изменилась. Откройте перевод заново");
      }
      if (schedule_entry) {
        const entry = schedule?.find(item => item.id === schedule_entry);
        if (!entry) fail("Взнос не найден");
        const paid = [...db.payday_goal_contributions, ...db.income_goal_contributions]
          .filter(item => item.goal === goal && item.schedule_entry === schedule_entry)
          .reduce((total, item) => total + Math.round(item.amount * 100), 0);
        if (paid + Math.round(amount * 100) > Math.round(entry.amount * 100)) fail("Сумма превышает остаток взноса");
      }
      let marked;
      if (plan_amount != null) {
        if (!payday_actual || income || schedule_entry || !Number.isFinite(plan_amount) || plan_amount < amount) fail("Проверьте сумму по плану выплаты");
        const progress = paydayGoalProgress(payday_actual, goal, plan_amount, db.payday_goal_contributions, Boolean(schedule));
        marked = progress.marked;
        if (!progress.remaining && marked) return clone({ contribution: marked, goal: target });
        if (progress.remaining !== amount) fail("Взносы изменились. Откройте перевод заново");
      }
      allocationSource(income, payday_actual, amount);
      const created = stamp();
      const source = payday_actual ? { payday_actual } : { income };
      const contribution = marked || {
        id: newId(), ...source, goal, goal_name: target.name, amount: 0, created,
        ...(plan_amount != null ? { from_plan: true } : {}),
        ...(schedule_entry ? { schedule_entry } : {})
      };
      contribution.amount = Math.round((contribution.amount + amount) * 100) / 100;
      target.saved = Math.round(((target.saved || 0) + amount) * 100) / 100;
      target.updated = created;
      if (!marked) db[payday_actual ? "payday_goal_contributions" : "income_goal_contributions"].push(contribution);
      return clone({ contribution, goal: target });
    },

    async undoPaydayGoalPlan(id, amount) {
      const contribution = find("payday_goal_contributions", id);
      if (!contribution.from_plan) fail("Пополнение не найдено");
      if (contribution.amount !== amount) fail("Взносы изменились. Откройте отмену заново");
      const goal = find("goals", contribution.goal);
      if (amount > goal.saved) fail("На цели осталось меньше суммы этого пополнения");
      goal.saved = Math.round((goal.saved - amount) * 100) / 100;
      goal.updated = stamp();
      db.payday_goal_contributions = db.payday_goal_contributions.filter(item => item.id !== id);
      return clone({ goal });
    },

    async recordAccountOperation({ account, toAccount, type, amount, name, date, other_income, payday_actual }) {
      find("money_accounts", account);
      if (type === "transfer") {
        find("money_accounts", toAccount);
        if (account === toAccount) fail("Выберите другой счёт");
      }
      if ((other_income || payday_actual) && type !== "deposit") fail("Доход можно зачислить только пополнением счёта");
      const source = allocationSource(other_income, payday_actual, amount);
      const operation = {
        id: newId(), household: user.household, type, account, to_account: type === "transfer" ? toAccount : "",
        amount, name: name || source.name || { deposit: "Пополнение", purchase: "Расход", transfer: "Перевод" }[type],
        ...source.fields,
        date: dayToPb(date), created: stamp()
      };
      db.money_account_operations.push(operation);
      return clone(operation);
    },

    async recordOperation(body) {
      const envelope = find("envelopes", body.envelope);
      const deposit = body.type === "deposit";
      const transfer = body.type === "transfer";
      const account = body.money_account ? find("money_accounts", body.money_account) : null;
      const toAccount = body.to_money_account ? find("money_accounts", body.to_money_account) : null;
      const toEnvelope = transfer ? find("envelopes", body.to_envelope) : null;
      if (toEnvelope === envelope) fail("Выберите другой конверт, куда переводить");
      if (!deposit && body.amount > envelope.balance) fail(`В конверте «${envelope.name}» недостаточно денег`);
      if ((body.other_income || body.payday_actual) && !deposit) fail("Доход можно распределить только пополнением конверта");
      const source = allocationSource(body.other_income, body.payday_actual, body.amount);
      if (account && transfer) fail("Укажите перевод между конвертами");
      if (toAccount && (body.type !== "purchase" || account)) fail("Укажите перевод из конверта на счёт");
      envelope.balance += deposit ? body.amount : -body.amount;
      envelope.updated = stamp();
      if (toEnvelope) {
        toEnvelope.balance += body.amount;
        toEnvelope.updated = stamp();
      }
      const operation = {
        id: newId(), envelope: envelope.id, envelope_name: envelope.name, type: body.type, amount: body.amount,
        name: body.name || source.name || (transfer ? "Перевод" : deposit ? "Пополнение" : "Покупка"),
        days: body.type === "purchase" ? body.days : 0,
        ...source.fields,
        ...(body.payday_actual ? { payday_deposit: true } : {}),
        ...(account ? { money_account: account.id, money_account_name: moneyAccountLabel(account) } : {}),
        ...(toAccount ? { to_money_account: toAccount.id, to_money_account_name: moneyAccountLabel(toAccount) } : {}),
        ...(toEnvelope ? { to_envelope: toEnvelope.id, to_envelope_name: toEnvelope.name } : {}),
        date: dayToPb(body.date), created_by: user.id, created: stamp(), updated: stamp()
      };
      db.operations.push(operation);
      return clone(toEnvelope ? { operation, envelope, toEnvelope } : { operation, envelope });
    },
    async undoOperation(id) {
      const operation = find("operations", id);
      const envelope = find("envelopes", operation.envelope);
      if (operation.type === "transfer") {
        const toEnvelope = find("envelopes", operation.to_envelope);
        if (operation.amount > toEnvelope.balance) fail(`Нельзя отменить перевод: в «${toEnvelope.name}» осталось меньше`);
        toEnvelope.balance -= operation.amount;
        envelope.balance += operation.amount;
        db.operations = db.operations.filter(record => record.id !== id);
        return clone({ envelope, toEnvelope });
      }
      const deposit = operation.type === "deposit";
      if (deposit && operation.amount > envelope.balance) fail(`Нельзя отменить пополнение: в «${envelope.name}» осталось меньше`);
      envelope.balance += deposit ? -operation.amount : operation.amount;
      db.operations = db.operations.filter(record => record.id !== id);
      return clone({ envelope });
    },

    changePassword: async () => clone(user),
    subscribe: async () => {},
    unsubscribe: async () => {}
  };
}
