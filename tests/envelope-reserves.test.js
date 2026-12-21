import assert from "node:assert/strict";
import test from "node:test";
import { freeBalanceEnvelope, reserveBreakdown, validReservePlan } from "../app/utils/envelope-reserves.js";
import { createDemoApi } from "../app/utils/family-demo.js";
import { activeEnvelopePurposes } from "../app/utils/envelope-purposes.js";

const plan = { id: "a", onHome: true, items: [1500, 800, 75].map((amount, i) => ({
  id: "r" + i, name: "Статья " + i, amount, purchases: []
})) };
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
  assert.ok(validReservePlan(plan));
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
  const saved = structuredClone(plan);
  saved.items[0].purchases = ["purchase"];
  const ops = new Map([["purchase", { type: "purchase", envelope: "a", amount: 200.01 }]]);
  const view = reserveBreakdown(balance(5799.99), saved, ops);
  assert.equal(view.free, 3625);
  assert.equal(view.items[0].amount, 1299.99);
  assert.equal(saved.items[0].amount, 1500);
  ops.clear();
  const undone = reserveBreakdown(balance(6000), saved, ops);
  assert.equal(undone.items[0].amount, 1500);
  assert.equal(undone.free, 3625);
});

test("invalid preferences cannot be treated as money", () => {
  assert.equal(validReservePlan(null), false);
  assert.equal(validReservePlan({ id: "a", items: [{ ...plan.items[0], amount: -1 }] }), false);
  assert.equal(validReservePlan({ id: "a", items: [{ ...plan.items[0], purchases: null }] }), false);
});

test("only the linked outgoing transfer reduces a local reserve, and undo restores it", () => {
  const saved = structuredClone(plan);
  saved.items[1].purchases = ["move", "other"];
  const ops = new Map([
    ["move", { type: "transfer", envelope: "a", to_envelope: "b", amount: 70.01 }],
    ["other", { type: "transfer", envelope: "b", to_envelope: "a", amount: 100 }]
  ]);
  const view = reserveBreakdown(balance(5929.99), saved, ops);
  assert.equal(view.free, 3625);
  assert.equal(view.items[1].amount, 729.99);
  ops.delete("move");
  assert.equal(reserveBreakdown(balance(6000), saved, ops).items[1].amount, 800);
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
