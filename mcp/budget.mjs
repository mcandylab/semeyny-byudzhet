// The family budget as the agent sees it: PocketBase records turned into plain
// answers. The server signs in as its own family member (FAMILY_USERNAME), so
// API rules limit it to that family and the app shows it as the author.

import PocketBase from "pocketbase";
import { calculate, currentPayday, dateKey } from "../app/utils/budget.js";
import { CATEGORY_META } from "../app/utils/family.js";
import { planFromRecords } from "../app/utils/family-plan.js";

const PLAN_COLLECTIONS = ["households", "categories", "expenses", "envelopes", "goals", "workday_overrides"];
const TYPE_LABELS = { purchase: "покупка", deposit: "пополнение", transfer: "перевод" };

// A message for the agent; hooks already answer in Russian.
export class BudgetError extends Error {}

const day = value => String(value || "").slice(0, 10);
const label = code => CATEGORY_META[code]?.label || CATEGORY_META.other.label;
const round2 = value => Math.round(value * 100) / 100;

export function todayIn(timeZone) {
  // en-CA writes dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function createBudget({ url, username, password, timeZone }) {
  const pb = new PocketBase(url);
  pb.autoCancellation(false);
  let signingIn = null;

  function signIn() {
    signingIn ||= pb.collection("users").authWithPassword(username, password)
      .catch(error => {
        if (error?.status === 400) throw new BudgetError("Сервер MCP не может войти в бюджет: проверьте логин и пароль агента");
        throw error;
      })
      .finally(() => { signingIn = null; });
    return signingIn;
  }

  // Every call runs signed in; an expired or revoked session gets one more try.
  async function call(run) {
    if (!pb.authStore.isValid) await signIn();
    try {
      return await run();
    } catch (error) {
      if (error?.status !== 401) throw explain(error);
      await signIn();
      try {
        return await run();
      } catch (retryError) {
        throw explain(retryError);
      }
    }
  }

  function explain(error) {
    if (error instanceof BudgetError || error?.status === undefined) return error;
    if (!error.status) return new BudgetError("Нет связи с сервером бюджета, попробуйте позже");
    const message = String(error.response?.message || "");
    if (error.status === 404) return new BudgetError(/[а-яё]/i.test(message) ? message : "Запись не найдена");
    if (error.status < 500 && /[а-яё]/i.test(message)) return new BudgetError(message);
    if (error.status === 429) return new BudgetError("Слишком много запросов, подождите минуту");
    return error;
  }

  const me = () => pb.authStore.record;
  const today = () => todayIn(timeZone);

  async function loadPlanRecords() {
    const lists = await Promise.all(PLAN_COLLECTIONS.map(name => pb.collection(name).getFullList({ batch: 500 })));
    return Object.fromEntries(PLAN_COLLECTIONS.map((name, index) => [name, lists[index]]));
  }

  const envelopeOut = (record, codeById) => ({
    id: record.id,
    name: record.name,
    balance: record.balance || 0,
    category: label(codeById[record.category]),
    ...(record.archived ? { archived: true } : {})
  });

  const operationOut = record => ({
    id: record.id,
    date: day(record.date),
    type: record.type,
    typeLabel: TYPE_LABELS[record.type] || record.type,
    name: record.name,
    amount: record.amount || 0,
    envelope: record.envelope_name,
    ...(record.type === "transfer" ? { toEnvelope: record.to_envelope_name } : {}),
    ...(record.type === "purchase" && record.days ? { days: record.days } : {}),
    author: record.expand?.created_by?.name || "",
    byAgent: record.created_by === me()?.id,
    recordedAt: record.created
  });

  // An envelope by id or by name: the exact name first, then the only one containing the text.
  async function findEnvelope(text, purpose = "") {
    const query = String(text || "").trim();
    if (!query) throw new BudgetError(`Укажите конверт${purpose ? ` ${purpose}` : ""}`);
    const envelopes = await pb.collection("envelopes").getFullList({ batch: 500, sort: "position,created" });
    const active = envelopes.filter(item => !item.archived);
    const lower = query.toLowerCase();
    const byId = envelopes.find(item => item.id === query);
    if (byId) return byId;
    const exact = active.filter(item => item.name.trim().toLowerCase() === lower);
    if (exact.length === 1) return exact[0];
    const partial = active.filter(item => item.name.toLowerCase().includes(lower));
    if (exact.length === 0 && partial.length === 1) return partial[0];
    const names = (exact.length > 1 ? exact : partial.length > 1 ? partial : active).map(item => `«${item.name}»`).join(", ");
    throw new BudgetError(exact.length > 1 || partial.length > 1
      ? `Под «${query}» подходят несколько конвертов: ${names}. Уточните название`
      : `Конверт «${query}» не найден. Есть: ${names}`);
  }

  return {
    today,

    summary: ({ date } = {}) => call(async () => {
      const records = await loadPlanRecords();
      const plan = planFromRecords(records);
      const at = date || today();
      const payday = currentPayday(plan, at);
      return {
        today: today(),
        payday: {
          day: payday.payday,
          date: dateKey(payday.date),
          nextPaydayDate: dateKey(payday.next),
          paysForDays: payday.period,
          salary: payday.salary,
          regularExpenses: payday.expenses,
          tithe: payday.tithe,
          freeBeforeGoals: payday.free,
          goals: payday.goals.filter(goal => goal.planned > 0).map(goal => ({
            name: goal.name, planned: goal.planned, ...(goal.closed ? { closed: true } : {})
          })),
          goalsTotal: payday.goalAllocated,
          freeAfterGoals: payday.afterGoals,
          food: { budget: payday.foodBudget, days: payday.foodDays, perDay: payday.foodDaily, period: payday.foodPeriod }
        },
        expenses: plan.expenses.filter(item => item.payday === payday.payday).map(item => ({
          name: item.name, amount: item.amount, category: label(item.category)
        })),
        envelopes: {
          total: round2(plan.balances.reduce((total, item) => total + item.amount, 0)),
          count: plan.balances.length
        }
      };
    }),

    monthPlan: ({ month }) => call(async () => {
      const records = await loadPlanRecords();
      const totals = calculate({ ...planFromRecords(records), month });
      const pay = p => ({
        date: dateKey(p.date), paysForDays: p.period, workdays: p.days, salary: p.salary, regularExpenses: p.expenses,
        tithe: p.tithe, freeBeforeGoals: p.free, goalsTotal: p.goalAllocated, freeAfterGoals: p.afterGoals
      });
      return {
        month,
        salary: totals.salary,
        regularExpenses: totals.expenses,
        tithe: totals.tithe,
        freeBeforeGoals: totals.free,
        payday20: pay(totals.p20),
        payday5: pay(totals.p5)
      };
    }),

    envelopes: ({ includeArchived = false } = {}) => call(async () => {
      const [envelopes, categories] = await Promise.all([
        pb.collection("envelopes").getFullList({ batch: 500, sort: "position,created" }),
        pb.collection("categories").getFullList()
      ]);
      const codeById = Object.fromEntries(categories.map(item => [item.id, item.code]));
      const list = envelopes.filter(item => includeArchived || !item.archived).map(item => envelopeOut(item, codeById));
      return {
        total: round2(list.filter(item => !item.archived).reduce((total, item) => total + item.balance, 0)),
        envelopes: list
      };
    }),

    operations: ({ envelope, type, from, to, search, limit = 30 } = {}) => call(async () => {
      const filters = [];
      const params = {};
      if (envelope) {
        const found = await findEnvelope(envelope);
        filters.push("(envelope = {:envelope} || to_envelope = {:envelope})");
        params.envelope = found.id;
      }
      if (type) { filters.push("type = {:type}"); params.type = type; }
      if (from) { filters.push("date >= {:from}"); params.from = `${from} 00:00:00.000Z`; }
      if (to) { filters.push("date <= {:to}"); params.to = `${to} 00:00:00.000Z`; }
      if (search) { filters.push("name ~ {:search}"); params.search = search; }
      const page = await pb.collection("operations").getList(1, limit, {
        sort: "-date,-created",
        filter: filters.length ? pb.filter(filters.join(" && "), params) : "",
        expand: "created_by"
      });
      return { total: page.totalItems, shown: page.items.length, operations: page.items.map(operationOut) };
    }),

    goals: ({ includeClosed = false } = {}) => call(async () => {
      const goals = await pb.collection("goals").getFullList({ batch: 500, sort: "position,created" });
      return {
        goals: goals.filter(goal => includeClosed || !goal.closed).map(goal => ({
          name: goal.name,
          target: goal.target || 0,
          saved: goal.saved || 0,
          left: Math.max(0, (goal.target || 0) - (goal.saved || 0)),
          plannedPerMonth: goal.planned || 0,
          payday: Number(goal.payday) || null,
          ...(Array.isArray(goal.schedule) ? { schedule: goal.schedule } : {}),
          dueDate: day(goal.due_date) || null,
          ...(goal.closed ? { closed: true, closedAt: day(goal.closed_at || goal.updated) } : {})
        }))
      };
    }),

    expenses: ({ month }) => call(async () => {
      const [expenses, payments, categories] = await Promise.all([
        pb.collection("expenses").getFullList({ batch: 500, sort: "position,created" }),
        pb.collection("expense_payments").getFullList({ batch: 500, filter: pb.filter("month = {:month}", { month }) }),
        pb.collection("categories").getFullList()
      ]);
      const codeById = Object.fromEntries(categories.map(item => [item.id, item.code]));
      const paid = new Set(payments.map(item => item.expense));
      return {
        month,
        expenses: expenses.map(item => ({
          name: item.name,
          amount: item.amount || 0,
          payday: Number(item.payday) === 20 ? 20 : 5,
          category: label(codeById[item.category]),
          paid: paid.has(item.id)
        }))
      };
    }),

    record: ({ type, envelope, toEnvelope, amount, name, date, days }) => call(async () => {
      const from = await findEnvelope(envelope, type === "transfer" ? "откуда переводить" : "");
      const target = type === "transfer" ? await findEnvelope(toEnvelope, "куда переводить") : null;
      const result = await pb.send("/api/family/operations", {
        method: "POST",
        body: {
          type,
          envelope: from.id,
          ...(target ? { to_envelope: target.id } : {}),
          amount,
          name: name || "",
          days: type === "purchase" ? days || 0 : 0,
          date: date || today()
        }
      });
      return {
        recorded: operationOut({ ...result.operation, expand: { created_by: me() } }),
        balances: [result.envelope, result.toEnvelope].filter(Boolean).map(item => ({ envelope: item.name, balance: item.balance }))
      };
    }),

    // The agent undoes only what it recorded itself: other people's history stays theirs.
    undo: ({ id }) => call(async () => {
      const operation = await pb.collection("operations").getOne(id, { expand: "created_by" }).catch(error => {
        throw error?.status === 404 ? new BudgetError("Операция не найдена: возможно, её уже отменили") : error;
      });
      if (operation.created_by !== me()?.id) {
        throw new BudgetError("Агент может отменять только свои операции. Эту операцию отмените в приложении");
      }
      const result = await pb.send(`/api/family/operations/${encodeURIComponent(id)}`, { method: "DELETE" });
      return {
        undone: operationOut(operation),
        balances: [result.envelope, result.toEnvelope].filter(Boolean).map(item => ({ envelope: item.name, balance: item.balance }))
      };
    })
  };
}
