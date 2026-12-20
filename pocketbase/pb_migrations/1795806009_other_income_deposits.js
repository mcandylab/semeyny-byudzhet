/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const income = app.findCollectionByNameOrId("other_income");
  const operations = app.findCollectionByNameOrId("operations");
  operations.fields.add(new RelationField({ name: "other_income", collectionId: income.id, maxSelect: 1 }));
  operations.addIndex("idx_operations_other_income", false, "`other_income`", "");
  app.save(operations);

  // Amount changes must check the deposits already assigned to this income.
  income.updateRule = null;
  app.save(income);
}, (app) => {
  const operations = app.findCollectionByNameOrId("operations");
  operations.removeIndex("idx_operations_other_income");
  operations.fields.removeByName("other_income");
  app.save(operations);

  const income = app.findCollectionByNameOrId("other_income");
  income.updateRule = "@request.auth.id != '' && household = @request.auth.household && @request.body.household:changed = false";
  app.save(income);
});
