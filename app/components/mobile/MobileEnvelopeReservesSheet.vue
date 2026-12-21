<script setup>
import { roundMoney } from "~/utils/budget";
import { fmt, parseAmount } from "~/utils/family";

const props = defineProps({ data: { type: Object, required: true } });
const emit = defineEmits(["close", "done"]);
const budget = useFamilyBudget();
const envelope = computed(() => budget.envelopeById[props.data.id]);
const original = budget.reserves[props.data.id];
const onHome = ref(original?.onHome ?? true);
const fields = ref((original?.items || []).map(item => ({
  key: item.id, name: item.name, amount: fmt(item.amount)
})));
function addRow() {
  fields.value.push({ key: crypto.randomUUID(), name: "", amount: "" });
}
if (!original) addRow();

const rows = computed(() => fields.value.map(item => ({
  id: item.key, name: item.name.trim(), amount: parseAmount(item.amount)
})));
const free = computed(() => roundMoney((envelope.value?.unassigned || 0) - rows.value.reduce((sum, row) => sum + row.amount, 0)));
const duplicate = computed(() => {
  const taken = new Set(["свободный остаток", ...(envelope.value?.purposes || []).map(row => row.name.toLowerCase())]);
  return rows.value.some(row => {
    const name = row.name.toLowerCase();
    if (taken.has(name)) return true;
    taken.add(name);
    return false;
  });
});
const changed = computed(() => JSON.stringify(budget.reserves[props.data.id]?.items) !== JSON.stringify(original?.items));
const ready = computed(() => envelope.value && !envelope.value.archived && free.value >= 0 && !duplicate.value && !changed.value &&
  fields.value.every(item => item.name.trim() && /^\d+([,.]\d{1,2})?$/.test(item.amount.replace(/\s/g, ""))));

function save() {
  if (ready.value && budget.saveReserves(props.data.id, rows.value, onHome.value)) emit("done", "Распределение сохранено");
}
</script>

<template>
  <MobileSheet title="Распределить остаток" :eyebrow="envelope?.name" @close="emit('close')">
    <div class="m-card-row m-breakdown-editor-total">
      <span>{{ envelope?.purposes.length ? 'Можно распределить' : 'В конверте' }}</span>
      <b><MobileMoney :value="envelope?.unassigned || 0" /></b>
    </div>
    <MobilePurposeFields :fields="fields" @add="addRow" @remove="fields.splice($event, 1)" />
    <p v-if="changed" class="m-hint m-hint--flush m-hint--warn">Назначения изменились. Откройте их заново.</p>
    <p v-else-if="duplicate" class="m-hint m-hint--flush m-hint--warn">Укажите разные названия для назначений.</p>
    <label class="m-switch-row">
      <span><b>Показывать остаток на главной</b><small>Отдельно от зарплаты</small></span>
      <input v-model="onHome" class="m-switch" type="checkbox">
    </label>
    <p class="m-hint m-hint--flush">Распределение видно только в этом браузере. Сумма в конверте и на счетах сохранится.</p>
    <template #footer>
      <div class="m-group-save">
        <div :class="{ 'm-hint--warn': free < 0 }" aria-live="polite">
          <span>{{ free < 0 ? 'Не хватает' : 'Свободный остаток' }}</span>
          <MobileMoney :value="Math.abs(free)" />
        </div>
        <button class="m-btn m-btn--primary" type="button" :disabled="!ready" @click="save">Сохранить распределение</button>
      </div>
    </template>
  </MobileSheet>
</template>
