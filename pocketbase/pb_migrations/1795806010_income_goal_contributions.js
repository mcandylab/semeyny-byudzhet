/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const income = app.findCollectionByNameOrId("other_income");
  const goals = app.findCollectionByNameOrId("goals");
  const sameHousehold = "@request.auth.id != '' && income.household = @request.auth.household";
  app.save(new Collection({
    type: "base",
    name: "income_goal_contributions",
    listRule: sameHousehold,
    viewRule: sameHousehold,
    fields: [
      { name: "income", type: "relation", collectionId: income.id, maxSelect: 1, required: true, cascadeDelete: true },
      { name: "goal", type: "relation", collectionId: goals.id, maxSelect: 1 },
      { name: "goal_name", type: "text", max: 200, required: true },
      { name: "amount", type: "number", min: 0.01, max: 100000000, required: true },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false }
    ],
    indexes: ["CREATE INDEX idx_income_goal_contributions_income ON income_goal_contributions (income)"]
  }));
}, (app) => {
  app.delete(app.findCollectionByNameOrId("income_goal_contributions"));
});
