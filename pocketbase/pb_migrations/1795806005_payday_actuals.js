/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const sameHousehold = "@request.auth.id != '' && household = @request.auth.household";
  const actuals = new Collection({
    type: "base",
    name: "payday_actuals",
    listRule: sameHousehold,
    viewRule: sameHousehold,
    fields: [
      { name: "household", type: "relation", collectionId: app.findCollectionByNameOrId("households").id, maxSelect: 1, required: true, cascadeDelete: true },
      { name: "month", type: "text", required: true, pattern: "^\\d{4}-(0[1-9]|1[0-2])$" },
      { name: "payday", type: "select", values: ["5", "20"], maxSelect: 1, required: true },
      { name: "received", type: "number", min: 0 },
      { name: "goals_allocated", type: "number", min: 0 },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true }
    ],
    indexes: ["CREATE UNIQUE INDEX idx_payday_actuals_period ON payday_actuals (household, month, payday)"]
  });
  app.save(actuals);

  const operations = app.findCollectionByNameOrId("operations");
  operations.fields.add(new RelationField({ name: "payday_actual", collectionId: actuals.id, maxSelect: 1 }));
  operations.addIndex("idx_operations_payday_actual", false, "`payday_actual`", "");
  app.save(operations);
}, (app) => {
  const operations = app.findCollectionByNameOrId("operations");
  operations.removeIndex("idx_operations_payday_actual");
  operations.fields.removeByName("payday_actual");
  app.save(operations);
  app.delete(app.findCollectionByNameOrId("payday_actuals"));
});
