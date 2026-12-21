import assert from "node:assert/strict";
import test from "node:test";
import { accountBreakdown, envelopeAccountSplits, purchaseSources } from "../app/utils/account-breakdown.js";

const envelope = (name, amount) => ({ id: name, name, amount, unassigned: amount, purposes: [] });
const totalKopecks = ({ items, group }) => items.reduce((sum, item) => sum + Math.round(item.amount * 100),
  Math.round((group?.amount || 0) * 100));

test("a purchase follows the selected envelope, including when the last deposit was on another account", () => {
  const accounts = [{ id: "card", amount: 10 }, { id: "main", amount: 100.15 }];
  const [home, food] = [envelope("Дом", 80.15), envelope("Еда", 30)];
  const operations = [[home, "main", 80.15], [food, "main", 20], [food, "card", 10]].map(([item, account, amount], i) =>
    ({ id: String(i), created: String(i), type: "deposit", envelope: item.id, account, amount }));
  const view = accountBreakdown(accounts, [home, food], operations);
  assert.equal(purchaseSources(accounts, view, home).suggestedId, "main");
  const split = purchaseSources(accounts, view, food);
  assert.equal(split.suggestedId, "");
  assert.deepEqual(split.shares.map(({ account, amount }) => [account.id, amount]), [["card", 10], ["main", 20]]);
  assert.equal(purchaseSources(accounts, view, food, { accountId: "card" }).suggestedId, "card");
  assert.equal(purchaseSources(accounts, view, food, { accountId: "archived" }).suggestedId, "");
});

test("unassigned history does not choose an arbitrary account or turn a group into an exact share", () => {
  const accounts = [{ id: "first", amount: 50 }, { id: "second", amount: 50 }];
  const home = envelope("Дом", 50);
  const view = accountBreakdown(accounts, [home, envelope("Такси", 50)], []);
  assert.deepEqual(purchaseSources(accounts, view, home), { shares: [], suggestedId: "" });
  view.second.group = { amount: 35, items: [home] };
  assert.deepEqual(purchaseSources(accounts, view, home), { shares: [], suggestedId: "second" });
  view.first.items.push({ envelopeId: home.id, amount: 15 });
  assert.equal(purchaseSources(accounts, view, home).suggestedId, "");
});

test("a gap before a later deposit does not erase the second card's contribution", () => {
  const accounts = [{ id: "main", amount: 85 }, { id: "card", amount: 115 }];
  const food = envelope("Еда", 95);
  const operations = [
    { id: "1", created: "1", type: "deposit", envelope: food.id, account: "main", amount: 100 },
    { id: "2", created: "2", type: "deposit", envelope: food.id, account: "card", amount: 10 }
  ];
  const view = accountBreakdown(accounts, [food, envelope("Дом", 105)], operations);
  const sources = purchaseSources(accounts, view, food);
  assert.equal(sources.suggestedId, "");
  assert.deepEqual(sources.shares.map(row => row.amount), [85, 10]);
});

test("a named deposit and ordinary spending use the accounts holding their respective portions", () => {
  const accounts = [{ id: "a", amount: 20 }, { id: "b", amount: 60 }];
  const purpose = { id: "2", name: "Ремонт", amount: 60, accountId: "b" };
  const home = { ...envelope("Дом", 80), unassigned: 20, purposes: [purpose] };
  const view = accountBreakdown(accounts, [home], [
    { id: "1", created: "1", type: "deposit", envelope: home.id, account: "a", amount: 20 },
    { id: "2", created: "2", type: "deposit", envelope: home.id, account: "b", amount: 60, purpose_name: purpose.name }
  ]);
  assert.equal(purchaseSources(accounts, view, home).suggestedId, "a");
  assert.equal(purchaseSources(accounts, view, home, purpose).suggestedId, "b");
});

test("the food envelope shows the overview's exact account amounts and responds to purchases on either card", () => {
  function shares(main, card) {
    const accounts = [{ id: "main", amount: main + 10 }, { id: "card", amount: card, subtitle: "На еду" }];
    const envelopes = [{ ...envelope("Еда", main + card), id: "food" }, envelope("Дом", 10)];
    const view = envelopeAccountSplits(accounts, envelopes, accountBreakdown(accounts, envelopes, []));
    assert.equal(view["Дом"], undefined);
    return view.food?.map(row => [row.account.id, row.amount]);
  }
  assert.deepEqual(shares(345.67, 90), [["main", 345.67], ["card", 90]]);
  assert.deepEqual(shares(345.66, 90), [["main", 345.66], ["card", 90]]);
  assert.deepEqual(shares(345.67, 80), [["main", 345.67], ["card", 80]]);
});

test("an envelope combines deposits on the same account and never presents an incomplete split as exact", () => {
  const accounts = [{ id: "a", amount: 30.05 }, { id: "b", amount: 6.20 }];
  const envelopes = [{ ...envelope("Дом", 36.25), unassigned: 26.25, purposes: [{ id: "2", amount: 10 }] }];
  const operations = [
    { id: "1", created: "1", type: "deposit", account: "a", envelope: "Дом", amount: 20.05 },
    { id: "2", created: "2", type: "deposit", account: "a", envelope: "Дом", amount: 10, purpose_name: "Ключи" },
    { id: "3", created: "3", type: "deposit", account: "b", envelope: "Дом", amount: 6.20 }
  ];
  const breakdowns = accountBreakdown(accounts, envelopes, operations);
  const split = envelopeAccountSplits(accounts, envelopes, breakdowns);
  assert.deepEqual(split["Дом"].map(row => row.amount), [30.05, 6.20]);
  breakdowns.b.items[0].amount = 6.19;
  breakdowns.b.group = { amount: 0.01, items: envelopes };
  assert.deepEqual(envelopeAccountSplits(accounts, envelopes, breakdowns), {});
});

test("a transfer with no envelope does not reduce the last remaining envelope", () => {
  const accounts = [
    { id: "main", name: "Счёт", amount: 105.23 },
    { id: "cash", name: "Наличные", amount: 45, subtitle: "На поездку" },
    { id: "card", name: "Карта", amount: 20, subtitle: "На еду" },
    { id: "empty", name: "Копилка", amount: 0 }
  ];
  const envelopes = [envelope("Еда", 110.23), envelope("Поездка", 10), envelope("Резерв", 40), envelope("Книги", 10)];
  const operations = [
    { type: "account_transfer", account: "main", to_account: "cash", amount: 5 },
    { type: "deposit", account: "cash", envelope: "Поездка", amount: 40 },
    { type: "transfer", envelope: "Поездка", to_envelope: "Резерв", amount: 40 },
    { type: "account_transfer", account: "main", to_account: "card", amount: 20 }
  ].map((op, index) => ({ ...op, id: String(index), created: String(index) }));
  const original = structuredClone({ accounts, envelopes, operations });
  const { main, cash, card, empty } = accountBreakdown(accounts, envelopes, operations);
  const view = { main, cash, card, empty };
  assert.equal(purchaseSources(accounts, view, envelopes[1]).suggestedId, "main");
  assert.equal(purchaseSources(accounts, view, envelopes[3]).suggestedId, "main");
  assert.deepEqual(main.items.map(item => [item.name, item.amount]), [["Еда", 90.23], ["Поездка", 10]]);
  assert.deepEqual(main.group.items, [envelopes[3]]);
  assert.equal(main.group.amount, 5);
  assert.equal(main.group.items[0].amount, 10);
  assert.equal(totalKopecks(main), Math.round(accounts[0].amount * 100));
  assert.equal(main.unknown, 0);
  assert.equal(cash.items[0].amount, 45);
  assert.equal(card.items[0].amount, 20);
  assert.deepEqual(empty.items, []);
  assert.deepEqual({ accounts, envelopes, operations }, original);
});

test("groups only uncertain envelopes, keeping later deposits and tagged shares separate", () => {
  const accounts = [
    { id: "main", amount: 130.23 },
    { id: "cash", amount: 45, subtitle: "На поездку" },
    { id: "card", amount: 20, subtitle: "На еду" }
  ];
  const envelopes = [envelope("Еда", 110.23), envelope("Поездка", 10), envelope("Резерв", 40),
    envelope("Книги", 10), envelope("Такси", 13), envelope("Подарки", 12)];
  const operations = [
    { type: "account_transfer", account: "main", to_account: "cash", amount: 5 },
    { type: "deposit", account: "cash", envelope: "Поездка", amount: 40 },
    { type: "transfer", envelope: "Поездка", to_envelope: "Резерв", amount: 40 },
    { type: "deposit", account: "main", envelope: "Подарки", amount: 15 },
    { type: "account_transfer", account: "main", to_account: "card", amount: 20 },
    { type: "purchase", account: "main", envelope: "Подарки", amount: 3 }
  ].map((op, index) => ({ ...op, id: String(index), created: String(index) }));
  const { main } = accountBreakdown(accounts, envelopes, operations);
  assert.deepEqual(main.items.map(item => [item.name, item.amount]), [["Еда", 90.23], ["Подарки", 12], ["Поездка", 10]]);
  assert.equal(main.group.amount, 18);
  assert.deepEqual(main.group.items.map(item => [item.name, item.amount]), [["Такси", 13], ["Книги", 10]]);
  assert.equal(totalKopecks(main), Math.round(accounts[0].amount * 100));
  assert.deepEqual(accountBreakdown([...accounts].reverse(), envelopes, operations).main, main);
});

test("shows the same full envelope balances for existing cash and a transfer between accounts", () => {
  const accounts = [
    { id: "main", amount: 60.05 },
    { id: "cash", amount: 49.95, subtitle: "На поездку" }
  ];
  const envelopes = [envelope("Книги", 80), { ...envelope("Такси", 30), icon: "car", color: "blue" }];
  const operations = [
    { id: "1", created: "1", type: "account_transfer", account: "main", to_account: "cash", amount: 49.95 },
    { id: "2", created: "2", type: "deposit", account: "main", envelope: "Такси", amount: 10.02 }
  ];
  const { main } = accountBreakdown(accounts, envelopes, operations);
  assert.equal(main.group.amount, 60.05);
  assert.deepEqual(main.group.items, envelopes);
  assert.equal(main.group.items[1].icon, "car");
  assert.equal(main.group.items[1].color, "blue");
  assert.equal(totalKopecks(main), 6005);
  const { main: opening } = accountBreakdown(accounts, envelopes, []);
  assert.deepEqual(opening.group.items, envelopes);
  assert.equal(totalKopecks(opening), 6005);
});

test("shows an envelope with a named deposit once at its full balance", () => {
  const accounts = [{ id: "main", amount: 80 }, { id: "cash", amount: 20, subtitle: "На дорогу" }];
  const envelopes = [
    { ...envelope("Запас", 70), unassigned: 50, purposes: [{ id: "1", amount: 20 }] },
    envelope("Такси", 30)
  ];
  const operations = [
    { id: "1", created: "1", type: "deposit", account: "main", envelope: "Запас", amount: 20, purpose_name: "Связь" },
    { id: "2", created: "2", type: "account_transfer", account: "main", to_account: "cash", amount: 20 }
  ];
  const { main } = accountBreakdown(accounts, envelopes, operations);
  assert.deepEqual(main.group.items.map(item => [item.name, item.amount]), [["Запас", 70], ["Такси", 30]]);
  assert.equal(totalKopecks(main), 8000);
});

test("honours an explicit split before matching a subtitle and keeps kopecks", () => {
  const accounts = [
    { id: "main", amount: 80.03 },
    { id: "card", amount: 30, subtitle: "На еду", manualBreakdown: {
      balance: 30, items: [{ name: "Еда", amount: 20 }, { name: "Такси", amount: 10 }]
    } }
  ];
  const { main } = accountBreakdown(accounts, [envelope("Еда", 90.01), envelope("Такси", 20.02)], []);
  assert.deepEqual(main.items.map(item => item.amount), [70.01, 10.02]);
  assert.equal(main.group, null);
  assert.equal(main.unknown, 0);
});

test("does not assign shared envelopes to an arbitrary account", () => {
  const accounts = [
    { id: "a", amount: 50, subtitle: "*1234" },
    { id: "b", amount: 50, subtitle: "Общий" },
    { id: "card", amount: 10, subtitle: "На еду" }
  ];
  const { a, b } = accountBreakdown(accounts, [envelope("Еда", 50), envelope("Такси", 50), envelope("Кино", 10)], []);
  assert.equal(a.unknown, 50);
  assert.equal(b.unknown, 50);
});
