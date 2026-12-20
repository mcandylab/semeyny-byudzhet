/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const household = app.findCollectionByNameOrId("households");
  const sameHousehold = "@request.auth.id != '' && household = @request.auth.household";
  const accounts = new Collection({
    type: "base",
    name: "money_accounts",
    listRule: sameHousehold,
    viewRule: sameHousehold,
    createRule: sameHousehold,
    updateRule: sameHousehold + " && @request.body.household:changed = false",
    fields: [
      { name: "household", type: "relation", collectionId: household.id, maxSelect: 1, required: true, cascadeDelete: true },
      { name: "name", type: "text", max: 80, required: true },
      { name: "kind", type: "select", values: ["card", "account"], maxSelect: 1, required: true },
      { name: "opening_balance", type: "number", min: -100000000, max: 100000000 },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true }
    ],
    indexes: ["CREATE INDEX idx_money_accounts_household ON money_accounts (household, created)"]
  });
  app.save(accounts);

  const operations = new Collection({
    type: "base",
    name: "money_account_operations",
    listRule: sameHousehold,
    viewRule: sameHousehold,
    fields: [
      { name: "household", type: "relation", collectionId: household.id, maxSelect: 1, required: true, cascadeDelete: true },
      { name: "account", type: "relation", collectionId: accounts.id, maxSelect: 1, required: true },
      { name: "to_account", type: "relation", collectionId: accounts.id, maxSelect: 1 },
      { name: "type", type: "select", values: ["deposit", "purchase", "transfer"], maxSelect: 1, required: true },
      { name: "amount", type: "number", min: 0.01, max: 100000000, required: true },
      { name: "name", type: "text", max: 120, required: true },
      { name: "date", type: "date", required: true },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false }
    ],
    indexes: ["CREATE INDEX idx_money_account_operations_household ON money_account_operations (household, date)"]
  });
  app.save(operations);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("money_account_operations"));
  app.delete(app.findCollectionByNameOrId("money_accounts"));
});
