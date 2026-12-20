/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const accounts = app.findCollectionByNameOrId("money_accounts");
  accounts.fields.add(new TextField({ name: "subtitle", max: 32 }));
  app.save(accounts);
}, (app) => {
  const accounts = app.findCollectionByNameOrId("money_accounts");
  accounts.fields.removeByName("subtitle");
  app.save(accounts);
});
