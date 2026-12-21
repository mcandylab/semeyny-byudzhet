// State of the mobile family budget: a cache of PocketBase records, the views
// the screens read, and the actions that change records. The api is
// createPocketbaseApi (the real app) or createDemoApi (the design pages).

import { automaticWorkdays, calculate, currentPayday, paydayNominalDate, paydaysInMonth, roundMoney } from "~/utils/budget";
import { COLLECTIONS, errorMessage } from "~/utils/family-api";
import { goalFromRecord, planFromRecords } from "~/utils/family-plan";
import { actualPaydayBalance, goalScheduleProgress, paydayGoalPlan } from "~/utils/payday-actual";
import { otherIncomeBalances } from "~/utils/other-income";
import { activeEnvelopePurposes, unassignedEnvelopeMoney } from "~/utils/envelope-purposes";
import { envelopeOptions as optionsOf, groupEnvelopeRows } from "~/utils/envelope-groups";
import { closeLocalSettings, pendingLocalSettings, readLocalSettings } from "~/utils/envelope-import";
import { freeBalanceEnvelope, reserveBreakdown, reserveSnapshot, spentByReserve } from "~/utils/envelope-reserves";
import { envelopeMonthFlow, visibleEnvelopeBalances } from "~/utils/envelope-visibility";
import { accountBreakdown } from "~/utils/account-breakdown";
import {
  accountKind, accountLabel, byPosition, categoryMeta, dayFromPb, dayToPb, groupOperationsByDay, monthKey, nextPosition, todayKey
} from "~/utils/family";

const BUDGET_KEY = Symbol("family-budget");
const emptyDb = () => ({ ...Object.fromEntries(COLLECTIONS.map(name => [name, []])), envelopePurposesAvailable: false, envelopeSettingsAvailable: false });

export function provideFamilyBudget(budget) {
  provide(BUDGET_KEY, budget);
}

export function useFamilyBudget() {
  const budget = inject(BUDGET_KEY, null);
  if (!budget) throw new Error("useFamilyBudget() вызван вне MobileApp");
  return budget;
}

export function createFamilyBudget(api) {
  const db = reactive(emptyDb());
  const user = ref(api.currentUser());
  // signed-out → loading → ready, or error when the budget could not be loaded.
  const phase = ref(user.value ? "loading" : "signed-out");
  const loadError = ref("");
  const online = ref(true);
  const saving = ref(0);
  const month = ref(monthKey());
  const today = ref(todayKey());
  const toast = ref(null);
  let toastTimer;
  let connectedBefore = false;

  // The design pages render on the server, so the demo data is there from the start.
  if (api.snapshot) {
    Object.assign(db, api.snapshot());
    if (user.value) phase.value = "ready";
  }

  /* ---------- Views ---------- */

  const household = computed(() => db.households[0] || null);
  const isOwner = computed(() => user.value?.role === "owner");
  const codeById = computed(() => Object.fromEntries(db.categories.map(item => [item.id, item.code])));
  const idByCode = computed(() => Object.fromEntries(db.categories.map(item => [item.code, item.id])));
  const paidKeys = computed(() => new Set(db.expense_payments.map(item => `${item.expense}:${item.month}`)));
  const isExpensePaid = (id, period) => paidKeys.value.has(`${id}:${period}`);
  const categoryOf = record => codeById.value[record.category] || "other";

  const expenses = computed(() => [...db.expenses].sort(byPosition).map(record => {
    const category = categoryOf(record);
    return {
      id: record.id,
      name: record.name,
      amount: record.amount || 0,
      payday: Number(record.payday) === 20 ? 20 : 5,
      category,
      meta: categoryMeta(category),
      paid: isExpensePaid(record.id, month.value)
    };
  }));

  const envelopePurposesAvailable = computed(() => db.envelopePurposesAvailable);
  const purposesByEnvelope = computed(() => activeEnvelopePurposes(db.operations));
  const allEnvelopes = computed(() => [...db.envelopes].sort(byPosition).map(record => {
    const category = categoryOf(record);
    const meta = categoryMeta(category);
    const amount = record.balance || 0;
    const purposes = purposesByEnvelope.value[record.id] || [];
    return {
      id: record.id, name: record.name, amount, purposes, unassigned: unassignedEnvelopeMoney(amount, purposes),
      category, icon: meta.icon, color: meta.color,
      archived: Boolean(record.archived)
    };
  }));
  const activeEnvelopes = computed(() => allEnvelopes.value.filter(item => !item.archived));
  const envelopeView = computed(() => visibleEnvelopeBalances(activeEnvelopes.value,
    db.envelopes.filter(record => record.account_only).map(record => ({ ...record.account_only, id: record.id }))));
  const envelopes = computed(() => envelopeView.value.visible);
  const accountOnly = computed(() => envelopeView.value.accountOnly);
  const envelopeTotal = computed(() => envelopeView.value.total);
  const envelopeGroups = computed(() => [...db.envelope_groups]
    .sort((a, b) => String(a.created).localeCompare(String(b.created)))
    .map(record => ({ id: record.id, name: record.name, category: categoryOf(record), members: record.members, updated: record.updated })));
  const envelopeRows = computed(() => groupEnvelopeRows(envelopes.value, envelopeGroups.value));
  const envelopeOptions = computed(() => optionsOf(envelopeRows.value));
  // What the unassigned money of an envelope is set aside for, by envelope ID.
  const reserves = computed(() => {
    const plans = Object.fromEntries(db.envelopes.map(record => [record.id, record.reserve_plan]));
    const spent = spentByReserve(db.operations);
    return Object.fromEntries(envelopes.value.filter(item => plans[item.id])
      .map(item => [item.id, reserveBreakdown(item, plans[item.id], spent)]));
  });
  const freeEnvelope = computed(() => freeBalanceEnvelope(envelopes.value));
  const homeReserves = computed(() => Object.values(reserves.value).filter(plan =>
    plan.onHome && plan.free > 0 && plan.id !== freeEnvelope.value?.id));
  const archivedEnvelopes = computed(() => allEnvelopes.value.filter(item => item.archived));
  const envelopeById = computed(() => Object.fromEntries(allEnvelopes.value.map(item => [item.id, item])));

  // Where the money of the envelopes lies; together the accounts hold exactly as much.
  const allAccounts = computed(() => [...db.accounts].sort(byPosition).map(record => {
    const kind = accountKind(record.kind);
    return {
      id: record.id, name: record.name, subtitle: record.subtitle || "", description: record.description || "",
      label: accountLabel(record), kind: record.kind || "account", kindLabel: kind.label,
      amount: record.balance || 0, icon: kind.icon, color: kind.color, archived: Boolean(record.archived),
      manualBreakdown: record.manual_breakdown, updated: record.updated
    };
  }));
  const accountDescriptionsAvailable = computed(() => db.accounts.some(record => Object.hasOwn(record, "description")));
  const accounts = computed(() => allAccounts.value.filter(item => !item.archived));
  const archivedAccounts = computed(() => allAccounts.value.filter(item => item.archived));
  const accountById = computed(() => Object.fromEntries(allAccounts.value.map(item => [item.id, item])));
  const accountsTotal = computed(() => roundMoney(accounts.value.reduce((total, item) => total + item.amount, 0)));
  const accountBreakdowns = computed(() => accountBreakdown(allAccounts.value, allEnvelopes.value, db.operations));

  const OPERATION_TYPES = ["purchase", "deposit", "transfer", "account_transfer"];
  const operations = computed(() => db.operations.map(record => {
    const envelope = envelopeById.value[record.envelope];
    const type = OPERATION_TYPES.includes(record.type) ? record.type : "purchase";
    return {
      id: record.id,
      type,
      name: record.name,
      purposeName: record.purpose_name || "",
      amount: record.amount || 0,
      days: record.days || 0,
      date: dayFromPb(record.date),
      created: record.created,
      envelopeId: record.envelope || "",
      // The names envelopes and accounts had when the operation was recorded.
      envelope: record.envelope_name || "",
      toEnvelopeId: type === "transfer" ? record.to_envelope : "",
      toEnvelope: type === "transfer" ? record.to_envelope_name : "",
      accountId: record.account || "",
      account: record.account_name || "",
      toAccountId: type === "account_transfer" ? record.to_account : "",
      toAccount: type === "account_transfer" ? record.to_account_name : "",
      paydayActualId: record.payday_actual || "",
      paydayDeposit: Boolean(record.payday_deposit),
      otherIncomeId: record.other_income || "",
      icon: envelope?.icon || "cart",
      color: envelope?.color || "var(--m-muted)"
    };
  }).sort((a, b) => b.date.localeCompare(a.date) || String(b.created).localeCompare(String(a.created))));

  const operationGroups = computed(() => groupOperationsByDay(operations.value));
  const otherIncome = computed(() => otherIncomeBalances(db.other_income, db.operations, db.income_goal_contributions)
    .map(record => ({ ...record, date: dayFromPb(record.date) }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.created.localeCompare(a.created) || b.id.localeCompare(a.id)));

  const allGoals = computed(() => [...db.goals].sort(byPosition).map(goalFromRecord));
  const goals = computed(() => allGoals.value.filter(goal => !goal.closed));
  const closedGoals = computed(() => allGoals.value.filter(goal => goal.closed));

  // The old app's state shape, so calculate() gives exactly the same totals.
  const plan = computed(() => planFromRecords(db));
  const calc = computed(() => calculate({ ...plan.value, month: month.value }));
  const calendarPaydays = computed(() => paydaysInMonth({ ...plan.value, month: month.value }, calc.value));
  // The payday the family lives on now, whatever month the screens show.
  const paydayAt = date => currentPayday(plan.value, date);
  const current = computed(() => paydayAt(today.value));
  const getPaydayActual = (month, payday) => db.payday_actuals.find(record => record.month === month && record.payday === String(payday));
  function getPaydayBalance(month, payday) {
    const actual = getPaydayActual(month, payday);
    return actual && actualPaydayBalance(actual, db.expenses, paidKeys.value, db.operations, db.payday_goal_contributions);
  }
  const getPaydayGoalProgress = (month, payday, goal, planned) => paydayGoalPlan(
    month, payday, getPaydayActual(month, payday)?.id, goal, planned, db.payday_actuals, db.payday_goal_contributions, db.income_goal_contributions
  );
  const getGoalScheduleProgress = (schedule, goal) => goalScheduleProgress(
    schedule, goal, db.payday_actuals, db.payday_goal_contributions, db.income_goal_contributions
  );
  const goalFundingSources = computed(() => [
    ...db.payday_actuals.map(item => ({
      id: item.id, kind: "payday", date: paydayNominalDate(item.month, Number(item.payday)),
      remaining: getPaydayBalance(item.month, item.payday).remaining
    })),
    ...otherIncome.value.map(item => ({ id: item.id, kind: "income", date: item.date, name: item.source, remaining: item.remaining }))
  ].filter(item => item.remaining > 0).sort((a, b) => b.date.localeCompare(a.date)));
  const autoWorkdays = computed(() => automaticWorkdays(month.value));
  const workdaysManual = computed(() => db.workday_overrides.some(item => item.month === month.value));

  const categoryTotals = computed(() => {
    const totals = {};
    for (const item of expenses.value) {
      totals[item.category] ||= { key: item.category, amount: 0, count: 0, ...item.meta };
      totals[item.category].amount += item.amount;
      totals[item.category].count += 1;
    }
    return Object.values(totals).sort((a, b) => b.amount - a.amount);
  });

  const monthFlow = computed(() => envelopeMonthFlow(operations.value, month.value, accountOnly.value));

  const members = computed(() => [...db.users].sort((a, b) => (
    (a.role === "owner" ? 0 : 1) - (b.role === "owner" ? 0 : 1) || String(a.created).localeCompare(String(b.created))
  )));
  const invites = computed(() => {
    const now = new Date().toISOString().replace("T", " ");
    return db.invites.filter(item => !item.used_by && item.expires_at > now).sort((a, b) => String(b.created).localeCompare(String(a.created)));
  });

  const lastChange = computed(() => [
    "households", "expenses", "expense_payments", "envelopes", "accounts", "operations", "goals", "workday_overrides",
    "payday_actuals", "other_income", "income_goal_contributions", "envelope_groups"
  ]
    .flatMap(name => db[name].map(record => record.updated || record.created || ""))
    .sort()
    .pop() || "");

  const status = computed(() => (!online.value ? "offline" : saving.value ? "saving" : "saved"));

  /* ---------- Cache ---------- */

  function put(name, record) {
    const list = db[name];
    const index = list.findIndex(item => item.id === record.id);
    if (index === -1) list.push(record);
    else list[index] = record;
    if (name === "users" && record.id === user.value?.id) user.value = { ...user.value, ...record };
  }

  function drop(name, id) {
    const index = db[name].findIndex(item => item.id === id);
    if (index !== -1) db[name].splice(index, 1);
    if (name === "expenses") db.expense_payments = db.expense_payments.filter(item => item.expense !== id);
    if (name === "users" && id === user.value?.id) signedOut("Вас удалили из семейного бюджета");
  }

  function onRecord(name, action, record) {
    if (action === "delete") drop(name, record.id);
    else put(name, record);
  }

  async function reload() {
    const data = await api.load(user.value);
    for (const name of COLLECTIONS) db[name] = data[name];
    db.envelopePurposesAvailable = data.envelopePurposesAvailable;
    db.envelopeSettingsAvailable = data.envelopeSettingsAvailable;
    online.value = true;
  }

  const live = {
    onRecord,
    onConnect() {
      online.value = true;
      // After a lost connection, catch up on what changed meanwhile.
      if (connectedBefore) reload().catch(() => {});
      connectedBefore = true;
    },
    onDisconnect() {
      online.value = false;
    }
  };

  /* ---------- Session ---------- */

  function notify(text, tone = "ok") {
    if (!text) return;
    toast.value = { text, tone, id: Date.now() };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.value = null; }, tone === "error" ? 4200 : 2600);
  }

  function signedOut(message = "") {
    api.logout().catch(() => {});
    user.value = null;
    Object.assign(db, emptyDb());
    localEntries.value = null;
    phase.value = "signed-out";
    connectedBefore = false;
    if (message) notify(message, "error");
  }

  async function start() {
    if (!user.value) {
      phase.value = "signed-out";
      return;
    }
    if (api.snapshot) {
      Object.assign(db, api.snapshot());
      phase.value = "ready";
      return;
    }
    phase.value = "loading";
    loadError.value = "";
    try {
      user.value = await api.refresh();
      await reload();
      await api.subscribe(live);
      findLocalSettings();
      phase.value = "ready";
    } catch (error) {
      if ([401, 403, 404].includes(error?.status)) {
        signedOut("Войдите ещё раз");
        return;
      }
      loadError.value = errorMessage(error, "Не удалось загрузить бюджет");
      phase.value = "error";
    }
  }

  function onVisible() {
    if (document.visibilityState !== "visible") return;
    today.value = todayKey();
    // Phones pause background tabs and may drop the live connection silently.
    if (phase.value === "ready" && !api.snapshot) reload().catch(() => {});
  }

  function attach() {
    document.addEventListener("visibilitychange", onVisible);
    return start();
  }

  function detach() {
    document.removeEventListener("visibilitychange", onVisible);
    clearTimeout(toastTimer);
    api.unsubscribe();
  }

  async function login(username, password) {
    try {
      user.value = await api.login(username, password);
    } catch (error) {
      return error?.status === 400 ? "Неверный логин или пароль" : errorMessage(error, "Не удалось войти");
    }
    await start();
    return "";
  }

  async function join(form) {
    try {
      user.value = await api.join(form);
    } catch (error) {
      return errorMessage(error, "Не удалось присоединиться к семье");
    }
    await start();
    return "";
  }

  async function logout() {
    signedOut();
  }

  /* ---------- Changes ---------- */

  const inputError = message => Object.assign(new Error(message), { friendly: true });

  // Runs a change, reports errors in a toast and tells whether it worked.
  async function run(task, fallback) {
    saving.value += 1;
    try {
      await task();
      return true;
    } catch (error) {
      notify(errorMessage(error, fallback), "error");
      if (error?.status === 401) signedOut();
      return false;
    } finally {
      saving.value -= 1;
    }
  }

  const householdId = () => household.value?.id || user.value?.household;

  function updateHousehold(patch) {
    return run(async () => put("households", await api.update("households", householdId(), patch)));
  }

  function savePaydayActual(form) {
    return run(async () => {
      const { actual, operations } = await api.savePaydayActual(form);
      put("payday_actuals", actual);
      for (const operation of operations) put("operations", operation);
    }, "Не удалось сохранить фактическую выплату");
  }

  function saveOtherIncome({ id, source, amount, date }) {
    return run(async () => {
      const data = { source: source.trim(), amount };
      const record = id
        ? await api.updateOtherIncome(id, { ...data, date })
        : await api.create("other_income", { ...data, date: dayToPb(date), household: householdId() });
      put("other_income", record);
    }, "Не удалось сохранить доход");
  }

  function contributeIncomeToGoal(form) {
    return run(async () => {
      const { goal, contribution } = await api.contributeIncomeToGoal(form);
      put("goals", goal);
      put(form.payday_actual ? "payday_goal_contributions" : "income_goal_contributions", contribution);
    }, "Не удалось пополнить цель");
  }

  function undoPaydayGoalPlan(id, amount) {
    return run(async () => {
      const { goal } = await api.undoPaydayGoalPlan(id, amount);
      put("goals", goal);
      drop("payday_goal_contributions", id);
    }, "Не удалось отменить пополнение");
  }

  function saveWorkdays(key, first, second) {
    return run(async () => {
      const auto = automaticWorkdays(key);
      const existing = db.workday_overrides.find(item => item.month === key);
      if (first === auto.first && second === auto.second) {
        if (existing) {
          await api.remove("workday_overrides", existing.id);
          drop("workday_overrides", existing.id);
        }
        return;
      }
      const data = { first_days: first, second_days: second };
      put("workday_overrides", existing
        ? await api.update("workday_overrides", existing.id, data)
        : await api.create("workday_overrides", { household: householdId(), month: key, ...data }));
    });
  }

  async function switchPaid(expenseId, period) {
    const existing = db.expense_payments.find(item => item.expense === expenseId && item.month === period);
    if (existing?.id.startsWith("pending-")) return;
    if (existing) {
      // The check mark changes at once; the server catches up.
      drop("expense_payments", existing.id);
      try {
        await api.remove("expense_payments", existing.id);
      } catch (error) {
        if (error?.status !== 404) {
          put("expense_payments", existing);
          throw error;
        }
      }
      return;
    }
    const pending = { id: `pending-${expenseId}-${period}`, expense: expenseId, month: period };
    put("expense_payments", pending);
    try {
      const record = await api.create("expense_payments", { expense: expenseId, month: period });
      drop("expense_payments", pending.id);
      put("expense_payments", record);
    } catch (error) {
      drop("expense_payments", pending.id);
      throw error;
    }
  }

  const togglePaid = (expenseId, period = month.value) => run(() => switchPaid(expenseId, period));

  function saveExpense(form) {
    const period = form.paidMonth || month.value;
    return run(async () => {
      const data = {
        name: form.name.trim() || "Без названия",
        amount: form.amount,
        category: idByCode.value[form.category] || idByCode.value.other,
        payday: String(form.payday)
      };
      const record = form.id
        ? await api.update("expenses", form.id, data)
        : await api.create("expenses", { ...data, household: householdId(), position: nextPosition(db.expenses) });
      put("expenses", record);
      if (Boolean(form.paid) !== isExpensePaid(record.id, period)) await switchPaid(record.id, period);
    });
  }

  function deleteExpense(id) {
    return run(async () => {
      await api.remove("expenses", id);
      drop("expenses", id);
    }, "Не удалось удалить расход");
  }

  // The server answers a change of money with every envelope and account it touched.
  function putMoved({ envelope, toEnvelope, account, toAccount, operation }) {
    for (const record of [envelope, toEnvelope]) if (record) put("envelopes", record);
    for (const record of [account, toAccount]) if (record) put("accounts", record);
    if (operation) put("operations", operation);
  }

  // `amount` is the balance typed by hand (left out when it did not change);
  // the difference comes from `account` or goes back to it.
  function saveEnvelope(form) {
    return run(async () => {
      const plan = reserves.value[form.id];
      if (plan && form.amount !== undefined && form.amount < plan.minimum) {
        throw inputError("Сначала уменьшите суммы назначений");
      }
      if (form.free) {
        if (!plan || plan.shortage || plan.free !== form.previousFree) {
          throw inputError("Остаток изменился. Откройте его заново");
        }
        putMoved(await api.setEnvelopeBalance(form.id, { balance: form.amount, account: form.account }));
        return;
      }
      const data = {
        name: form.name.trim() || "Конверт",
        category: idByCode.value[form.category] || idByCode.value.other
      };
      const record = form.id
        ? await api.update("envelopes", form.id, data)
        : await api.create("envelopes", { ...data, household: householdId(), archived: false, position: nextPosition(db.envelopes) });
      put("envelopes", record);
      // If the balance fails, saving again updates this envelope instead of making another.
      form.id = record.id;
      if (form.amount !== undefined && form.amount !== (record.balance || 0)) {
        putMoved(await api.setEnvelopeBalance(record.id, { balance: form.amount, account: form.account }));
      }
    });
  }

  function setEnvelopeArchived(id, archived) {
    return run(async () => put("envelopes", await api.update("envelopes", id, { archived })));
  }

  // A new balance typed by hand moves the difference from `counterpart` (or to it)
  // as a transfer between accounts, so it stays in the history.
  function saveAccount(form) {
    return run(async () => {
      const data = { name: form.name.trim() || "Счёт", subtitle: form.subtitle.trim(), kind: form.kind };
      if (accountDescriptionsAvailable.value && form.description !== undefined) data.description = form.description.trim();
      const record = form.id
        ? await api.update("accounts", form.id, data)
        : await api.create("accounts", { ...data, household: householdId(), archived: false, position: nextPosition(db.accounts) });
      put("accounts", record);
      form.id = record.id;
      const change = roundMoney((form.amount ?? record.balance) - (record.balance || 0));
      if (!change) return;
      putMoved(await api.recordOperation({
        type: "account_transfer",
        account: change > 0 ? form.counterpart : record.id,
        to_account: change > 0 ? record.id : form.counterpart,
        name: "",
        amount: Math.abs(change),
        days: 0,
        date: todayKey()
      }));
    });
  }

  function setAccountArchived(id, archived) {
    return run(async () => put("accounts", await api.update("accounts", id, { archived })));
  }

  function saveAccountBreakdown(id, form) {
    return run(async () => put("accounts", await api.saveAccountBreakdown(id, form)), "Не удалось сохранить назначения");
  }

  // How the family arranges its envelopes: seen by everyone, never changes a balance.
  function changeSettings(task, fallback) {
    return run(async () => {
      if (!db.envelopeSettingsAvailable) throw inputError("Эта настройка появится после обновления сервера");
      await task();
    }, fallback);
  }

  // `updated` is the group as it was opened: the server refuses to overwrite a newer one.
  function saveEnvelopeGroup({ id, name, category, members, updated }) {
    return changeSettings(async () => put("envelope_groups", await api.saveEnvelopeGroup(id, {
      name: name.trim(), category: idByCode.value[category] || idByCode.value.other, members, updated
    })), "Не удалось сохранить состав конверта");
  }

  function deleteEnvelopeGroup({ id, updated }) {
    return changeSettings(async () => {
      const current = db.envelope_groups.find(record => record.id === id);
      if (current && current.updated !== updated) throw inputError("Состав конверта изменился. Откройте его заново.");
      // Somebody else may have separated them a moment ago.
      await api.remove("envelope_groups", id).catch((error) => { if (error?.status !== 404) throw error; });
      drop("envelope_groups", id);
    }, "Не удалось разъединить конверты");
  }

  // `rows` hold what is left for each item; `original` is the plan as it was opened.
  function saveReserves(id, rows, onHome, original) {
    return changeSettings(async () => put("envelopes", await api.saveEnvelopeReserves(id, {
      items: rows, on_home: onHome, expected: reserveSnapshot(original)
    })), "Не удалось сохранить распределение");
  }

  function setAccountOnly({ id, name, amount }, enabled) {
    return changeSettings(async () => put("envelopes", await api.setEnvelopeAccountOnly(id, { enabled, name, amount })),
      "Не удалось изменить список конвертов");
  }

  // Settings this browser kept before they were shared (utils/envelope-import.js).
  const localEntries = ref(null);
  const localSettings = computed(() => localEntries.value && db.envelopeSettingsAvailable
    ? pendingLocalSettings(localEntries.value, { envelopes: db.envelopes, groups: db.envelope_groups })
    : null);

  function findLocalSettings() {
    localEntries.value = null;
    if (api.demo || !household.value) return;
    try {
      localEntries.value = readLocalSettings(localStorage, household.value.id);
      // Everything here is already arranged by the family, so never offer it again.
      if (localEntries.value && db.envelopeSettingsAvailable && !localSettings.value) dismissLocalSettings();
    } catch {
      // Storage may be closed by the browser: then there is nothing to take over.
    }
  }

  function dismissLocalSettings() {
    localEntries.value = null;
    try {
      closeLocalSettings(localStorage, household.value.id);
    } catch {}
  }

  async function shareLocalSettings() {
    let skipped = 0;
    const done = await changeSettings(async () => {
      ({ skipped } = await api.importEnvelopeSettings(localSettings.value));
      dismissLocalSettings();
      await reload().catch(() => {});
    }, "Не удалось перенести настройки");
    if (done) notify(skipped ? `Настройки перенесены, пропущено: ${skipped}. Проверьте конверты` : "Теперь эти настройки видит вся семья");
    return done;
  }

  function saveListOrder(collection, form, fallback) {
    return run(async () => {
      const items = await api.moveListItem(collection, form);
      for (const item of items) put(collection, item);
    }, fallback);
  }
  const moveEnvelope = form => saveListOrder("envelopes", form, "Не удалось сохранить порядок конвертов");
  const moveGoal = form => saveListOrder("goals", form, "Не удалось сохранить порядок целей");

  function recordOperation(form) {
    const transfer = form.type === "transfer" || form.type === "account_transfer";
    const body = { type: form.type, name: form.name?.trim(), amount: form.amount, days: form.type === "purchase" ? form.days : 0, date: form.date };
    if (form.type === "account_transfer") Object.assign(body, { account: form.account, to_account: form.toAccount });
    else if (form.type === "transfer") Object.assign(body, { envelope: form.envelope, to_envelope: form.toEnvelope });
    else Object.assign(body, { envelope: form.envelope, account: form.account });
    if (form.type === "deposit" && form.purposeName?.trim()) body.purpose_name = form.purposeName.trim();
    if ((form.type === "purchase" || form.type === "transfer") && form.purposeDeposit) body.purpose_deposit = form.purposeDeposit;
    if (form.reserveId) body.reserve = form.reserveId;
    // A deposit may hand out an income or a payday that was already received.
    if (form.otherIncome) body.other_income = form.otherIncome;
    if (form.paydayActual) body.payday_actual = form.paydayActual;
    return run(async () => {
      if (accountOnly.value.some(item => item.id === body.envelope || item.id === body.to_envelope)) {
        throw inputError("Этот конверт убран из списка. Выберите другой.");
      }
      const plan = reserves.value[body.envelope];
      if (form.free && !plan) throw inputError("Откройте остаток заново");
      if (form.reserveId) {
        const item = plan?.items.find(row => row.id === form.reserveId);
        if (!item || plan.shortage || !["purchase", "transfer"].includes(body.type) || body.amount > item.amount) {
          throw inputError("Проверьте остаток назначения");
        }
      } else if (plan && !body.purpose_deposit && (body.type === "purchase" || body.type === "transfer") && body.amount > plan.free) {
        throw inputError("Недостаточно свободных денег в конверте");
      }
      putMoved(await api.recordOperation(body));
    }, transfer ? "Не удалось перевести деньги" : "Не удалось записать операцию");
  }

  function undoOperation(id) {
    return run(async () => {
      const op = db.operations.find(item => item.id === id);
      // Reversing a deposit or incoming transfer withdraws from the recipient.
      const source = op?.type === "transfer" ? op.to_envelope : op?.type === "deposit" && !op.purpose_name ? op.envelope : null;
      const plan = reserves.value[source];
      if (plan && op.amount > plan.free) {
        throw inputError(`Часть этих денег уже отложена. Сначала измените назначения в «${plan.name}».`);
      }
      putMoved(await api.undoOperation(id));
      drop("operations", id);
    }, "Не удалось отменить операцию");
  }

  function saveGoal(form) {
    return run(async () => {
      const data = {
        name: form.name.trim() || "Новая цель",
        target: form.target,
        ...(form.saved === undefined ? {} : { saved: form.saved }),
        ...(form.schedule === undefined ? {} : { schedule: form.schedule, planned: 0, payday: "" }),
        due_date: dayToPb(form.dueDate)
      };
      put("goals", form.id
        ? await api.update("goals", form.id, data)
        : await api.create("goals", { ...data, household: householdId(), closed: false, position: nextPosition(db.goals) }));
    });
  }

  function setGoalClosed(id, closed) {
    // A closed goal keeps its planned amount for the payday it was closed after
    // and stops taking money from the next one (calculate in utils/budget.js).
    return run(async () => put("goals", await api.update("goals", id, { closed, closed_at: closed ? dayToPb(todayKey()) : "" })));
  }

  function deleteGoal(id) {
    return run(async () => {
      await api.remove("goals", id);
      drop("goals", id);
    }, "Не удалось удалить цель");
  }

  async function createInvite() {
    let invite = null;
    await run(async () => {
      invite = await api.create("invites", { household: householdId() });
      put("invites", invite);
    }, "Не удалось создать приглашение");
    return invite;
  }

  function deleteInvite(id) {
    return run(async () => {
      await api.remove("invites", id);
      drop("invites", id);
    });
  }

  function removeMember(id) {
    return run(async () => {
      await api.remove("users", id);
      drop("users", id);
    }, "Не удалось удалить участника");
  }

  function renameMe(name) {
    return run(async () => put("users", await api.update("users", user.value.id, { name: name.trim() || user.value.username })));
  }

  function changePassword(oldPassword, password) {
    return run(async () => {
      user.value = await api.changePassword(user.value, oldPassword, password);
      // The old session is gone, so the live connection signs in again.
      await api.unsubscribe();
      connectedBefore = false;
      await api.subscribe(live);
    }, "Не удалось сменить пароль. Проверьте текущий пароль");
  }

  // The backup file of the old app (its "Скачать копию"), readable by both apps.
  function backup() {
    return {
      version: 1,
      month: month.value,
      settings: { salary: household.value?.salary || 0, titheRate: household.value?.tithe_rate || 0 },
      workdays: Object.fromEntries(db.workday_overrides.map(item => [item.month, { first: item.first_days, second: item.second_days }])),
      expenses: expenses.value.map(item => ({
        id: item.id, name: item.name, amount: item.amount, payday: item.payday, category: item.category,
        paidMonths: db.expense_payments.filter(payment => payment.expense === item.id).map(payment => payment.month).sort()
      })),
      balances: activeEnvelopes.value.map(item => ({ id: item.id, name: item.name, amount: item.amount, category: item.category })),
      goals: allGoals.value.map(({ closedAt, updated, ...goal }) => goal),
      // The old app knows only purchases and deposits: a transfer becomes both.
      purchases: [...db.operations]
        // Accounts are unknown there; a transfer between them leaves envelopes as they are.
        .filter(record => record.type !== "account_transfer")
        .sort((a, b) => String(a.created).localeCompare(String(b.created)))
        .flatMap(record => {
          const entry = {
            id: record.id, type: record.type, name: record.name, amount: record.amount, balanceId: record.envelope,
            balanceName: record.envelope_name, days: record.days, date: dayFromPb(record.date)
          };
          if (record.type !== "transfer") return [entry];
          return [
            { ...entry, id: `${record.id}-out`, type: "purchase" },
            { ...entry, id: `${record.id}-in`, type: "deposit", balanceId: record.to_envelope, balanceName: record.to_envelope_name }
          ];
        }),
      creditNote: household.value?.credit_note || "",
      updatedAt: lastChange.value ? lastChange.value.replace(" ", "T") : new Date().toISOString()
    };
  }

  return reactive({
    demo: Boolean(api.demo),
    db, user, phase, loadError, online, saving, status, month, toast,
    household, isOwner, expenses, envelopes, archivedEnvelopes, envelopeById, envelopePurposesAvailable,
    envelopeGroups, envelopeRows, envelopeOptions, saveEnvelopeGroup, deleteEnvelopeGroup,
    reserves, freeEnvelope, homeReserves, saveReserves, accountOnly, envelopeTotal, setAccountOnly,
    localSettings, shareLocalSettings, dismissLocalSettings,
    accounts, archivedAccounts, accountById, accountsTotal, accountBreakdowns, accountDescriptionsAvailable, operations, operationGroups, otherIncome,
    goals, closedGoals, calc, calendarPaydays, current, paydayAt, getPaydayActual, getPaydayBalance, getPaydayGoalProgress, getGoalScheduleProgress,
    goalFundingSources, autoWorkdays, workdaysManual, categoryTotals, monthFlow,
    members, invites, lastChange,
    attach, detach, start, login, join, logout, notify, backup,
    updateHousehold, savePaydayActual, saveOtherIncome, contributeIncomeToGoal, undoPaydayGoalPlan,
    saveWorkdays, isExpensePaid, togglePaid, saveExpense, deleteExpense, saveEnvelope, setEnvelopeArchived, moveEnvelope,
    saveAccount, setAccountArchived, saveAccountBreakdown,
    recordOperation, undoOperation, saveGoal, setGoalClosed, deleteGoal, moveGoal,
    createInvite, deleteInvite, removeMember, renameMe, changePassword
  });
}
