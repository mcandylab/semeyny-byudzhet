import { isGoalDate, paydayPeriodAt } from "./budget.js";

// Work in kopecks so several fractional amounts don't introduce rounding drift.
const kopecks = amount => Math.round((Number(amount) || 0) * 100);

export function paydayGoalProgress(actualId, goalId, planned, contributions, dated = false) {
  const matching = contributions.filter(item => item.payday_actual === actualId && item.goal === goalId && (!dated || !item.schedule_entry));
  const paid = matching.reduce((total, item) => total + kopecks(item.amount), 0);
  return {
    paid: paid / 100,
    remaining: Math.max(0, kopecks(planned) - paid) / 100,
    marked: matching.find(item => item.from_plan)
  };
}

export function goalScheduleProgress(schedule, goal, receipts, contributions, incomeContributions = []) {
  const periods = new Map(receipts.map(item => [`${item.month}:${item.payday}`, item.id]));
  const byEntry = new Map();
  const unassigned = new Map();
  for (const item of [...contributions, ...incomeContributions]) {
    if (item.goal !== goal.id) continue;
    if (item.schedule_entry) {
      byEntry.set(item.schedule_entry, (byEntry.get(item.schedule_entry) || 0) + kopecks(item.amount));
    } else if (item.payday_actual) {
      unassigned.set(item.payday_actual, (unassigned.get(item.payday_actual) || 0) + kopecks(item.amount));
    }
  }

  const progress = schedule.map(() => ({ paid: 0, direct: 0, done: false }));
  const ordered = schedule.map((item, index) => ({ ...item, index })).sort((a, b) => a.date.localeCompare(b.date));
  for (const { id, date, amount, index } of ordered) {
    const planned = kopecks(amount);
    if (!Number.isSafeInteger(planned) || planned <= 0 || !isGoalDate(date) || (goal.closed && date > goal.closedAt)) continue;
    const period = paydayPeriodAt(date);
    const receiptId = periods.get(`${period.month}:${period.payday}`);
    const available = unassigned.get(receiptId) || 0;
    const direct = Math.min(planned, byEntry.get(id) || 0);
    const assigned = Math.min(planned - direct, available);
    if (assigned) unassigned.set(receiptId, available - assigned);
    const paid = direct + assigned;
    progress[index] = { paid: paid / 100, direct: direct / 100, planned: planned / 100, done: paid === planned, period };
  }
  return progress;
}

export function paydayGoalPlan(month, payday, actualId, goal, planned, receipts, contributions, incomeContributions) {
  if (!goal.schedule) return { ...paydayGoalProgress(actualId, goal.id, planned, contributions), planAmount: planned };
  const entries = goalScheduleProgress(goal.schedule, goal, receipts, contributions, incomeContributions)
    .filter(item => item.period?.month === month && item.period.payday === payday);
  const direct = entries.reduce((total, item) => total + kopecks(item.direct), 0);
  const paid = entries.reduce((total, item) => total + kopecks(item.paid), 0);
  const total = entries.reduce((sum, item) => sum + kopecks(item.planned), 0);
  const { marked } = paydayGoalProgress(actualId, goal.id, planned, contributions, true);
  return { paid: paid / 100, remaining: Math.max(0, total - paid) / 100,
    planAmount: Math.max(0, total - direct) / 100, marked };
}

export function actualPaydayBalance(actual, expenses, paidKeys, operations, accountOperations, contributions) {
  const paid = expenses
    .filter(expense => String(expense.payday) === actual.payday && paidKeys.has(`${expense.id}:${actual.month}`))
    .reduce((sum, expense) => sum + kopecks(expense.amount), 0);
  const deposits = operations
    .filter(operation => operation.type === "deposit" && operation.payday_actual === actual.id)
    .reduce((sum, operation) => sum + kopecks(operation.amount), 0);
  const accounts = accountOperations
    .filter(operation => operation.type === "deposit" && operation.payday_actual === actual.id)
    .reduce((sum, operation) => sum + kopecks(operation.amount), 0);
  const goals = contributions
    .filter(contribution => contribution.payday_actual === actual.id)
    .reduce((sum, contribution) => sum + kopecks(contribution.amount), kopecks(actual.goals_allocated));
  const received = kopecks(actual.received);
  return {
    received: received / 100,
    paid: paid / 100,
    deposits: deposits / 100,
    accounts: accounts / 100,
    goals: goals / 100,
    remaining: (received - paid - deposits - accounts - goals) / 100
  };
}
