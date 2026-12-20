<script setup>
import { dateKey } from "~/utils/budget";
import { fmtPrecise, longDate, parseAmount, shortDate } from "~/utils/family";

const props = defineProps({ data: { type: Object, required: true } });
const emit = defineEmits(["close", "done"]);
const budget = useFamilyBudget();
const { month, payday, date } = props.data;
const nextDate = dateKey(budget.paydayAt(date).next);
const actual = budget.getPaydayActual(month, payday);
const received = ref(actual ? fmtPrecise(actual.received) : props.data.expected > 0 ? fmtPrecise(props.data.expected) : "");
const goals = ref(actual?.goals_allocated ? fmtPrecise(actual.goals_allocated) : "");
const selected = ref(budget.operations.filter(item => actual && item.paydayActualId === actual.id && !item.paydayDeposit).map(item => item.id));
const showOther = ref(false);
const busy = ref(false);

const candidates = computed(() => budget.operations.filter(item =>
  item.type === "deposit" && !item.otherIncomeId && !item.paydayDeposit && (!item.paydayActualId || item.paydayActualId === actual?.id)
));
const inPeriod = item => item.date >= date && item.date < nextDate;
const otherAvailable = computed(() => candidates.value.some(item => !inPeriod(item) && !selected.value.includes(item.id)));
const visible = computed(() => candidates.value.filter(item => showOther.value || inPeriod(item) || selected.value.includes(item.id)));

const validAmount = value => /^\d+(?:[,.]\d{1,2})?$/.test(value.replace(/\s/g, "")) && parseAmount(value) <= 100000000;
const canSave = computed(() => !busy.value && validAmount(received.value) && (!goals.value.trim() || validAmount(goals.value)));

async function submit() {
  if (!canSave.value) return;
  busy.value = true;
  const done = await budget.savePaydayActual({
    month, payday: String(payday), received: parseAmount(received.value),
    goalsAllocated: parseAmount(goals.value), depositIds: selected.value, updated: actual?.updated || ""
  });
  busy.value = false;
  if (done) emit("done", "Выплата сохранена");
}
</script>

<template>
  <MobileSheet title="Фактическая выплата" :eyebrow="longDate(date)" tall @close="$emit('close')">
    <label class="m-field">
      <span class="m-field-label">Сколько пришло, ₽</span>
      <input v-model="received" class="m-input" inputmode="decimal" placeholder="0" @keydown.enter="submit">
      <span v-if="props.data.expected > 0" class="m-muted">По плану <MobileMoney :value="props.data.expected" precise /></span>
    </label>
    <label class="m-field">
      <span class="m-field-label">Отложено на цели вручную, ₽</span>
      <input v-model="goals" class="m-input" inputmode="decimal" placeholder="0" @keydown.enter="submit">
    </label>
    <fieldset v-if="candidates.length" class="m-actual-deposits">
      <legend>Ранее записанные пополнения</legend>
      <p class="m-muted">Отметьте пополнения из этой выплаты, которые ещё не учтены в оплаченных расходах или сумме на цели.</p>
      <label v-for="item in visible" :key="item.id" class="m-actual-deposit">
        <input v-model="selected" type="checkbox" :value="item.id">
        <span><b>{{ item.envelope }}</b><small>{{ shortDate(item.date) }} · {{ item.name }}</small></span>
        <MobileMoney :value="item.amount" precise />
      </label>
      <button v-if="otherAvailable || showOther" class="m-text-btn" type="button" :aria-expanded="showOther" @click="showOther = !showOther">
        {{ showOther ? 'Скрыть другие пополнения' : 'Показать другие пополнения' }}
      </button>
    </fieldset>
    <template #footer>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSave" @click="submit">{{ busy ? 'Сохраняю…' : 'Сохранить выплату' }}</button>
    </template>
  </MobileSheet>
</template>
