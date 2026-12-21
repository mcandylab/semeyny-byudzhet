import { roundMoney } from "./budget.js";

// Only change the view. The full ledger still backs account balances and exports.
export function visibleEnvelopeBalances(active, preferences) {
  const excluded = new Map(preferences.map(row => [row.id, row]));
  const visible = [];
  const accountOnly = [];
  // If another device changes the allocation, show it again for review.
  for (const envelope of active) {
    const saved = excluded.get(envelope.id);
    if (saved && saved.name === envelope.name && saved.amount === envelope.amount && !envelope.purposes.length) {
      accountOnly.push(envelope);
    } else {
      visible.push(envelope);
    }
  }
  const total = roundMoney(visible.reduce((sum, item) => sum + item.amount, 0));
  return { visible, accountOnly, total };
}

// A transfer only changes the displayed total when it crosses the boundary
// between visible envelopes and money counted just on the accounts.
export function envelopeMonthFlow(operations, month, excluded) {
  const outside = new Set(excluded.map(item => item.id));
  let flow = 0;
  for (const op of operations) {
    if (!op.date.startsWith(month)) continue;
    const fromVisible = !outside.has(op.envelopeId);
    if (op.type === "deposit" && fromVisible) flow += op.amount;
    if (op.type === "purchase" && fromVisible) flow -= op.amount;
    if (op.type === "transfer") {
      if (fromVisible) flow -= op.amount;
      if (!outside.has(op.toEnvelopeId)) flow += op.amount;
    }
  }
  return roundMoney(flow);
}
