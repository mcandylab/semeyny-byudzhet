import assert from "node:assert/strict";
import test from "node:test";
import { envelopeMonthFlow, visibleEnvelopeBalances } from "../app/utils/envelope-visibility.js";
import { envelopeOptions, groupEnvelopeRows } from "../app/utils/envelope-groups.js";

const item = (id, amount) => ({ id, amount, name: id, purposes: [] });
const ledger = [item("cash", 500), item("trips", 200), item("food", 125.55), item("other", 974.65)];
const excluded = [{ id: "cash", name: "cash", amount: 500 }];

test("leaving a balance only on the account affects the list and pickers but never the ledger", () => {
  const before = structuredClone(ledger);
  const { visible, accountOnly, total } = visibleEnvelopeBalances(ledger, excluded);
  assert.equal(total, 1300.20);
  assert.deepEqual(accountOnly, [ledger[0]]);
  assert.deepEqual(visible, ledger.slice(1));
  const options = envelopeOptions(groupEnvelopeRows(visible, []));
  assert.deepEqual(options.map(row => row.id), ["trips", "food", "other"]);
  assert.deepEqual(ledger, before);
  assert.equal(visibleEnvelopeBalances(ledger, []).total, 1800.20);
});

test("new funds, new assignments and changed envelope names cannot be silently hidden", () => {
  for (const change of [{ amount: 500.01 }, { purposes: [{ id: "new" }] }, { name: "new" }, { id: "new" }]) {
    const view = visibleEnvelopeBalances([{ ...ledger[0], ...change }], excluded);
    assert.equal(view.accountOnly.length, 0);
    assert.equal(view.visible.length, 1);
  }
});

test("monthly flow counts the transfer out of visible envelopes once, and keeps operations intact", () => {
  const history = [
    { type: "deposit", envelopeId: "trips", amount: 500 },
    { type: "transfer", envelopeId: "trips", toEnvelopeId: "cash", amount: 500 },
    { type: "transfer", envelopeId: "other", toEnvelopeId: "trips", amount: 50 },
    { type: "deposit", envelopeId: "food", amount: 1000 },
    { type: "purchase", envelopeId: "food", amount: 20.25 },
    { type: "account_transfer", amount: 75 }
  ].map(op => ({ ...op, date: "2026-12-01" }));
  assert.equal(envelopeMonthFlow(history, "2026-12", excluded), 979.75);
  assert.equal(envelopeMonthFlow(history, "2026-12", []), 1479.75);
  assert.equal(envelopeMonthFlow(history, "2027-01", excluded), 0);
  assert.equal(history.length, 6);
});
