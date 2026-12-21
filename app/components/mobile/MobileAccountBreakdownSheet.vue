<script setup>
import { roundMoney } from "~/utils/budget";
import { fmt, parseAmount } from "~/utils/family";

const props = defineProps({ data: { type: Object, required: true } });
const emit = defineEmits(["close", "done"]);
const budget = useFamilyBudget();
const account = computed(() => budget.accountById[props.data.id]);
const updated = account.value.updated;
const busy = ref(false);
let nextRow = 0;
const fields = ref(budget.accountBreakdowns[props.data.id].items.map(item => ({
  key: nextRow++, name: item.name, amount: fmt(item.amount)
})));

function addRow() {
  fields.value.push({ key: nextRow++, name: "", amount: "" });
}
if (!fields.value.length) addRow();

const items = computed(() => fields.value.filter(item => item.name.trim() || item.amount.trim()).map(item => ({
  name: item.name.trim(), amount: parseAmount(item.amount)
})));
const used = computed(() => roundMoney(items.value.reduce((sum, item) => sum + item.amount, 0)));
const remainder = computed(() => roundMoney((account.value?.amount || 0) - used.value));
const canSave = computed(() => !busy.value && remainder.value >= 0 && items.value.length <= 80 && items.value.every(item => item.name && item.amount > 0));

async function save(reset = false) {
  if (busy.value || (!reset && !canSave.value)) return;
  busy.value = true;
  const saved = await budget.saveAccountBreakdown(props.data.id, { updated, items: items.value, reset });
  busy.value = false;
  if (saved) emit("done", reset ? "Ручные назначения сброшены" : "Назначения сохранены");
}
</script>

<template>
  <MobileSheet title="На что лежат деньги" :eyebrow="account?.label" @close="$emit('close')">
    <div class="m-card-row m-breakdown-editor-total">
      <span>На счёте</span><b><MobileMoney :value="account?.amount || 0" /></b>
    </div>
    <MobilePurposeFields :fields="fields" :busy="busy" @add="addRow" @remove="fields.splice($event, 1)" />
    <p v-if="remainder < 0" class="m-hint m-hint--flush m-hint--warn">Сумма назначений больше остатка на счёте.</p>
    <p v-else-if="remainder > 0" class="m-hint m-hint--flush">Без назначения — <MobileMoney :value="remainder" /></p>
    <button v-if="account?.manualBreakdown" class="m-text-btn" type="button" :disabled="busy" @click="save(true)">Сбросить ручные назначения</button>
    <template #footer>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSave" @click="save()">{{ busy ? 'Сохраняю…' : 'Сохранить' }}</button>
    </template>
  </MobileSheet>
</template>
