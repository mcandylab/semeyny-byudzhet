import assert from "node:assert/strict";
import test from "node:test";
import { activeEnvelopePurposes } from "../app/utils/envelope-purposes.js";
import { createDemoApi } from "../app/utils/family-demo.js";
import { dateKey } from "../app/utils/budget.js";
import { freeBalanceEnvelope, reserveBreakdown, reserveSnapshot, spentByReserve } from "../app/utils/envelope-reserves.js";

const plan = { on_home: true, items: [1500, 800, 75].map((amount, i) => ({ id: "r" + i, name: "Статья " + i, amount })) };
const balance = (amount, other = 0) => ({ id: "a", name: "Накопления", amount, unassigned: amount - other });
const split = amount => reserveBreakdown(balance(amount), plan, new Map());

test("the overview points to the independent envelope even at zero, never a reserve or an archived copy", () => {
  const original = { ...balance(6000), name: "Отложено" };
  const empty = { id: "b", name: "Свободный остаток", amount: 0 };
  const archived = { ...empty, id: "c", amount: 100, archived: true };
  assert.equal(freeBalanceEnvelope([archived, original]), undefined);
  assert.equal(freeBalanceEnvelope([archived, original, empty]), empty);
  const remainder = split(original.amount).free;
  const source = balance(original.amount - remainder);
  const dest = { ...empty, amount: remainder, name: "  свободный   остаток " };
  const shown = freeBalanceEnvelope([source, dest]);
  assert.equal(shown.amount, 3625);
  assert.equal(source.amount, 2375);
  assert.equal(split(source.amount).free, 0);
  assert.equal(source.amount + shown.amount, original.amount);
});

test("the free amount is part of the balance and changes once on a deposit, transfer or purchase", () => {
  const view = split(6000);
  assert.equal(view.minimum, 2375);
  assert.equal(view.free, 3625);
  assert.equal(view.shortage, 0);
  assert.equal(view.items.reduce((sum, row) => sum + row.amount, view.free), 6000);
  assert.equal(split(6000.03).free, 3625.03);
  assert.equal(split(5999.99).free, 3624.99);
  assert.equal(split(2375).free, 0);
  assert.equal(split(2374.98).free, 0);
  assert.equal(split(2374.98).shortage, 0.02);
});

test("existing PocketBase reserves stay separate even when editing the free amount", () => {
  const view = reserveBreakdown(balance(5000, 1000), plan, new Map());
  assert.equal(view.free, 1625);
  assert.equal(view.minimum, 3375);
  assert.equal(reserveBreakdown(balance(view.minimum + 100.35, 1000), plan, new Map()).free, 100.35);
});

test("a targeted purchase and its undo change just that purpose, leaving free money intact", () => {
  const copy = structuredClone(plan);
  const purchase = { type: "purchase", reserve: "r0", amount: 200.01 };
  const view = reserveBreakdown(balance(5799.99), plan, spentByReserve([purchase, { type: "purchase", amount: 50 }]));
  assert.equal(view.free, 3625);
  assert.equal(view.items[0].amount, 1299.99);
  assert.equal(view.items[0].spent, 200.01);
  assert.deepEqual(plan, copy);
  const undone = reserveBreakdown(balance(6000), plan, spentByReserve([]));
  assert.equal(undone.items[0].amount, 1500);
  assert.equal(undone.free, 3625);
});

test("a purchase from a plan spends only its item, and an edit made over it is refused", async () => {
  const api = createDemoApi();
  const envelope = api.snapshot().envelopes.find(record => record.name === "Отпуск");
  const items = [{ id: "tickets", name: "Билеты", amount: 1000.5 }, { id: "hotel", name: "Отель", amount: 5000 }];
  const saved = await api.saveEnvelopeReserves(envelope.id, { items, on_home: true, expected: null });
  assert.equal(saved.balance, envelope.balance);
  const view = () => {
    const { envelopes, operations } = api.snapshot();
    const record = envelopes.find(item => item.id === envelope.id);
    return reserveBreakdown({ ...record, amount: record.balance, unassigned: record.balance }, record.reserve_plan, spentByReserve(operations));
  };
  const opened = reserveSnapshot(view());
  const buy = (amount, reserve) => api.recordOperation({ type: "purchase", envelope: envelope.id, amount, reserve, date: dateKey(new Date()) });

  await assert.rejects(buy(1000.51, "tickets"), /отложено меньше/);
  await assert.rejects(buy(view().free + 0.01), /без назначения/);
  const { operation } = await buy(400.25, "tickets");
  assert.deepEqual(view().items.map(item => item.amount), [600.25, 5000]);
  assert.equal(view().free, envelope.balance - 6000.5);

  await assert.rejects(api.saveEnvelopeReserves(envelope.id, { items, on_home: true, expected: opened }), /изменились/);
  // What is left is edited, what is spent stays spent.
  await api.saveEnvelopeReserves(envelope.id, { items: [{ ...items[0], amount: 100 }], on_home: false, expected: reserveSnapshot(view()) });
  assert.deepEqual(view().items.map(item => [item.amount, item.spent]), [[100, 400.25]]);
  await api.undoOperation(operation.id);
  assert.equal(view().items[0].amount, 500.25);
});

test("a transfer out of a shared plan affects only the chosen item, and undo restores it", async () => {
  const api = createDemoApi();
  const before = api.snapshot();
  const source = before.envelopes.find(row => row.name === "Отпуск");
  const target = before.envelopes.find(row => row.id !== source.id);
  const items = [{ id: "tickets", name: "Билеты", amount: 100 }, { id: "hotel", name: "Отель", amount: 500 }];
  const saved = await api.saveEnvelopeReserves(source.id, { items, on_home: false, expected: null });
  const view = () => {
    const { envelopes, operations } = api.snapshot();
    const { balance } = envelopes.find(row => row.id === source.id);
    return reserveBreakdown({ amount: balance, unassigned: balance }, saved.reserve_plan, spentByReserve(operations));
  };
  const original = view();
  const body = { type: "transfer", envelope: source.id, to_envelope: target.id, reserve: "tickets",
    amount: 70.01, date: dateKey(new Date()) };
  await assert.rejects(api.recordOperation({ ...body, purpose_deposit: "another" }));
  const { operation } = await api.recordOperation(body);
  assert.deepEqual(view().items.map(row => row.amount), [29.99, 500]);
  assert.equal(view().free, original.free);
  assert.deepEqual(api.snapshot().accounts, before.accounts);
  await assert.rejects(api.recordOperation({ ...body, amount: 30 }), /отложено меньше/);
  await api.undoOperation(operation.id);
  assert.deepEqual(view(), original);
});

test("a transfer from a named deposit leaves accounts unchanged and respects its remaining balance", async () => {
  const api = createDemoApi();
  const before = api.snapshot();
  const deposit = before.operations.find(op => op.type === "deposit" && op.purpose_name);
  const target = before.envelopes.find(row => row.id !== deposit.envelope);
  const body = { type: "transfer", envelope: deposit.envelope, to_envelope: target.id,
    purpose_deposit: deposit.id, amount: 35.07, date: "2026-12-01" };
  const remaining = () => activeEnvelopePurposes(api.snapshot().operations)[deposit.envelope][0].amount;
  const original = remaining();
  const { operation, toEnvelope } = await api.recordOperation(body);
  assert.equal(remaining(), original - body.amount);
  assert.equal(toEnvelope.balance, target.balance + body.amount);
  assert.deepEqual(api.snapshot().accounts, before.accounts);
  await assert.rejects(api.recordOperation({ ...body, amount: original }));
  await api.undoOperation(operation.id);
  assert.equal(remaining(), original);
  assert.deepEqual(api.snapshot().accounts, before.accounts);
});
