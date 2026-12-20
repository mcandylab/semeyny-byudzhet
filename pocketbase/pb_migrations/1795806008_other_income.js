/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const household = app.findCollectionByNameOrId("households");
  const sameHousehold = "@request.auth.id != '' && household = @request.auth.household";
  const income = new Collection({
    type: "base",
    name: "other_income",
    listRule: sameHousehold,
    viewRule: sameHousehold,
    createRule: sameHousehold,
    updateRule: sameHousehold + " && @request.body.household:changed = false",
    fields: [
      { name: "household", type: "relation", collectionId: household.id, maxSelect: 1, required: true, cascadeDelete: true },
      { name: "source", type: "text", max: 120, required: true },
      { name: "amount", type: "number", min: 0.01, max: 100000000, required: true },
      { name: "date", type: "date", required: true },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true }
    ],
    indexes: ["CREATE INDEX idx_other_income_household_date ON other_income (household, date)"]
  });
  app.save(income);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("other_income"));
});
