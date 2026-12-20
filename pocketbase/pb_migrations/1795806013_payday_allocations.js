/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const actuals = app.findCollectionByNameOrId("payday_actuals");
  const goals = app.findCollectionByNameOrId("goals");
  const operations = app.findCollectionByNameOrId("operations");
  operations.fields.add(new BoolField({ name: "payday_deposit" }));
  app.save(operations);

  const accountOperations = app.findCollectionByNameOrId("money_account_operations");
  accountOperations.fields.add(new RelationField({ name: "payday_actual", collectionId: actuals.id, maxSelect: 1 }));
  accountOperations.addIndex("idx_money_account_operations_payday", false, "`payday_actual`", "");
  app.save(accountOperations);

  const sameHousehold = "@request.auth.id != '' && payday_actual.household = @request.auth.household";
  app.save(new Collection({
    type: "base",
    name: "payday_goal_contributions",
    listRule: sameHousehold,
    viewRule: sameHousehold,
    fields: [
      { name: "payday_actual", type: "relation", collectionId: actuals.id, maxSelect: 1, required: true, cascadeDelete: true },
      { name: "goal", type: "relation", collectionId: goals.id, maxSelect: 1 },
      { name: "goal_name", type: "text", max: 200, required: true },
      { name: "amount", type: "number", min: 0.01, max: 100000000, required: true },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false }
    ],
    indexes: ["CREATE INDEX idx_payday_goal_contributions_actual ON payday_goal_contributions (payday_actual)"]
  }));
}, (app) => {
  app.delete(app.findCollectionByNameOrId("payday_goal_contributions"));

  const accountOperations = app.findCollectionByNameOrId("money_account_operations");
  accountOperations.removeIndex("idx_money_account_operations_payday");
  accountOperations.fields.removeByName("payday_actual");
  app.save(accountOperations);

  const operations = app.findCollectionByNameOrId("operations");
  operations.fields.removeByName("payday_deposit");
  app.save(operations);
});
