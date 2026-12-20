<script setup>
import { shortDate } from "~/utils/family";

const props = defineProps({ data: { type: Object, required: true } });
const emit = defineEmits(["close", "done", "open"]);
const budget = useFamilyBudget();
const { month, payday, date, nominalDate, goal, name, planned, undo } = props.data;
const receipt = computed(() => budget.getPaydayActual(month, payday));
const balance = computed(() => budget.getPaydayBalance(month, payday));
const target = computed(() => [...budget.goals, ...budget.closedGoals].find(item => item.id === goal));
const progress = computed(() => target.value ? budget.getPaydayGoalProgress(month, payday, target.value, planned) : { remaining: 0 });
const amount = computed(() => undo ? progress.value.marked?.amount || 0 : progress.value.remaining);
const busy = ref(false);
const enough = computed(() => amount.value <= Math.max(0, balance.value?.remaining || 0));
const canSubmit = computed(() => Boolean(receipt.value && amount.value > 0 && !busy.value && (undo || enough.value)));
const salaryDate = shortDate(nominalDate);

async function submit() {
  if (!canSubmit.value) return;
  busy.value = true;
  const done = undo
    ? await budget.undoPaydayGoalPlan(progress.value.marked.id, amount.value)
    : await budget.contributeIncomeToGoal({
      payday_actual: receipt.value.id, goal, amount: amount.value, plan_amount: progress.value.planAmount,
      ...(target.value?.schedule ? { expected: { updated: target.value.updated, saved: target.value.saved } } : {})
    });
  busy.value = false;
  if (done) emit("done", undo ? "Пополнение отменено" : "Цель пополнена");
}
</script>

<template>
  <MobileSheet
    :title="undo ? 'Отменить пополнение?' : `Перевести из зарплаты ${salaryDate}?`"
    :eyebrow="name"
    @close="$emit('close')"
  >
    <p v-if="!receipt" class="m-muted">Укажи, сколько пришло с этой выплаты, чтобы перевести деньги на цель.</p>
    <template v-else>
      <p v-if="amount">
        <template v-if="undo"><MobileMoney :value="amount" precise /> вернутся в свободный остаток выплаты от {{ salaryDate }}.</template>
        <template v-else><MobileMoney :value="amount" precise /> пополнят цель «{{ name }}» и спишутся из остатка выплаты.</template>
      </p>
      <p v-else class="m-muted">{{ undo ? 'Пополнение уже отменено.' : 'Взнос по плану уже отложен.' }}</p>
      <p v-if="!undo && !enough" class="m-hint--warn">Доступно <MobileMoney :value="Math.max(0, balance.remaining)" precise />.</p>
    </template>
    <template #footer>
      <button class="m-btn m-btn--ghost" type="button" :disabled="busy" @click="$emit('close')">Назад</button>
      <button v-if="!receipt" class="m-btn m-btn--primary" type="button" @click="$emit('open', 'payday-actual', { month, payday, date, goalTransfer: data })">
        Указать сумму выплаты
      </button>
      <button v-else class="m-btn m-btn--primary" type="button" :disabled="!canSubmit" @click="submit">
        {{ busy ? 'Сохраняю…' : undo ? 'Вернуть в выплату' : 'Перевести' }}
      </button>
    </template>
  </MobileSheet>
</template>
