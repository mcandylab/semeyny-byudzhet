const kopecks = value => Math.round(value * 100);
const sum = values => [...values].reduce((total, amount) => total + amount, 0);

function balanceRow(item, sourceEnvelope) {
  return { item, sourceEnvelope, balance: kopecks(item.amount), parts: new Map() };
}

function setPart(row, other, amount) {
  if (amount > 0) {
    row.parts.set(other, amount);
    other.parts.set(row, amount);
  } else {
    row.parts.delete(other);
    other.parts.delete(row);
  }
}

function accountPurpose(account) {
  const subtitle = account.subtitle?.trim() || "";
  return /^на\s+\S/i.test(subtitle) ? subtitle : "";
}

// Match a label to a single purpose. Allow the accusative in «На еду» → «Еда».
function findPurpose(rows, label) {
  const name = label.trim().toLowerCase().replace(/^на\s+/, "");
  const matching = value => rows.filter(row => row.item.name?.trim().toLowerCase() === value);
  const exact = matching(name);
  if (exact.length) return exact.length === 1 ? exact[0] : null;
  const nominative = name.replace(/у$/, "а").replace(/ю$/, "я");
  const candidates = matching(nominative);
  return candidates.length === 1 ? candidates[0] : null;
}

// The history of a transfer does not identify which part moved. Only carry an
// amount when the rest of the source balance could not have covered the move.
function moveParts(source, target, amount) {
  for (const [other, known] of source.parts) {
    setPart(source, other, known - amount);
    if (target && source.balance >= amount) {
      const carried = Math.max(0, known + amount - source.balance);
      setPart(target, other, (target.parts.get(other) || 0) + carried);
    }
  }
}

function moveEnvelopeParts(source, target, amount) {
  // When the whole tagged share moves, follow it to the new envelope.
  const sources = [...source.parts].filter(([account, known]) =>
    account.taggedPurpose === source && known === amount);
  if (sources.length !== 1 || !target || amount > source.balance) {
    moveParts(source, target, amount);
    return;
  }
  const [account] = sources[0];
  setPart(account, source, 0);
  setPart(account, target, (account.parts.get(target) || 0) + amount);
}

function debit(account, purpose, amount) {
  const known = account && purpose ? account.parts.get(purpose) || 0 : 0;
  if (known) setPart(account, purpose, known - amount);
  if (amount <= known) return;
  // A purchase can use a different account from the deposit. Any missing part
  // can reduce what we know about the other assignments on either side.
  if (account) moveParts(account, null, amount - known);
  if (purpose) moveParts(purpose, null, amount - known);
}

function adjust(move, direction) {
  const { accountFrom, accountTo, purposeFrom, purposeTo, amount } = move;
  if (accountFrom) accountFrom.balance -= direction * amount;
  if (accountTo) accountTo.balance += direction * amount;
  if (purposeFrom) purposeFrom.balance -= direction * amount;
  if (purposeTo) purposeTo.balance += direction * amount;
}

function manualBreakdown(account, operations) {
  const saved = account.manualBreakdown;
  const parts = new Map();
  const add = (name, amount) => parts.set(name, (parts.get(name) || 0) + amount);
  function spend(amount, name) {
    const known = Math.min(amount, parts.get(name) || 0);
    if (known) add(name, -known);
    const unclear = amount - known;
    if (unclear) for (const [label, balance] of parts) parts.set(label, Math.max(0, balance - unclear));
  }
  for (const item of saved.items) add(item.name, kopecks(item.amount));
  let balance = kopecks(saved.balance);
  for (const operation of operations) {
    if (operation.created <= saved.since) continue;
    const amount = kopecks(operation.amount);
    const label = operation.purpose_name || operation.envelope_name;
    if (operation.account === account.id) {
      if (operation.type === "deposit") {
        balance += amount;
        if (label) add(label, amount);
      } else if (operation.type === "purchase" || operation.type === "account_transfer") {
        balance -= amount;
        spend(amount, label);
      }
    } else if (operation.type === "account_transfer" && operation.to_account === account.id) {
      balance += amount;
    }
  }
  // For example, a deposit made before the list was saved may later be undone.
  const current = kopecks(account.amount);
  const excess = Math.max(balance, sum(parts.values())) - current;
  if (excess > 0) spend(excess);
  const items = [...parts].filter(([, amount]) => amount > 0).map(([name, amount]) => ({
    id: name, name, amount: amount / 100, icon: "target"
  }));
  return { items, unknown: (current - sum(parts.values())) / 100 };
}

function explicitBreakdown(account, ordered) {
  if (account.manualBreakdown) return manualBreakdown(account, ordered);
  const name = accountPurpose(account);
  if (!name || !account.amount) return null;
  const item = { id: account.id, name, amount: account.amount, icon: "target" };
  return { items: [item], unknown: 0, unlinked: [] };
}

// A transfer without an envelope cannot have used deposits made later.
// Count those deposits net of any subsequent spending or transfers out.
function laterDeposits(account, unresolved, history) {
  const amounts = new Map();
  const cutoff = history.findLastIndex(move => move.accountFrom && unresolved.has(move.accountTo));
  if (cutoff < 0 || [...unresolved].some(row => row.opening !== 0)) return amounts;
  for (const { accountTo, purposeFrom, purposeTo, amount } of history.slice(cutoff + 1)) {
    if (accountTo === account && purposeTo) amounts.set(purposeTo, (amounts.get(purposeTo) || 0) + amount);
    if (purposeFrom) amounts.set(purposeFrom, Math.max(0, (amounts.get(purposeFrom) || 0) - amount));
  }
  return amounts;
}

// Keep the account's remainder separate from the full envelope balances.
// An opening cash balance does not imply a withdrawal from any envelope.
function remainingBreakdown(account, purposes, explicit, history) {
  const available = new Map(purposes.map(row => [row, row.balance]));
  const unmatched = [];
  const named = new Set();
  // Reserve all named shares before considering less certain history on
  // any account, so changing the order of the cards cannot hide a match.
  for (const [row, breakdown] of explicit) {
    let outstanding = row.balance;
    const matched = new Set();
    for (const item of breakdown.items) {
      const purpose = row.taggedPurpose || findPurpose(purposes, item.name);
      const amount = kopecks(item.amount);
      if (purpose) named.add(purpose);
      if (!purpose || available.get(purpose) < amount) continue;
      available.set(purpose, available.get(purpose) - amount);
      matched.add(purpose);
      outstanding -= amount;
    }
    if (outstanding) unmatched.push({ row, matched, outstanding });
  }
  const unresolved = new Set();
  for (const { row, matched, outstanding } of unmatched) {
    let remaining = outstanding;
    // A labelled account can hold money moved to a different envelope.
    for (const [purpose, known] of row.parts) {
      if (matched.has(purpose)) continue;
      const amount = Math.min(known, available.get(purpose), remaining);
      available.set(purpose, available.get(purpose) - amount);
      remaining -= amount;
    }
    if (remaining) unresolved.add(row);
  }
  const rows = [...available].filter(([, amount]) => amount > 0).sort((a, b) => b[1] - a[1]);
  const excess = sum(available.values()) - account.balance;
  const recent = excess ? laterDeposits(account, unresolved, history) : new Map();
  const confirmed = ([row, amount]) => named.has(row) || (account.parts.get(row) || 0) >= amount
    || (recent.get(row) || 0) >= amount;
  let exact = excess ? rows.filter(confirmed) : rows;
  let shared = excess ? rows.filter(entry => !confirmed(entry)) : [];
  let combined = account.balance - sum(exact.map(([, amount]) => amount));
  // Inconsistent labels must never make the list exceed the account balance.
  if (combined < 0) {
    exact = [];
    shared = rows;
    combined = account.balance;
  }
  const items = exact.map(([row, amount]) => ({ ...row.item, amount: amount / 100 }));
  // Named deposits and the unassigned balance can refer to the same envelope.
  const balances = [...new Set(shared.map(([row]) => row.sourceEnvelope))].sort((a, b) => b.amount - a.amount);
  const group = combined > 0 ? { amount: combined / 100, items: balances } : null;
  return { items, group, unknown: 0, unlinked: [] };
}

// Use current balances as limits and show the remainder even when old history
// contains opening balances, unlabelled transfers or manual balance changes.
export function accountBreakdown(accounts, envelopes, operations) {
  const accountRows = new Map(accounts.map(item => [item.id, balanceRow(item)]));
  const envelopeRows = new Map(envelopes.map(item => [item.id, balanceRow({
    ...item, envelopeId: item.id, amount: item.unassigned
  }, item)]));
  const purposeRows = new Map();
  for (const record of operations) {
    if (record.type !== "deposit" || !record.purpose_name) continue;
    const envelope = envelopeRows.get(record.envelope)?.sourceEnvelope;
    if (!envelope) continue;
    const current = envelope.purposes.find(item => item.id === record.id);
    purposeRows.set(record.id, balanceRow({
      id: record.id, name: record.purpose_name, amount: current?.amount || 0,
      envelopeId: envelope.id, envelope: envelope.name, color: envelope.color, icon: "target"
    }, envelope));
  }

  const ordered = [...operations].sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id));
  const purposes = [...envelopeRows.values(), ...purposeRows.values()];
  const explicit = new Map();
  for (const row of accountRows.values()) {
    const breakdown = explicitBreakdown(row.item, ordered);
    if (!breakdown) continue;
    explicit.set(row, breakdown);
    for (const item of breakdown.items) {
      const purpose = findPurpose(purposes, item.name);
      if (purpose) item.envelopeId = purpose.sourceEnvelope.id;
      if (breakdown.items.length === 1 && !breakdown.unknown) row.taggedPurpose = purpose;
    }
  }
  const history = [...ordered].sort((a, b) => (a.date || a.created).localeCompare(b.date || b.created)).map(record => {
    const account = accountRows.get(record.account);
    const envelope = envelopeRows.get(record.envelope);
    const amount = kopecks(record.amount);
    switch (record.type) {
      case "account_transfer": return { amount, accountFrom: account, accountTo: accountRows.get(record.to_account) };
      case "transfer": return { amount, purposeFrom: purposeRows.get(record.purpose_deposit) || envelope, purposeTo: envelopeRows.get(record.to_envelope) };
      case "deposit": return { amount, accountTo: account, purposeTo: purposeRows.get(record.id) || envelope };
      case "purchase": return { amount, accountFrom: account, purposeFrom: purposeRows.get(record.purpose_deposit) || envelope, purchase: true };
    }
  }).filter(Boolean);

  for (const move of history) adjust(move, -1);
  for (const row of accountRows.values()) row.opening = row.balance;
  for (const move of history) {
    const { accountFrom, accountTo, purposeFrom, purposeTo, amount } = move;
    if (move.purchase) debit(accountFrom, purposeFrom, amount);
    else if (accountFrom) moveParts(accountFrom, accountTo, amount);
    else if (purposeFrom) moveEnvelopeParts(purposeFrom, purposeTo, amount);
    else if (accountTo && purposeTo) {
      // Incomplete history can imply a negative opening balance. Absorb that
      // gap when replaying this deposit, before a later card adds its share.
      const credit = Math.max(0, amount + Math.min(0, accountTo.balance, purposeTo.balance));
      setPart(accountTo, purposeTo, (accountTo.parts.get(purposeTo) || 0) + credit);
    }
    adjust(move, 1);
  }

  for (const row of [...accountRows.values(), ...purposes]) {
    const excess = sum(row.parts.values()) - Math.max(0, row.balance);
    if (excess > 0) moveParts(row, null, excess);
  }

  const funded = [...accountRows.values()].filter(row => row.balance > 0);
  const automatic = funded.filter(row => !explicit.has(row));
  if (automatic.length === 1 && explicit.size && [...explicit.values()].every(entry => !entry.unknown)
      && purposes.every(row => row.balance >= 0)
      && sum(funded.map(row => row.balance)) === sum(purposes.map(row => row.balance))) {
    explicit.set(automatic[0], remainingBreakdown(automatic[0], purposes, explicit, history));
  }

  const remainder = row => Math.max(0, row.balance - sum(row.parts.values()));
  const unplaced = [...accountRows.values()].map(row => [row, remainder(row)]);
  const unused = purposes.map(row => [row, remainder(row)]);
  const unplacedTotal = sum(unplaced.map(([, amount]) => amount));
  if (unplacedTotal && unplacedTotal === sum(unused.map(([, amount]) => amount))) {
    // If the other accounts cannot hold all of a purpose's remainder, at
    // least the difference must be on this account.
    for (const [account, room] of unplaced) {
      for (const [purpose, remaining] of unused) {
        const guaranteed = room + remaining - unplacedTotal;
        if (guaranteed > 0) setPart(account, purpose, (account.parts.get(purpose) || 0) + guaranteed);
      }
    }
  }

  const unlinked = purposes.map(row => ({ ...row.item, amount: remainder(row) / 100 }))
    .filter(item => item.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  return Object.fromEntries([...accountRows].map(([id, row]) => {
    if (explicit.has(row)) return [id, explicit.get(row)];
    return [id, {
      items: [...row.parts].sort((a, b) => b[1] - a[1]).map(([{ item }, amount]) => ({ ...item, amount: amount / 100 })),
      unknown: remainder(row) / 100,
      unlinked: remainder(row) > 0 ? unlinked : []
    }];
  }));
}

// Reverse only exact account rows. The overview's grouped and unlinked rows
// can contain full envelope totals, not the share held on that account.
function envelopeAccountShares(accounts, envelopes, breakdowns, partId) {
  const splits = new Map();
  for (const account of accounts) {
    const amounts = new Map();
    for (const { id, envelopeId, amount } of breakdowns[account.id]?.items || []) {
      if (!envelopeId || amount <= 0 || (partId && id !== partId)) continue;
      amounts.set(envelopeId, (amounts.get(envelopeId) || 0) + kopecks(amount));
    }
    for (const [id, cents] of amounts) {
      if (!splits.has(id)) splits.set(id, []);
      splits.get(id).push({ account, amount: cents / 100 });
    }
  }
  const result = {};
  for (const envelope of envelopes) {
    const rows = splits.get(envelope.id);
    if (rows && sum(rows.map(row => kopecks(row.amount))) === kopecks(envelope.amount)) {
      result[envelope.id] = rows;
    }
  }
  return result;
}

export function envelopeAccountSplits(accounts, envelopes, breakdowns) {
  const shares = envelopeAccountShares(accounts, envelopes, breakdowns);
  return Object.fromEntries(Object.entries(shares).filter(([, rows]) => rows.length > 1));
}

// Only verified shares limit spending. A group in the overview suggests a
// source, but doesn't establish how much of the envelope that account holds.
export function purchaseSources(accounts, breakdowns, envelope, purpose) {
  if (!envelope) return { shares: [], suggestedId: "" };
  // A named deposit can be on a different card from the rest of the envelope.
  // Local reserves take their money from the unassigned part.
  const part = envelope.purposes?.find(item => item.id === purpose?.id);
  const amount = part?.amount ?? envelope.unassigned;
  const partShares = envelope.purposes?.length && amount > 0
    ? envelopeAccountShares(accounts, [{ id: envelope.id, amount }], breakdowns, part?.id || envelope.id)[envelope.id]
    : null;
  const shares = partShares || envelopeAccountShares(accounts, [envelope], breakdowns)[envelope.id] || [];
  if (shares.length === 1) return { shares, suggestedId: shares[0].account.id };
  const candidates = shares.length ? shares.map(row => row.account) : accounts;
  const linked = candidates.find(account => account.id === purpose?.accountId);
  if (linked) return { shares, suggestedId: linked.id };
  if (shares.length) return { shares, suggestedId: "" };
  if (accounts.length === 1) return { shares, suggestedId: accounts[0].id };
  let suggestedId = "";
  for (const account of accounts) {
    const view = breakdowns[account.id];
    const grouped = view?.group?.items.some(item => item.id === envelope.id);
    const rows = view?.items.filter(row => row.envelopeId === envelope.id) || [];
    const cents = sum(rows.map(row => kopecks(row.amount)));
    // A subtitle can refer to a larger, independent balance, such as cash.
    if (!grouped && (!cents || cents > kopecks(envelope.amount))) continue;
    if (suggestedId || (!grouped && cents < kopecks(envelope.amount))) return { shares, suggestedId: "" };
    suggestedId = account.id;
  }
  return { shares, suggestedId };
}
