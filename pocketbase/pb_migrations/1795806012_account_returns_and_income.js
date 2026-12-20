/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const accounts = app.findCollectionByNameOrId("money_accounts");
  const income = app.findCollectionByNameOrId("other_income");
  const envelopes = app.findCollectionByNameOrId("operations");
  envelopes.fields.add(new RelationField({ name: "to_money_account", collectionId: accounts.id, maxSelect: 1 }));
  envelopes.fields.add(new TextField({ name: "to_money_account_name", max: 120 }));
  app.save(envelopes);

  const accountOperations = app.findCollectionByNameOrId("money_account_operations");
  accountOperations.fields.add(new RelationField({ name: "other_income", collectionId: income.id, maxSelect: 1 }));
  accountOperations.addIndex("idx_money_account_operations_other_income", false, "`other_income`", "");
  app.save(accountOperations);
}, (app) => {
  const envelopes = app.findCollectionByNameOrId("operations");
  envelopes.fields.removeByName("to_money_account_name");
  envelopes.fields.removeByName("to_money_account");
  app.save(envelopes);

  const accountOperations = app.findCollectionByNameOrId("money_account_operations");
  accountOperations.removeIndex("idx_money_account_operations_other_income");
  accountOperations.fields.removeByName("other_income");
  app.save(accountOperations);
});
