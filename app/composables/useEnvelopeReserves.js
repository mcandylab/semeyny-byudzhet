import { freeBalanceEnvelope, reserveBreakdown, validReservePlan } from "~/utils/envelope-reserves";
import { roundMoney } from "~/utils/budget";

export function useEnvelopeReserves(household, envelopes, db, demo, notify) {
  const { entries, save } = useEnvelopePreferences(household, "envelope-reserves", validReservePlan, demo, notify);
  const reserves = computed(() => {
    if (!entries.value.length) return {};
    const operations = new Map(db.operations.map(op => [op.id, op]));
    const result = {};
    for (const envelope of envelopes.value) {
      const plan = entries.value.find(item => item.id === envelope.id);
      if (plan) result[envelope.id] = reserveBreakdown(envelope, plan, operations);
    }
    return result;
  });
  const freeEnvelope = computed(() => freeBalanceEnvelope(envelopes.value));
  const homeReserves = computed(() => Object.values(reserves.value).filter(plan =>
    plan.onHome && plan.free > 0 && plan.id !== freeEnvelope.value?.id));

  function saveReserves(id, rows, onHome) {
    const envelope = envelopes.value.find(item => item.id === id);
    const current = reserves.value[id];
    if (!envelope || rows.some(row => row.amount < 0) ||
        roundMoney(rows.reduce((sum, row) => sum + row.amount, 0)) > envelope.unassigned) return false;
    const items = rows.map(row => {
      const prev = current?.items.find(item => item.id === row.id);
      return {
        id: row.id, name: row.name.trim(), amount: roundMoney(row.amount + (prev?.spent || 0)),
        purchases: prev?.purchases || []
      };
    });
    const next = entries.value.filter(plan => plan.id !== id);
    if (items.length || onHome) {
      const plan = { id, items, onHome };
      if (!validReservePlan(plan)) return false;
      next.push(plan);
    }
    return save(next);
  }

  // Keep the existing purchases key for both purchases and outgoing transfers.
  function linkReserveOperation(envelopeId, reserveId, operationId) {
    const plan = entries.value.find(row => row.id === envelopeId);
    if (!operationId || !plan?.items.some(row => row.id === reserveId)) return false;
    return save(entries.value.map(row => row !== plan ? row : {
      ...plan, items: plan.items.map(item => item.id !== reserveId ? item : {
        ...item, purchases: [...item.purchases, operationId]
      })
    }));
  }
  return { reserves, freeEnvelope, homeReserves, saveReserves, linkReserveOperation };
}
