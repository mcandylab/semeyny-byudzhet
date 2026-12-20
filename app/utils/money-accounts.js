const kopecks = amount => Math.round((Number(amount) || 0) * 100);
const add = (amounts, id, change) => amounts.set(id, (amounts.get(id) || 0) + change);
const newIncome = item => item.other_income || item.payday_deposit;

export function moneyAccountLabel(account) {
  return account.subtitle ? `${account.name} · ${account.subtitle}` : account.name;
}

export function moneyAccountOption(account) {
  return { id: account.id, name: moneyAccountLabel(account), icon: account.kind === "card" ? "card" : "wallet" };
}

export function parseAccountAmount(text) {
  const normalized = text.replace(/[\s₽]/g, "").replace(/^−/, "-").replace(",", ".");
  return /^-?\d+(?:\.\d{1,2})?$/.test(normalized) ? Number(normalized) : NaN;
}

// A linked envelope operation is the single record for both balances.
export function accountLedger(accountOperations, envelopeOperations) {
  const linked = envelopeOperations
    .filter(item => item.money_account || item.to_money_account)
    .map(item => ({
      id: `envelope:${item.id}`,
      account: item.to_money_account || item.money_account,
      type: item.to_money_account || newIncome(item) ? "deposit" : item.type === "deposit" ? "transfer" : "purchase",
      fromEnvelope: Boolean(item.to_money_account),
      relatedEnvelope: item.envelope_name,
      name: item.name,
      amount: item.amount,
      date: item.date,
      created: item.created
    }));
  return [...accountOperations, ...linked];
}

function takeEnvelopeFunds(pool, amount, preferredAccount = "") {
  const taken = new Map();
  for (const account of new Set([preferredAccount, "", ...pool.keys()])) {
    if (!amount) break;
    const portion = Math.min(amount, pool.get(account) || 0);
    if (!portion) continue;
    add(pool, account, -portion);
    taken.set(account, portion);
    amount -= portion;
  }
  // Older or manually adjusted envelopes may contain money without an account.
  if (amount) add(taken, "", amount);
  return taken;
}

export function accountEnvelopeBalances(accounts, operations, envelopes, envelopeOperations) {
  const available = new Map(accounts.map(account => [account.id, kopecks(account.opening_balance)]));
  for (const operation of operations) {
    const amount = kopecks(operation.amount);
    if (available.has(operation.account)) add(available, operation.account, operation.type === "deposit" ? amount : -amount);
    if (operation.type === "transfer" && available.has(operation.to_account)) add(available, operation.to_account, amount);
  }

  const net = new Map();
  for (const item of envelopeOperations) {
    const amount = kopecks(item.amount);
    add(net, item.envelope, item.type === "deposit" ? amount : -amount);
    if (item.type === "transfer") add(net, item.to_envelope, amount);
  }
  const pools = new Map(envelopes.map(item => [item.id, new Map([
    ["", Math.max(0, kopecks(item.balance) - (net.get(item.id) || 0))]
  ])]));

  // Replay in recording order so changing a transaction's calendar date does
  // not change which account holds the money in an envelope.
  const timeline = [...envelopeOperations].sort((a, b) =>
    String(a.created).localeCompare(String(b.created)) || a.id.localeCompare(b.id)
  );
  for (const item of timeline) {
    const pool = pools.get(item.envelope);
    if (!pool) continue;
    const amount = kopecks(item.amount);
    const account = available.has(item.money_account) ? item.money_account : "";
    const recipient = available.has(item.to_money_account) ? item.to_money_account : "";
    if (item.type === "deposit") {
      add(pool, account, amount);
      // An income deposit is newly received and reserved in full. A regular
      // account-to-envelope transfer reserves cash already on the account.
      if (account && !newIncome(item)) add(available, account, -amount);
      continue;
    }

    const taken = takeEnvelopeFunds(pool, amount, recipient || account);
    if (item.type === "transfer") {
      const next = pools.get(item.to_envelope);
      if (next) for (const [id, portion] of taken) add(next, id, portion);
    } else if (recipient) {
      add(available, recipient, amount);
    } else if (account) {
      // The payment came from this specific account. Release the reservations
      // that the payment settles, including those held on a different account.
      add(available, account, -amount);
      for (const [id, portion] of taken) if (id) add(available, id, portion);
    }
  }

  const reserved = new Map();
  const envelopeSources = new Map();
  const accountById = new Map(accounts.map(item => [item.id, item]));
  for (const envelope of envelopes) {
    const pool = pools.get(envelope.id);
    const reconstructed = [...pool.values()].reduce((sum, amount) => sum + amount, 0);
    const excess = reconstructed - kopecks(envelope.balance);
    if (excess > 0) takeEnvelopeFunds(pool, excess);
    const sources = [];
    for (const [id, amount] of pool) {
      const account = accountById.get(id);
      if (!account || !amount) continue;
      add(reserved, id, amount);
      sources.push({ id, name: moneyAccountLabel(account), amount: amount / 100 });
    }
    envelopeSources.set(envelope.id, sources);
  }
  const balances = accounts.map(account => {
    const free = available.get(account.id);
    const held = reserved.get(account.id) || 0;
    return { ...account, balance: (free + held) / 100, available: free / 100, reserved: held / 100 };
  });
  return { accounts: balances, envelopeSources };
}
