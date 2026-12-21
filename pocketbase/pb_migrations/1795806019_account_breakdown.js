/// <reference path="../pb_data/types.d.ts" />

const manualBreakdownRule = " && @request.body.manual_breakdown:isset = false";

migrate((app) => {
  const accounts = app.findCollectionByNameOrId("accounts");
  accounts.fields.add(new JSONField({ name: "manual_breakdown", maxSize: 65536 }));
  accounts.createRule += manualBreakdownRule;
  accounts.updateRule += manualBreakdownRule;
  app.save(accounts);
}, (app) => {
  const accounts = app.findCollectionByNameOrId("accounts");
  accounts.createRule = accounts.createRule.replace(manualBreakdownRule, "");
  accounts.updateRule = accounts.updateRule.replace(manualBreakdownRule, "");
  accounts.fields.removeByName("manual_breakdown");
  app.save(accounts);
});
