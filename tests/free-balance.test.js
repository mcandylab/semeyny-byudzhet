import assert from "node:assert/strict";
import test from "node:test";
import { createDemoApi } from "../app/utils/family-demo.js";
import { freeBalanceEnvelope } from "../app/utils/envelope-reserves.js";
import { dateKey, roundMoney } from "../app/utils/budget.js";

const total = records => roundMoney(records.reduce((sum, record) => sum + record.balance, 0));

test("creating an empty envelope and moving money into it keeps the accounts and total unchanged", async () => {
  const api = createDemoApi();
  const before = api.snapshot();
  const source = before.envelopes.find(record => record.balance >= 3625);
  const destination = await api.create("envelopes", { name: "Свободный остаток", archived: false });
  assert.equal(destination.balance, 0);
  const { operation, envelope, toEnvelope } = await api.recordOperation({
    type: "transfer", envelope: source.id, to_envelope: destination.id, amount: 3625, date: dateKey(new Date())
  });
  assert.equal(envelope.balance, roundMoney(source.balance - 3625));
  assert.equal(toEnvelope.balance, 3625);
  const after = api.snapshot();
  assert.equal(freeBalanceEnvelope(after.envelopes).balance, 3625);
  assert.deepEqual(after.accounts, before.accounts);
  assert.equal(total(after.envelopes), total(before.envelopes));
  assert.equal(total(after.envelopes), total(after.accounts));
  assert.equal(after.operations.length, before.operations.length + 1);
  await api.undoOperation(operation.id);
  const restored = api.snapshot();
  assert.equal(freeBalanceEnvelope(restored.envelopes).balance, 0);
  assert.equal(total(restored.envelopes), total(before.envelopes));
  assert.deepEqual(restored.accounts, before.accounts);
});
