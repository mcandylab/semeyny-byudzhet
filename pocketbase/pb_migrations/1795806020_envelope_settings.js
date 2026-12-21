/// <reference path="../pb_data/types.d.ts" />

// How the family arranges its envelopes. None of this moves money:
//
//   envelope_groups          several envelopes shown as one, with its articles
//   envelopes.reserve_plan   { on_home, items: [{ id, name, amount }] }: what the
//                            unassigned money of an envelope is set aside for.
//                            `amount` is the full sum; purchases that name the item
//                            in operations.reserve tell how much of it is spent
//   envelopes.account_only   { name, amount } of an envelope left out of the list;
//                            it is back as soon as its name or balance changes
//
// They are written only by the routes in pb_hooks/family.pb.js, which refuse
// changes made over somebody else's.

const routeOnly = " && @request.body.reserve_plan:isset = false && @request.body.account_only:isset = false";

migrate((app) => {
  const sameHousehold = "@request.auth.id != '' && household = @request.auth.household";
  const envelopes = app.findCollectionByNameOrId("envelopes");
  envelopes.fields.add(new JSONField({ name: "reserve_plan", maxSize: 65536 }));
  envelopes.fields.add(new JSONField({ name: "account_only", maxSize: 2048 }));
  envelopes.createRule += routeOnly;
  envelopes.updateRule += routeOnly;
  app.save(envelopes);

  const operations = app.findCollectionByNameOrId("operations");
  operations.fields.add(new TextField({ name: "reserve", max: 60 }));
  app.save(operations);

  app.save(new Collection({
    type: "base",
    name: "envelope_groups",
    listRule: sameHousehold,
    viewRule: sameHousehold,
    deleteRule: sameHousehold,
    fields: [
      { name: "household", type: "relation", required: true, collectionId: app.findCollectionByNameOrId("households").id, maxSelect: 1, cascadeDelete: true },
      { name: "name", type: "text", required: true, max: 120 },
      { name: "category", type: "relation", collectionId: app.findCollectionByNameOrId("categories").id, maxSelect: 1 },
      { name: "members", type: "relation", collectionId: envelopes.id, maxSelect: 200 },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true }
    ],
    indexes: ["CREATE INDEX `idx_envelope_groups_household` ON `envelope_groups` (`household`)"]
  }));
}, (app) => {
  app.delete(app.findCollectionByNameOrId("envelope_groups"));

  const operations = app.findCollectionByNameOrId("operations");
  operations.fields.removeByName("reserve");
  app.save(operations);

  const envelopes = app.findCollectionByNameOrId("envelopes");
  envelopes.createRule = envelopes.createRule.replace(routeOnly, "");
  envelopes.updateRule = envelopes.updateRule.replace(routeOnly, "");
  envelopes.fields.removeByName("reserve_plan");
  envelopes.fields.removeByName("account_only");
  app.save(envelopes);
});
