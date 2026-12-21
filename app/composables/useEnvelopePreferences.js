// Display settings stay in this browser, separately for each family and never in demo storage.
export function useEnvelopePreferences(household, section, valid, demo, notify) {
  const entries = ref([]);
  const key = computed(() => household.value?.id && `semeyny-byudzhet:${section}:${household.value.id}`);
  function read() {
    entries.value = [];
    if (demo || !key.value || !import.meta.client) return;
    try {
      const saved = JSON.parse(localStorage.getItem(key.value) || "[]");
      if (Array.isArray(saved)) entries.value = saved.filter(valid);
    } catch {
      notify("Не удалось загрузить настройки конвертов", "error");
    }
  }
  watch(key, read, { immediate: true });
  function sync(event) {
    if (event.key === key.value || event.key === null) read();
  }
  if (!demo && import.meta.client) {
    window.addEventListener("storage", sync);
    onScopeDispose(() => window.removeEventListener("storage", sync));
  }

  function save(next) {
    if (!key.value) return false;
    try {
      if (!demo) localStorage.setItem(key.value, JSON.stringify(next));
    } catch {
      notify("Не удалось сохранить настройки конвертов в этом браузере", "error");
      return false;
    }
    entries.value = next;
    return true;
  }
  return { entries, save };
}
