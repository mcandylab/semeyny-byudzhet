// The input of calculate() (budget.js) made from PocketBase records. The app
// (composables/useFamilyBudget.js) and the MCP server for agents (mcp/) build it
// the same way, so an agent sees the same totals as the home screen.

import { byPosition, dayFromPb } from "./family.js";
import { normalizeGoalSchedule } from "./budget.js";

export function goalFromRecord(record) {
  return {
    id: record.id,
    name: record.name,
    target: record.target || 0,
    saved: record.saved || 0,
    updated: record.updated || "",
    planned: record.planned || 0,
    schedule: normalizeGoalSchedule(record.schedule),
    payday: Number(record.payday) || 0,
    dueDate: dayFromPb(record.due_date),
    closed: Boolean(record.closed),
    closedAt: record.closed ? dayFromPb(record.closed_at || record.updated) : ""
  };
}

// `db` holds the records of households, categories, expenses, envelopes, goals
// and workday_overrides, as PocketBase returns them.
export function planFromRecords(db) {
  const household = db.households[0];
  const codeById = Object.fromEntries(db.categories.map(item => [item.id, item.code]));
  const categoryOf = record => codeById[record.category] || "other";
  return {
    settings: { salary: household?.salary || 0, titheRate: household?.tithe_rate || 0 },
    workdays: Object.fromEntries(db.workday_overrides.map(item => [item.month, { first: item.first_days, second: item.second_days }])),
    expenses: [...db.expenses].sort(byPosition).map(record => ({
      id: record.id,
      name: record.name,
      amount: record.amount || 0,
      payday: Number(record.payday) === 20 ? 20 : 5,
      category: categoryOf(record)
    })),
    balances: [...db.envelopes].sort(byPosition).filter(record => !record.archived).map(record => ({
      id: record.id,
      name: record.name,
      amount: record.balance || 0,
      category: categoryOf(record)
    })),
    goals: [...db.goals].sort(byPosition).map(goalFromRecord)
  };
}
