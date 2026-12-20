/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const goals = app.findCollectionByNameOrId("goals");
  goals.fields.add(new JSONField({ name: "schedule", maxSize: 32768 }));
  app.save(goals);
}, (app) => {
  const goals = app.findCollectionByNameOrId("goals");
  goals.fields.removeByName("schedule");
  app.save(goals);
});
