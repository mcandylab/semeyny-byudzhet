/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const accounts = app.findCollectionByNameOrId("accounts");
  accounts.fields.add(new TextField({ name: "description", max: 240 }));
  app.save(accounts);
}, (app) => {
  const accounts = app.findCollectionByNameOrId("accounts");
  accounts.fields.removeByName("description");
  app.save(accounts);
});
