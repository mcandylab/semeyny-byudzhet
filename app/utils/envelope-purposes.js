import { roundMoney } from "./budget.js";

// The deposit identifies the reserve, even when several deposits have the same name.
export function activeEnvelopePurposes(operations) {
  const spent = new Map();
  for (const operation of operations) {
    if (!operation.purpose_deposit) continue;
    const id = operation.purpose_deposit;
    spent.set(id, roundMoney((spent.get(id) || 0) + operation.amount));
  }

  const byEnvelope = {};
  for (const operation of operations) {
    if (operation.type !== "deposit" || !operation.purpose_name) continue;
    const amount = roundMoney(operation.amount - (spent.get(operation.id) || 0));
    if (amount <= 0) continue;
    (byEnvelope[operation.envelope] ||= []).push({
      id: operation.id, name: operation.purpose_name, amount, accountId: operation.account
    });
  }
  return byEnvelope;
}

export function unassignedEnvelopeMoney(balance, purposes) {
  return roundMoney(balance - purposes.reduce((sum, purpose) => sum + purpose.amount, 0));
}
