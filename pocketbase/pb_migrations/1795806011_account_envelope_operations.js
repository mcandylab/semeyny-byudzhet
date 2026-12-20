/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const accounts = app.findCollectionByNameOrId("money_accounts");
  const operations = app.findCollectionByNameOrId("operations");
  operations.fields.add(new RelationField({ name: "money_account", collectionId: accounts.id, maxSelect: 1 }));
  operations.fields.add(new TextField({ name: "money_account_name", max: 120 }));
  app.save(operations);
}, (app) => {
  const operations = app.findCollectionByNameOrId("operations");
  operations.fields.removeByName("money_account_name");
  operations.fields.removeByName("money_account");
  app.save(operations);
});
