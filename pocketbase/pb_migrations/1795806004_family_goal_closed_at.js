/// <reference path="../pb_data/types.d.ts" />

// The day a goal was closed. A closed goal keeps its planned amount, and the
// budget still takes it from the payday the goal was closed after: that money
// already went to the goal (calculate() in app/utils/budget.js). Goals closed
// before this field existed get the day of their last change.

migrate((app) => {
  const goals = app.findCollectionByNameOrId("goals");
  goals.fields.add(new DateField({ name: "closed_at" }));
  app.save(goals);

  app.findRecordsByFilter("goals", "closed = true", "", 0, 0).forEach((goal) => {
    goal.set("closed_at", `${goal.getString("updated").slice(0, 10)} 00:00:00.000Z`);
    app.saveNoValidate(goal);
  });
}, (app) => {
  const goals = app.findCollectionByNameOrId("goals");
  goals.fields.removeByName("closed_at");
  app.save(goals);
});
