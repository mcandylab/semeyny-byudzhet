<script setup>
import { CATEGORY_META, plural } from "~/utils/family";

const props = defineProps({ data: { type: Object, default: null } });
const emit = defineEmits(["close", "done"]);
const budget = useFamilyBudget();
const group = budget.envelopeGroups.find(row => row.id === props.data?.id);
const name = ref(group?.name || "");
const category = ref(group?.category || "other");
const selected = ref([...(group?.members || [])]);
const busy = ref(false);
const choices = computed(() => {
  const used = new Set(budget.envelopeGroups.filter(row => row.id !== group?.id).flatMap(row => row.members));
  return budget.envelopes.filter(item => !used.has(item.id))
    .sort((a, b) => Number(!a.amount) - Number(!b.amount));
});
const included = computed(() => choices.value.filter(item => selected.value.includes(item.id)));
const total = computed(() => included.value.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100);
const duplicate = computed(() => budget.envelopeRows.some(row =>
  row.id !== group?.id && row.name.toLowerCase() === name.value.trim().toLowerCase()));
const ready = computed(() => !busy.value && name.value.trim() && !duplicate.value && included.value.length >= (group ? 1 : 2));

async function save() {
  if (!ready.value) return;
  busy.value = true;
  const saved = await budget.saveEnvelopeGroup({
    id: group?.id, updated: group?.updated, name: name.value, category: category.value, members: selected.value
  });
  busy.value = false;
  if (saved) emit("done", group ? "Состав конверта сохранён" : `Конверты объединены в «${name.value.trim()}»`);
}
async function separate() {
  busy.value = true;
  const separated = await budget.deleteEnvelopeGroup(group);
  busy.value = false;
  if (separated) emit("done", "Статьи снова показаны отдельными конвертами");
}
</script>

<template>
  <MobileSheet :title="group ? 'Настроить конверт' : 'Объединить конверты'" tall @close="emit('close')">
    <label class="m-field">
      <span class="m-field-label">Название конверта</span>
      <input v-model="name" class="m-input" maxlength="120" placeholder="Например, питомцы" @keydown.enter="save">
    </label>
    <p v-if="duplicate" class="m-hint m-hint--flush m-hint--warn">Такой конверт уже есть.</p>
    <div class="m-cat-scroll" role="group" aria-label="Категория конверта">
      <button v-for="(meta, key) in CATEGORY_META" :key="key" type="button" class="m-cat"
        :class="{ on: category === key }" :aria-pressed="category === key" :style="{ '--c': meta.color }" @click="category = key">
        <MobileIcon :name="meta.icon" :size="20" />{{ meta.label }}
      </button>
    </div>
    <div class="m-field">
      <span class="m-field-label">Какие конверты станут статьями</span>
      <p class="m-hint m-hint--flush">Так конверты увидит вся семья. Суммы и история сохранятся.</p>
      <ul class="m-list" aria-label="Статьи конверта">
        <li v-for="item in choices" :key="item.id">
          <label class="m-group-choice">
            <input v-model="selected" type="checkbox" :value="item.id" :aria-label="item.name">
            <span>{{ item.name }}</span>
            <MobileMoney :value="item.amount" />
          </label>
        </li>
      </ul>
    </div>
    <button v-if="group" type="button" class="m-text-btn" :disabled="busy" @click="separate">
      <MobileIcon name="undo" :size="18" />Разъединить конверты
    </button>
    <template #footer>
      <div class="m-group-save">
        <div><span>{{ plural(included.length, ['статья', 'статьи', 'статей']) }}</span><MobileMoney :value="total" /></div>
        <button class="m-btn m-btn--primary" type="button" :disabled="!ready" @click="save">
          {{ group ? 'Сохранить' : 'Объединить' }}
        </button>
      </div>
    </template>
  </MobileSheet>
</template>
