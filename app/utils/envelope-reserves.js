import { roundMoney } from "./budget.js";

// The overview links to the same envelope as the list, even at zero.
// Its balance is independent of the currently selected payday.
export function freeBalanceEnvelope(envelopes) {
  return envelopes.find(item => !item.archived &&
    item.name.trim().replace(/\s+/g, " ").toLowerCase() === "свободный остаток");
}

export function validReservePlan(plan) {
  return Boolean(plan?.id && Array.isArray(plan.items) && plan.items.every(item =>
    item?.id && typeof item.name === "string" && item.name.trim() &&
    Number.isFinite(item.amount) && item.amount >= 0 && Array.isArray(item.purchases)));
}

// These amounts partition existing money. Never add them to the account or
// envelope totals. Operations that were undone disappear from the ledger.
export function reserveBreakdown(envelope, plan, operations) {
  const items = plan.items.map(item => {
    const spent = item.purchases.reduce((sum, id) => {
      const op = operations.get(id);
      return (op?.type === "purchase" || op?.type === "transfer") && op.envelope === envelope.id ? sum + op.amount : sum;
    }, 0);
    return { ...item, spent: roundMoney(spent), amount: Math.max(0, roundMoney(item.amount - spent)) };
  });
  const reserved = roundMoney(items.reduce((sum, item) => sum + item.amount, 0));
  // unassigned already excludes the deposits earmarked in PocketBase.
  const balance = roundMoney(envelope.unassigned - reserved);
  return {
    id: envelope.id, name: envelope.name, onHome: plan.onHome, items,
    minimum: roundMoney(envelope.amount - balance),
    free: Math.max(0, balance), shortage: Math.max(0, -balance)
  };
}
