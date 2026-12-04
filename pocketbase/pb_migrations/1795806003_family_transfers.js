/// <reference path="../pb_data/types.d.ts" />

// A transfer moves money from one envelope of the household to another. It is
// one operation: `envelope` is where the money leaves, `to_envelope` where it
// arrives, both with their names at the moment of the transfer. Like purchases
// and deposits, transfers are recorded and undone only through the routes in
// pb_hooks/family.pb.js, which change both balances in the same transaction.

migrate((app) => {
  const operations = app.findCollectionByNameOrId("operations");
  const envelopes = app.findCollectionByNameOrId("envelopes");
  operations.fields.getByName("type").values = ["purchase", "deposit", "transfer"];
  // Not cascading: an envelope that received a transfer is archived, never deleted.
  operations.fields.add(new RelationField({ name: "to_envelope", collectionId: envelopes.id, maxSelect: 1, cascadeDelete: false }));
  operations.fields.add(new TextField({ name: "to_envelope_name", max: 120 }));
  app.save(operations);
}, (app) => {
  const operations = app.findCollectionByNameOrId("operations");
  if (app.findRecordsByFilter("operations", "type = 'transfer'", "", 1, 0).length) {
    throw new Error("Есть переводы между конвертами: сначала отмените их");
  }
  operations.fields.removeByName("to_envelope");
  operations.fields.removeByName("to_envelope_name");
  operations.fields.getByName("type").values = ["purchase", "deposit"];
  app.save(operations);
});
