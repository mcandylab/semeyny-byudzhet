// Budget math of the family budget, kept from the first version of the app:
// the mobile app and scripts/legacy-*.mjs both rely on the same totals.

export const CATEGORIES = {
  housing: "Жильё и связь",
  bank: "Банки и переводы",
  auto: "Автомобиль",
  personal: "Личное и подписки",
  food: "Продукты и дом",
  family: "Семья",
  pets: "Питомцы",
  obligations: "Обязательное",
  plans: "Планы и покупки",
  other: "Другое"
};

const MONTHS_GENITIVE = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const HOLIDAYS = new Set([
  "2025-12-31",
  "2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09",
  "2026-02-23", "2026-03-09", "2026-05-01", "2026-05-11", "2026-06-12", "2026-11-04", "2026-12-31",
  "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08",
  "2027-02-22", "2027-02-23", "2027-03-08", "2027-05-03", "2027-05-10", "2027-06-14", "2027-11-04", "2027-11-05", "2027-12-31"
]);
const EXTRA_WORKDAYS = new Set(["2027-02-20"]);

export function pad(number) {
  return String(number).padStart(2, "0");
}

// Money is kept to kopecks. Sums of fractions drift (0.1 + 0.2), so totals are rounded back.
export function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function dateKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function parseMonth(month) {
  const [year, number] = month.split("-").map(Number);
  return { year, month: number };
}

function currentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
}

export function normalizeState(value) {
  if (!value || typeof value !== "object") throw new Error("Некорректные данные");
  const normalized = {
    version: 1,
    month: /^\d{4}-(0[1-9]|1[0-2])$/.test(value.month) ? value.month : currentMonth(),
    settings: {
      salary: Math.max(0, Number(value.settings?.salary) || 0),
      titheRate: Math.max(0, Number(value.settings?.titheRate) || 0)
    },
    workdays: value.workdays && typeof value.workdays === "object" ? JSON.parse(JSON.stringify(value.workdays)) : {},
    expenses: Array.isArray(value.expenses) ? value.expenses.map((item, index) => ({
      id: String(item.id || `e${Date.now()}-${index}`),
      name: String(item.name || "Без названия"),
      amount: Math.max(0, Number(item.amount) || 0),
      payday: Number(item.payday) === 20 ? 20 : 5,
      category: Object.hasOwn(CATEGORIES, item.category) ? item.category : "other",
      paidMonths: Array.isArray(item.paidMonths) ? item.paidMonths.filter(month => /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) : []
    })) : [],
    balances: Array.isArray(value.balances) ? value.balances.map((item, index) => ({
      id: String(item.id || `b${Date.now()}-${index}`),
      name: String(item.name || "Без названия"),
      amount: Math.max(0, Number(item.amount) || 0),
      category: Object.hasOwn(CATEGORIES, item.category) ? item.category : "other"
    })) : [],
    goals: Array.isArray(value.goals) ? value.goals.map((item, index) => ({
      id: String(item.id || `g${Date.now()}-${index}`),
      name: String(item.name || "Новая цель"),
      target: Math.max(0, Number(item.target) || 0),
      saved: Math.max(0, Number(item.saved) || 0),
      planned: Math.max(0, Number(item.planned) || 0),
      schedule: normalizeGoalSchedule(item.schedule),
      dueDate: /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate) ? item.dueDate : "",
      payday: [5, 20].includes(Number(item.payday)) ? Number(item.payday) : 0,
      closed: item.closed === true,
      closedAt: /^\d{4}-\d{2}-\d{2}$/.test(item.closedAt) ? item.closedAt : ""
    })) : [],
    purchases: Array.isArray(value.purchases) ? value.purchases.map((item, index) => ({
      id: String(item.id || `p${Date.now()}-${index}`),
      type: item.type === "deposit" ? "deposit" : "purchase",
      name: String(item.name || "Покупка"),
      amount: Math.max(0, Number(item.amount) || 0),
      balanceId: String(item.balanceId || ""),
      balanceName: String(item.balanceName || "Конверт"),
      days: Math.max(0, Math.round(Number(item.days) || 0)),
      date: /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? item.date : dateKey(new Date())
    })) : [],
    creditNote: String(value.creditNote || ""),
    updatedAt: value.updatedAt || new Date().toISOString()
  };
  return normalized;
}

function isWorkingDay(date) {
  const key = dateKey(date);
  if (EXTRA_WORKDAYS.has(key)) return true;
  return date.getDay() !== 0 && date.getDay() !== 6 && !HOLIDAYS.has(key);
}

export function automaticWorkdays(month) {
  const { year, month: monthNumber } = parseMonth(month);
  const days = new Date(year, monthNumber, 0).getDate();
  let first = 0;
  let second = 0;
  for (let day = 1; day <= days; day += 1) {
    if (!isWorkingDay(new Date(year, monthNumber - 1, day))) continue;
    if (day <= 15) first += 1;
    else second += 1;
  }
  return { first, second, total: first + second, days };
}

function getWorkdays(state, month) {
  const automatic = automaticWorkdays(month);
  const override = state.workdays?.[month] || {};
  const first = Number.isFinite(Number(override.first)) && override.first !== "" && override.first != null ? Math.max(0, Number(override.first)) : automatic.first;
  const second = Number.isFinite(Number(override.second)) && override.second !== "" && override.second != null ? Math.max(0, Number(override.second)) : automatic.second;
  return { ...automatic, first, second, total: first + second };
}

function adjustedPayday(date) {
  const result = new Date(date);
  const weekday = result.getDay();
  if (weekday >= 1 && weekday <= 5 && !HOLIDAYS.has(dateKey(result))) return result;
  do {
    result.setDate(result.getDate() - 1);
  } while (!isWorkingDay(result));
  return result;
}

function paydayDatesForMonth(year, month) {
  const date5 = new Date(year, month, 5);
  const date20 = new Date(year, month - 1, 20);
  return { date5, date20, pay5: adjustedPayday(date5), pay20: adjustedPayday(date20) };
}

export function paydayNominalDate(key, payday) {
  const { year, month } = parseMonth(key);
  return dateKey(payday === 5 ? new Date(year, month, 5) : new Date(year, month - 1, 20));
}

function sumItems(items) {
  return roundMoney(items.reduce((total, item) => total + (Number(item.amount) || 0), 0));
}

function sumPlanned(goals) {
  return roundMoney(goals.reduce((total, goal) => total + goal.planned, 0));
}

export function isGoalDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function normalizeGoalSchedule(value) {
  if (!Array.isArray(value)) return null;
  return value.map((item, index) => ({ id: item?.id || `entry-${index + 1}`, date: item?.date, amount: roundMoney(item?.amount) }))
    .filter(item => isGoalDate(item.date) && Number.isSafeInteger(Math.round(item.amount * 100)) && item.amount > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function sumGoalSchedule(entries) {
  return roundMoney(entries.reduce((total, item) => total + item.amount, 0));
}

export function goalPlannedForMonth(goal, month) {
  if (!goal.schedule) return goal.planned;
  return sumGoalSchedule(goal.schedule.filter(item => item.date.startsWith(month + "-") && (!goal.closed || item.date <= goal.closedAt)));
}

function foodCalculation(payday, expenses, year, monthNumber) {
  const budget = sumItems(expenses.filter(item => ["продукты", "еда"].includes(item.name.trim().toLowerCase())));
  const start = payday === 5 ? new Date(year, monthNumber, 6) : new Date(year, monthNumber - 1, 21);
  const end = payday === 5 ? new Date(year, monthNumber, 20) : new Date(year, monthNumber, 5);
  const days = Math.round((end - start) / 86400000) + 1;
  const nextMonthName = MONTHS_GENITIVE[monthNumber % 12];
  return {
    foodBudget: budget,
    foodDays: days,
    foodDaily: days ? roundMoney(budget / days) : 0,
    foodPeriod: payday === 5 ? `6–20 ${nextMonthName}` : `21 ${MONTHS_GENITIVE[monthNumber - 1]}–5 ${nextMonthName}`
  };
}

// A closed goal still takes its planned amount from the payday it was closed after:
// that money already went to it. From the next payday of its own it counts no more.
function closedWithin(goal, from, to) {
  return goal.closed && Boolean(goal.closedAt) && goal.closedAt >= dateKey(from) && goal.closedAt < dateKey(to);
}

function goalsForPayday(goals, payday, from, until, nextSamePayday) {
  const start = dateKey(from);
  const end = dateKey(until);
  return goals.flatMap(goal => {
    if (!goal.schedule) {
      return goal.payday === payday && (!goal.closed || closedWithin(goal, from, nextSamePayday)) ? [goal] : [];
    }
    const planned = sumGoalSchedule(goal.schedule.filter(item =>
      item.date >= start && item.date < end && (!goal.closed || item.date <= goal.closedAt)
    ));
    return planned ? [{ ...goal, planned }] : [];
  });
}

export function calculate(state) {
  const { year, month: monthNumber } = parseMonth(state.month);
  const workdays = getWorkdays(state, state.month);
  const salary = Number(state.settings.salary) || 0;
  const titheRate = Number(state.settings.titheRate) || 0;
  // The second half gets what the first leaves, so the halves always add up to the salary.
  const firstSalary = workdays.total ? roundMoney(salary / workdays.total * workdays.first) : 0;
  const secondSalary = workdays.total ? roundMoney(salary - firstSalary) : 0;
  const expenses5 = state.expenses.filter(item => item.payday === 5);
  const expenses20 = state.expenses.filter(item => item.payday === 20);
  const expenseSum5 = sumItems(expenses5);
  const expenseSum20 = sumItems(expenses20);
  const tithe5 = roundMoney(secondSalary * titheRate / 100);
  const tithe20 = roundMoney(firstSalary * titheRate / 100);
  const { date5, date20, pay5, pay20 } = paydayDatesForMonth(year, monthNumber);
  const next5 = adjustedPayday(new Date(year, monthNumber + 1, 5));
  const next20 = adjustedPayday(new Date(year, monthNumber, 20));
  const activeGoals = state.goals.filter(goal => !goal.closed);
  const goals5 = goalsForPayday(state.goals, 5, pay5, next20, next5);
  const goals20 = goalsForPayday(state.goals, 20, pay20, pay5, next20);
  const goalTarget = roundMoney(activeGoals.reduce((total, goal) => total + goal.target, 0));
  const goalSaved = roundMoney(state.goals.reduce((total, goal) => total + goal.saved, 0));
  const goalAllocated = roundMoney(activeGoals.reduce((total, goal) => total + goalPlannedForMonth(goal, state.month), 0));
  const goalAllocated5 = sumPlanned(goals5);
  const goalAllocated20 = sumPlanned(goals20);
  const goalClosed = roundMoney(sumPlanned([...goals5, ...goals20].filter(goal => goal.closed && !goal.schedule))
    + state.goals.filter(goal => goal.closed && goal.schedule).reduce((total, goal) => total + goalPlannedForMonth(goal, state.month), 0));
  const goalWithoutPayday = sumPlanned(activeGoals.filter(goal => !goal.payday && !goal.schedule));
  const goalRemaining = roundMoney(activeGoals.reduce((total, goal) => total + Math.max(0, goal.target - goal.saved), 0));
  const free = roundMoney(firstSalary + secondSalary - expenseSum5 - expenseSum20 - tithe5 - tithe20);
  const food5 = foodCalculation(5, expenses5, year, monthNumber);
  const food20 = foodCalculation(20, expenses20, year, monthNumber);
  return {
    workdays,
    salary: roundMoney(firstSalary + secondSalary),
    balances: sumItems(state.balances),
    expenses: roundMoney(expenseSum5 + expenseSum20),
    tithe: roundMoney(tithe5 + tithe20),
    free,
    goalTarget,
    goalCount: activeGoals.length,
    goalSaved,
    goalAllocated,
    goalAllocated5,
    goalAllocated20,
    // Planned amounts of goals closed after this month's paydays: already set aside.
    goalClosed,
    goalWithoutPayday,
    goalRemaining,
    unassigned: roundMoney(free - goalAllocated - goalClosed),
    p5: {
      payday: 5,
      salary: secondSalary,
      days: workdays.second,
      expenses: expenseSum5,
      tithe: tithe5,
      free: roundMoney(secondSalary - expenseSum5 - tithe5),
      goalAllocated: goalAllocated5,
      goals: goals5,
      afterGoals: roundMoney(secondSalary - expenseSum5 - tithe5 - goalAllocated5),
      date: pay5,
      nominalDate: date5,
      period: `16–${workdays.days} ${MONTHS_GENITIVE[monthNumber - 1]}`,
      ...food5
    },
    p20: {
      payday: 20,
      salary: firstSalary,
      days: workdays.first,
      expenses: expenseSum20,
      tithe: tithe20,
      free: roundMoney(firstSalary - expenseSum20 - tithe20),
      goalAllocated: goalAllocated20,
      goals: goals20,
      afterGoals: roundMoney(firstSalary - expenseSum20 - tithe20 - goalAllocated20),
      date: pay20,
      nominalDate: date20,
      period: `1–15 ${MONTHS_GENITIVE[monthNumber - 1]}`,
      ...food20
    }
  };
}

// In the calendar view, the 5th pays the second half of the previous month.
// Keep that month on the payment so saved receipts and paid marks still match.
export function paydaysInMonth(state, totals) {
  const { year, month } = parseMonth(state.month);
  const previousMonth = dateKey(new Date(year, month - 2, 1)).slice(0, 7);
  const previous = calculate({ ...state, month: previousMonth });
  return [
    { ...previous.p5, month: previousMonth, monthlySalary: previous.salary, monthlyWorkdays: previous.workdays.total },
    { ...totals.p20, month: state.month, monthlySalary: totals.salary, monthlyWorkdays: totals.workdays.total }
  ];
}

// The payday whose money the family lives on at `today` ("YYYY-MM-DD"), with the date
// of the next one. A month's 20th pays its first half, its 5th comes next month and
// pays the second half, so the current payday may belong to the previous month.
export function paydayPeriodAt(today) {
  const { year, month } = parseMonth(today.slice(0, 7));
  const paydays = [-1, 0, 1].flatMap(offset => {
    const date = new Date(year, month - 1 + offset, 1);
    const key = dateKey(date).slice(0, 7);
    const { pay5, pay20 } = paydayDatesForMonth(date.getFullYear(), date.getMonth() + 1);
    return [{ payday: 20, date: pay20, month: key }, { payday: 5, date: pay5, month: key }];
  }).sort((a, b) => a.date - b.date);
  const index = paydays.findLastIndex(payday => dateKey(payday.date) <= today);
  return { ...paydays[index], next: paydays[index + 1].date };
}

export function currentPayday(state, today) {
  const { month, payday, next } = paydayPeriodAt(today);
  const totals = calculate({ ...state, month });
  return { ...(payday === 5 ? totals.p5 : totals.p20), month, next };
}

// Legacy family links and Supabase rows (scripts/legacy-export.mjs) carry base64url data.
export function base64UrlToBytes(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(base64);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
