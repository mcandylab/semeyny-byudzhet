import assert from "node:assert/strict";
import test from "node:test";
import { createDemoApi } from "../app/utils/family-demo.js";
import { groupEnvelopeRows, envelopeOptions } from "../app/utils/envelope-groups.js";

const group = { id: "group-pets", name: "Питомцы", category: "pets", members: ["a", "b", "c", "d", "e", "f"] };
const initial = [
  { id: "home", name: "Дом", amount: 50 },
  { id: "a", name: "Корм", amount: 10.05 },
  { id: "b", name: "Прогулка", amount: 30.11 },
  { id: "c", name: "Уход", amount: 20.08 },
  { id: "d", name: "Зубы", amount: 0 },
  { id: "e", name: "Игрушки", amount: 0 },
  { id: "f", name: "Стрижка", amount: 0 }
];

test("six envelopes become one row, including zero balances, without changing records", () => {
  const copy = structuredClone(initial);
  const rows = groupEnvelopeRows(initial, [group]);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].amount, 60.24);
  assert.equal(rows[1].icon, "paw");
  assert.equal(rows[1].anchorId, "a");
  assert.deepEqual(rows[1].articles.map(item => item.id), group.members);
  assert.deepEqual(initial, copy);
  assert.deepEqual(groupEnvelopeRows(initial, []), initial);
});

test("picker submits original IDs, including for transfers to another article", () => {
  const options = envelopeOptions(groupEnvelopeRows(initial, [group]));
  assert.deepEqual(options.map(option => option.id), initial.map(item => item.id));
  assert.equal(options[1].name, "Питомцы · Корм");
  assert.equal(options[4].amount, 0);
  assert.equal(options[0].name, "Дом");
});

test("edits, purchases and transfers update the group once and preserve the correct reorder anchor", () => {
  const after = structuredClone(initial);
  const total = () => groupEnvelopeRows(after, [group])[1];
  after[1].amount = 0;
  after[4].amount = 10.05;
  assert.equal(total().amount, 60.24);
  assert.equal(total().anchorId, "b");
  after[2].amount -= 5;
  after[2].name = "Новая статья";
  assert.equal(total().amount, 55.24);
  assert.equal(total().articles[1].name, "Новая статья");
  after[5].amount += 12;
  assert.equal(total().amount, 67.24);
});

test("missing articles and duplicate references do not inflate a partial account balance", () => {
  const rows = groupEnvelopeRows(initial.slice(2, 4), [group, group]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, 50.19);
  assert.equal(rows[0].articles.length, 2);
  assert.deepEqual(groupEnvelopeRows([initial[0]], [group]), [initial[0]]);
});

test("an envelope joins one group, and a group changed by somebody else is not overwritten", async () => {
  const api = createDemoApi();
  const [a, b, c] = api.snapshot().envelopes.map(item => item.id);
  const saved = await api.saveEnvelopeGroup(undefined, { name: "Планы", category: "", members: [a, b] });
  await assert.rejects(api.saveEnvelopeGroup(undefined, { name: "Ещё", category: "", members: [b, c] }), /уже входит/);
  await assert.rejects(api.saveEnvelopeGroup(saved.id, { ...saved, updated: "earlier" }), /изменился/);
  const edited = await api.saveEnvelopeGroup(saved.id, { ...saved, members: [a, b, c] });
  assert.equal(edited.id, saved.id);
  assert.deepEqual(api.snapshot().envelope_groups.map(item => item.members), [[a, b, c]]);
  await api.remove("envelope_groups", saved.id);
  assert.equal(api.snapshot().envelope_groups.length, 0);
});
