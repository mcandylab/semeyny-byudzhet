/// <reference path="../pb_data/types.d.ts" />

// A short note under the name of an account: the last digits of a card, whose it is.
migrate((app) => {
  const accounts = app.findCollectionByNameOrId("accounts");
  accounts.fields.add(new TextField({ name: "subtitle", max: 32 }));
  app.save(accounts);
}, (app) => {
  const accounts = app.findCollectionByNameOrId("accounts");
  accounts.fields.removeByName("subtitle");
  app.save(accounts);
});
