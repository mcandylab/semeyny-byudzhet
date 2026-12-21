import { envelopeOptions, groupEnvelopeRows } from "~/utils/envelope-groups";

// Display preferences are isolated by household. Demo groups live only in memory.
export function useEnvelopeGroups(household, envelopes, demo, notify) {
  const { entries: groups, save: persist } = useEnvelopePreferences(household, "envelope-groups",
    group => group?.id && typeof group.name === "string" && Array.isArray(group.members), demo, notify);
  const rows = computed(() => groupEnvelopeRows(envelopes.value, groups.value));
  const options = computed(() => envelopeOptions(rows.value));

  function save({ id, name, category, members }, remove = false) {
    const next = groups.value.filter(group => group.id !== id);
    if (!remove) {
      const ids = [...new Set(members)];
      if (!ids.length || !name.trim()) return false;
      if (next.some(group => group.members.some(member => ids.includes(member)))) {
        notify("Одна из статей уже входит в другой конверт", "error");
        return false;
      }
      next.push({ id: id || "group-" + crypto.randomUUID(), name: name.trim(), category, members: ids });
    }
    return persist(next);
  }

  return { envelopeGroups: groups, envelopeRows: rows, envelopeOptions: options, saveEnvelopeGroup: save };
}
