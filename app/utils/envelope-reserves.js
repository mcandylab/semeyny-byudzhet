import { roundMoney } from "./budget.js";

// The overview links to the same envelope as the list, even at zero.
// Its balance is independent of the currently selected payday.
export function freeBalanceEnvelope(envelopes) {
  return envelopes.find(item => !item.archived &&
    item.name.trim().replace(/\s+/g, " ").toLowerCase() === "свободный остаток");
}

// Purchases and outgoing transfers identify their plan item in `reserve`.
// Removing an operation automatically restores that item's balance.
export function spentByReserve(operations) {
  const spent = new Map();
  for (const { type, reserve, amount } of operations) {
    if ((type === "purchase" || type === "transfer") && reserve) spent.set(reserve, roundMoney((spent.get(reserve) || 0) + amount));
  }
  return spent;
}

// These amounts partition existing money. Never add them to the account or
// envelope totals. The plan keeps full sums, the view shows what is left of them.
export function reserveBreakdown(envelope, plan, spentByItem) {
  const items = plan.items.map(({ id, name, amount }) => {
    const spent = spentByItem.get(id) || 0;
    return { id, name, spent, amount: Math.max(0, roundMoney(amount - spent)) };
  });
  const reserved = roundMoney(items.reduce((sum, item) => sum + item.amount, 0));
  // unassigned already excludes the deposits earmarked in PocketBase.
  const balance = roundMoney(envelope.unassigned - reserved);
  return {
    id: envelope.id, name: envelope.name, onHome: Boolean(plan.on_home), items,
    minimum: roundMoney(envelope.amount - balance),
    free: Math.max(0, balance), shortage: Math.max(0, -balance)
  };
}

// The plan as a person saw it. The server compares it with the current one, so an
// edit never overwrites what somebody else changed or spent meanwhile.
export function reserveSnapshot(breakdown) {
  return breakdown
    ? { on_home: breakdown.onHome, items: breakdown.items.map(({ id, name, amount }) => ({ id, name, amount })) }
    : null;
}
