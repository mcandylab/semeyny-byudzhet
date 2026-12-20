/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const contributions = app.findCollectionByNameOrId("payday_goal_contributions");
  contributions.fields.add(new BoolField({ name: "from_plan" }));
  contributions.addIndex("idx_payday_goal_from_plan", true, "`payday_actual`, `goal`", "`from_plan` = 1 AND `goal` != ''");
  app.save(contributions);
}, (app) => {
  const contributions = app.findCollectionByNameOrId("payday_goal_contributions");
  contributions.removeIndex("idx_payday_goal_from_plan");
  contributions.fields.removeByName("from_plan");
  app.save(contributions);
});
