/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  for (const name of ["payday_goal_contributions", "income_goal_contributions"]) {
    const collection = app.findCollectionByNameOrId(name);
    collection.fields.add(new TextField({ name: "schedule_entry", max: 60 }));
    collection.addIndex(`idx_${name}_schedule_entry`, false, "`goal`, `schedule_entry`", "`schedule_entry` != ''");
    app.save(collection);
  }
}, (app) => {
  for (const name of ["payday_goal_contributions", "income_goal_contributions"]) {
    const collection = app.findCollectionByNameOrId(name);
    collection.removeIndex(`idx_${name}_schedule_entry`);
    collection.fields.removeByName("schedule_entry");
    app.save(collection);
  }
});
