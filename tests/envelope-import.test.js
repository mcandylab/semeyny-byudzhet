import assert from "node:assert/strict";
import test from "node:test";
import { closeLocalSettings, pendingLocalSettings, readLocalSettings } from "../app/utils/envelope-import.js";

const HOUSEHOLD = "family000000001";
function storageWith(sections) {
  const entries = new Map(Object.entries(sections).map(([section, value]) =>
    [`semeyny-byudzhet:${section}:${HOUSEHOLD}`, typeof value === "string" ? value : JSON.stringify(value)]));
  return { getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value), size: () => entries.size };
}

const envelope = (id, extra) => ({ id, name: id, balance: 500, archived: false, reserve_plan: null, account_only: null, ...extra });
const saved = {
  "envelope-groups": [{ id: "group-1", name: "Питомцы", category: "pets", members: ["food", "gone", "vet"] }],
  "envelope-reserves": [{ id: "trips", onHome: true, items: [{ id: "r1", name: "Билеты", amount: 300, purchases: ["op1"] }] }],
  "account-only": [{ id: "cash", name: "cash", amount: 500 }]
};
const envelopes = ["food", "vet", "trips", "cash"].map(id => envelope(id));

test("settings of this browser are offered once, in the shape the server takes", () => {
  const storage = storageWith(saved);
  const local = readLocalSettings(storage, HOUSEHOLD);
  assert.deepEqual(pendingLocalSettings(local, { envelopes, groups: [] }), {
    groups: [{ name: "Питомцы", category: "pets", members: ["food", "vet"] }],
    reserves: [{ id: "trips", on_home: true, items: saved["envelope-reserves"][0].items }],
    account_only: [{ id: "cash", name: "cash", amount: 500 }]
  });
  const kept = storage.size();
  closeLocalSettings(storage, HOUSEHOLD);
  assert.equal(readLocalSettings(storage, HOUSEHOLD), null);
  assert.equal(storage.size(), kept + 1);
  assert.equal(readLocalSettings(storageWith(saved), "another"), null);
});

test("what the family has already arranged is never offered again", () => {
  const local = readLocalSettings(storageWith(saved), HOUSEHOLD);
  const arranged = envelopes.map(item => item.id === "trips" ? { ...item, reserve_plan: { on_home: false, items: [] } } : item);
  const pending = pendingLocalSettings(local, { envelopes: arranged, groups: [{ members: ["vet"] }] });
  assert.deepEqual([pending.groups, pending.reserves], [[], []]);
  const spent = arranged.map(item => item.id === "cash" ? { ...item, balance: 499.99 } : item);
  assert.equal(pendingLocalSettings(local, { envelopes: spent, groups: [{ members: ["vet"] }] }), null);
});

test("damaged entries are skipped instead of being treated as money", () => {
  assert.equal(readLocalSettings(storageWith({ "envelope-groups": "{oops" }), HOUSEHOLD), null);
  const row = { id: "r1", name: "Билеты", amount: 300, purchases: [] };
  const plans = [{ ...row, amount: -1 }, { ...row, amount: "300" }, { ...row, purchases: null }, { ...row, name: " " }]
    .map(item => ({ id: "trips", items: [item] }));
  assert.equal(readLocalSettings(storageWith({ "envelope-reserves": plans, "account-only": [{ id: "cash", name: "cash", amount: 0 }] }), HOUSEHOLD), null);
});
