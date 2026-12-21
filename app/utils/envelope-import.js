// Groups, reserves and hidden envelopes used to live in the browser where they were
// made. This reads what is left there, for the family to take it over once.

const KEYS = { groups: "envelope-groups", reserves: "envelope-reserves", accountOnly: "account-only" };
const DONE = "envelope-settings-shared";

const keyOf = (section, householdId) => `semeyny-byudzhet:${section}:${householdId}`;

const isAmount = value => Number.isFinite(value) && value >= 0;
const isText = value => typeof value === "string" && Boolean(value.trim());
const VALID = {
  groups: item => isText(item?.name) && Array.isArray(item.members),
  reserves: item => item?.id && Array.isArray(item.items) && item.items.every(row =>
    row?.id && isText(row.name) && isAmount(row.amount) && Array.isArray(row.purchases)),
  accountOnly: item => item?.id && isText(item.name) && isAmount(item.amount) && item.amount > 0
};

function readList(storage, section, householdId) {
  try {
    const saved = JSON.parse(storage.getItem(keyOf(KEYS[section], householdId)) || "[]");
    return Array.isArray(saved) ? saved.filter(VALID[section]) : [];
  } catch {
    return [];
  }
}

export function readLocalSettings(storage, householdId) {
  if (storage.getItem(keyOf(DONE, householdId))) return null;
  const local = Object.fromEntries(Object.keys(KEYS).map(section => [section, readList(storage, section, householdId)]));
  return Object.values(local).some(list => list.length) ? local : null;
}

// Offered once: the old entries stay in the browser untouched, only the offer goes away.
export function closeLocalSettings(storage, householdId) {
  storage.setItem(keyOf(DONE, householdId), "1");
}

// What the family does not have yet, in the shape the server takes. Entries about
// envelopes that are gone or already arranged by somebody are left out.
export function pendingLocalSettings(local, { envelopes, groups }) {
  const byId = new Map(envelopes.filter(item => !item.archived).map(item => [item.id, item]));
  const grouped = new Set(groups.flatMap(group => group.members));
  const pending = {
    groups: local.groups.flatMap(({ name, category, members }) => {
      const known = members.filter(id => byId.has(id));
      return known.length && !known.some(id => grouped.has(id)) ? [{ name, category, members: known }] : [];
    }),
    reserves: local.reserves
      .filter(({ id, items, onHome }) => byId.has(id) && !byId.get(id).reserve_plan && (items.length || onHome))
      .map(({ id, items, onHome }) => ({ id, on_home: Boolean(onHome), items })),
    account_only: local.accountOnly
      .filter(({ id, name, amount }) => {
        const envelope = byId.get(id);
        return envelope && !envelope.account_only && !envelope.reserve_plan && !grouped.has(id)
          && envelope.name === name && envelope.balance === amount;
      })
      .map(({ id, name, amount }) => ({ id, name, amount }))
  };
  return Object.values(pending).some(list => list.length) ? pending : null;
}
