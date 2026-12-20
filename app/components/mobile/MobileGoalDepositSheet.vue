<script setup>
import { fmtPrecise, longDate, shortDate } from "~/utils/family";
import MobileDestinationPicker from "./MobileDestinationPicker.vue";

const props = defineProps({ goalId: { type: String, required: true }, entryId: { type: String, required: true } });
const emit = defineEmits(["close", "done"]);
const budget = useFamilyBudget();
const target = computed(() => budget.goals.find(item => item.id === props.goalId));
const index = computed(() => target.value?.schedule?.findIndex(item => item.id === props.entryId) ?? -1);
const entry = computed(() => target.value?.schedule?.[index.value]);
const amount = computed(() => {
  if (!entry.value) return 0;
  const { paid } = budget.getGoalScheduleProgress(target.value.schedule, target.value)[index.value];
  return Math.max(0, Math.round((entry.value.amount - paid) * 100) / 100);
});
const options = computed(() => budget.goalFundingSources.map(item => ({
  ...item,
  id: `${item.kind}:${item.id}`,
  sourceId: item.id,
  name: item.kind === "payday" ? `Выплата ${shortDate(item.date)}` : item.name,
  detail: `${item.kind === "income" ? shortDate(item.date) + " · " : ""}Доступно ${fmtPrecise(item.remaining)} ₽`,
  icon: item.kind === "payday" ? "calendar" : "wallet"
})));
const sourceId = ref("");
const selected = computed(() => options.value.find(item => item.id === sourceId.value));
const saving = ref(false);
const canSubmit = computed(() => !saving.value && amount.value > 0 && selected.value?.remaining >= amount.value);

async function submit() {
  if (!canSubmit.value) return;
  saving.value = true;
  const source = selected.value;
  const done = await budget.contributeIncomeToGoal({
    goal: target.value.id, schedule_entry: entry.value.id, amount: amount.value,
    expected: { updated: target.value.updated, saved: target.value.saved },
    ...(source.kind === "payday" ? { payday_actual: source.sourceId } : { income: source.sourceId })
  });
  saving.value = false;
  if (done) emit("done");
}
</script>

<template>
  <MobileSheet title="Отложить на цель" :eyebrow="entry && `Взнос на ${longDate(entry.date)}`" @close="$emit('close')" @keydown.esc.stop="$emit('close')">
    <template v-if="amount">
      <p><b><MobileMoney :value="amount" precise /></b> на цель «{{ target.name }}».</p>
      <MobileDestinationPicker
        v-if="options.length"
        v-model="sourceId"
        label="Откуда взять деньги"
        list-label="Доступные выплаты и доходы"
        placeholder="Выберите выплату или доход"
        :options="options"
        :disabled="saving"
      />
      <p v-else class="m-muted">В выплатах и других доходах пока нет свободного остатка.</p>
      <p v-if="selected && selected.remaining < amount" class="m-hint--warn">В выбранном источнике не хватает денег на этот взнос.</p>
    </template>
    <p v-else class="m-muted">{{ entry ? 'Этот взнос уже отложен.' : 'Взнос больше недоступен.' }}</p>
    <template #footer>
      <button class="m-btn m-btn--ghost" type="button" :disabled="saving" @click="$emit('close')">Назад</button>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSubmit" @click="submit">{{ saving ? 'Сохраняю…' : 'Отложить' }}</button>
    </template>
  </MobileSheet>
</template>
