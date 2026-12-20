/// <reference path="../pb_data/types.d.ts" />

// Accounts: where the money physically is — a card, cash, a bank account.
// Envelopes say what the money is for, accounts say where it lies. Every ruble
// is in one envelope and on one account, so the accounts of a household always
// add up to its envelopes:
//
//   purchase          envelope −, account −
//   deposit           envelope +, account +
//   transfer          envelope → envelope, accounts stay
//   account_transfer  account → account, envelopes stay (`envelope` is empty)
//
// So balances change only through the routes in pb_hooks/family.pb.js, which save
// both sides in one transaction; the collections take names, kinds and archiving.
// An envelope or an account is archived only when it is empty.
//
// Each household gets «Основной счёт» with all the money of its envelopes and an
// empty «Наличные». Purchases and deposits recorded before are tied to the main
// account, so undoing one of them returns the money there.

const MAIN_ACCOUNT = "Основной счёт";

migrate((app) => {
  const signedIn = "@request.auth.id != ''";
  const sameHousehold = `${signedIn} && household = @request.auth.household`;
  const keepHousehold = `${sameHousehold} && (@request.body.household:isset = false || @request.body.household = @request.auth.household)`;
  const noBalance = "@request.body.balance:isset = false";
  const archiveEmpty = "(@request.body.archived:isset = false || @request.body.archived = false || balance = 0)";
  const households = app.findCollectionByNameOrId("households");

  const accounts = new Collection({
    type: "base",
    name: "accounts",
    listRule: sameHousehold,
    viewRule: sameHousehold,
    createRule: `${sameHousehold} && ${noBalance}`,
    updateRule: `${keepHousehold} && ${noBalance} && ${archiveEmpty}`,
    // Archived instead of deleted, so operations keep their account.
    deleteRule: null,
    fields: [
      { name: "household", type: "relation", required: true, collectionId: households.id, maxSelect: 1, cascadeDelete: true },
      { name: "name", type: "text", required: true, max: 120 },
      { name: "kind", type: "select", required: true, maxSelect: 1, values: ["card", "cash", "account"] },
      { name: "balance", type: "number", min: 0 },
      { name: "archived", type: "bool" },
      { name: "position", type: "number", onlyInt: true, min: 0 },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true }
    ],
    indexes: ["CREATE INDEX `idx_accounts_household` ON `accounts` (`household`, `archived`, `position`)"]
  });
  app.save(accounts);

  const envelopes = app.findCollectionByNameOrId("envelopes");
  envelopes.createRule = `${sameHousehold} && ${noBalance}`;
  envelopes.updateRule = `${keepHousehold} && ${noBalance} && ${archiveEmpty}`;
  // An envelope with operations is kept by a hook (pb_hooks/family.pb.js), one with money by this rule.
  envelopes.deleteRule = `${sameHousehold} && balance = 0`;
  app.save(envelopes);

  const operations = app.findCollectionByNameOrId("operations");
  // A transfer between accounts has no envelope.
  operations.fields.getByName("envelope").required = false;
  operations.fields.getByName("envelope_name").required = false;
  operations.fields.getByName("type").values = ["purchase", "deposit", "transfer", "account_transfer"];
  // Not cascading: an account with operations is archived, never deleted.
  operations.fields.add(new RelationField({ name: "account", collectionId: accounts.id, maxSelect: 1, cascadeDelete: false }));
  // Account names at the moment of the operation, like envelope_name.
  operations.fields.add(new TextField({ name: "account_name", max: 120 }));
  operations.fields.add(new RelationField({ name: "to_account", collectionId: accounts.id, maxSelect: 1, cascadeDelete: false }));
  operations.fields.add(new TextField({ name: "to_account_name", max: 120 }));
  const ownOperation = `${signedIn} && (envelope.household = @request.auth.household || account.household = @request.auth.household)`;
  operations.listRule = ownOperation;
  operations.viewRule = ownOperation;
  operations.addIndex("idx_operations_account_date", false, "`account`, `date`", "");
  app.save(operations);

  app.findAllRecords("households").forEach((household) => {
    const total = app.findRecordsByFilter("envelopes", "household = {:household}", "", 0, 0, { household: household.id })
      .reduce((sum, envelope) => sum + envelope.getFloat("balance"), 0);
    const main = new Record(accounts);
    main.set("household", household.id);
    main.set("name", MAIN_ACCOUNT);
    main.set("kind", "account");
    main.set("balance", Math.round(total * 100) / 100);
    main.set("position", 0);
    app.save(main);

    const cash = new Record(accounts);
    cash.set("household", household.id);
    cash.set("name", "Наличные");
    cash.set("kind", "cash");
    cash.set("balance", 0);
    cash.set("position", 1);
    app.save(cash);

    // Plain SQL keeps `updated` of the history as it was.
    app.db().newQuery(`
      UPDATE operations SET account = {:account}, account_name = {:name}
      WHERE type IN ('purchase', 'deposit') AND envelope IN (SELECT id FROM envelopes WHERE household = {:household})
    `).bind({ account: main.id, name: MAIN_ACCOUNT, household: household.id }).execute();
  });
}, (app) => {
  if (app.findRecordsByFilter("operations", "type = 'account_transfer'", "", 1, 0).length) {
    throw new Error("Есть переводы между счетами: сначала отмените их");
  }
  const signedIn = "@request.auth.id != ''";
  const sameHousehold = `${signedIn} && household = @request.auth.household`;

  const operations = app.findCollectionByNameOrId("operations");
  operations.removeIndex("idx_operations_account_date");
  ["account", "account_name", "to_account", "to_account_name"].forEach((name) => operations.fields.removeByName(name));
  operations.fields.getByName("type").values = ["purchase", "deposit", "transfer"];
  operations.fields.getByName("envelope").required = true;
  operations.fields.getByName("envelope_name").required = true;
  const viaEnvelope = `${signedIn} && envelope.household = @request.auth.household`;
  operations.listRule = viaEnvelope;
  operations.viewRule = viaEnvelope;
  app.save(operations);

  const envelopes = app.findCollectionByNameOrId("envelopes");
  envelopes.createRule = sameHousehold;
  envelopes.updateRule = `${sameHousehold} && (@request.body.household:isset = false || @request.body.household = @request.auth.household)`;
  envelopes.deleteRule = sameHousehold;
  app.save(envelopes);

  app.delete(app.findCollectionByNameOrId("accounts"));
});
