import { balanceOption, categoryMeta } from "./family.js";

// A group owns no money. Its articles keep the original envelope IDs, so
// editing, moving money and undoing an operation still use the same records.
export function groupEnvelopeRows(envelopes, groups) {
  if (!groups.length) return envelopes;
  const byId = new Map(envelopes.map(item => [item.id, item]));
  const taken = new Set();
  const anchors = new Map();
  for (const group of groups) {
    const articles = [];
    for (const id of group.members) {
      if (!byId.has(id) || taken.has(id)) continue;
      articles.push(byId.get(id));
      taken.add(id);
    }
    if (!articles.length) continue;
    // Reordering uses a real row in the same zero/nonzero section.
    const anchor = articles.find(item => item.amount > 0) || articles[0];
    const { icon, color } = categoryMeta(group.category);
    anchors.set(anchor.id, {
      id: group.id, anchorId: anchor.id, name: group.name, category: group.category, icon, color, articles,
      amount: articles.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100
    });
  }
  return envelopes.filter(item => !taken.has(item.id) || anchors.has(item.id))
    .map(item => anchors.get(item.id) || item);
}

export function envelopeOptions(rows) {
  return rows.flatMap(row => row.articles
    ? row.articles.map(item => balanceOption({ ...item, label: row.name + " · " + item.name }))
    : [balanceOption(row)]);
}
