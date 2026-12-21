/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const operations = app.findCollectionByNameOrId("operations");
  operations.fields.add(new TextField({ name: "purpose_name", max: 120 }));
  operations.fields.add(new RelationField({ name: "purpose_deposit", collectionId: operations.id, maxSelect: 1 }));
  app.save(operations);
}, (app) => {
  const operations = app.findCollectionByNameOrId("operations");
  operations.fields.removeByName("purpose_deposit");
  operations.fields.removeByName("purpose_name");
  app.save(operations);
});
