<script setup>
import { balanceOption, fmt, parseAmount, todayKey } from "~/utils/family";
import MobileDestinationPicker from "./MobileDestinationPicker.vue";

const props = defineProps({ data: { type: Object, required: true } });
const emit = defineEmits(["close", "done", "open"]);
const budget = useFamilyBudget();
const payday = props.data.payday;
const actual = computed(() => payday ? budget.getPaydayActual(props.data.month, payday) : null);
const income = computed(() => budget.otherIncome.find(item => item.id === props.data.incomeId));
const remaining = computed(() => payday ? budget.getPaydayBalance(props.data.month, payday)?.remaining : income.value?.remaining);
const modes = {
  envelope: { title: "В конверт", label: "Конверт", list: "Доступные конверты", placeholder: "Выберите конверт", add: "Создать конверт" },
  goal: { title: "На цель", label: "Цель", list: "Доступные цели", placeholder: "Выберите цель", add: "Создать цель" }
};
const destinationType = ref(budget.envelopes.length || !budget.goals.length ? "envelope" : "goal");
const destination = ref("");
// Money in an envelope always lies on some account.
const storageAccount = ref(budget.accounts[0]?.id || "");
const amountText = ref("");
const purposeName = ref("");
const saving = ref(false);
const toGoal = computed(() => destinationType.value === "goal");
const mode = computed(() => modes[destinationType.value]);
const accountOptions = computed(() => budget.accounts.map(balanceOption));
const destinations = computed(() => {
  if (toGoal.value) return budget.goals.map(goal => ({ id: goal.id, name: goal.name, icon: "target" }));
  return budget.envelopeOptions;
});
const amount = computed(() => parseAmount(amountText.value));
const canSubmit = computed(() => !saving.value && amount.value > 0 && amount.value <= (remaining.value || 0)
  && destinations.value.some(item => item.id === destination.value)
  && (toGoal.value || accountOptions.value.some(item => item.id === storageAccount.value)));

function switchDestination(type) {
  if (destinationType.value === type) return;
  destinationType.value = type;
  destination.value = "";
}

async function submit() {
  if (!canSubmit.value) return;
  saving.value = true;
  const paydayId = actual.value?.id;
  const incomeId = income.value?.id;
  let saved;
  if (toGoal.value) {
    saved = await budget.contributeIncomeToGoal({
      income: incomeId, payday_actual: paydayId, goal: destination.value, amount: amount.value
    });
  } else {
    saved = await budget.recordOperation({
      type: "deposit", amount: amount.value, date: todayKey(), envelope: destination.value, account: storageAccount.value,
      otherIncome: incomeId, paydayActual: paydayId, purposeName: purposeName.value
    });
  }
  saving.value = false;
  if (saved) emit("done", toGoal.value ? "Цель пополнена" : "Конверт пополнен");
}
</script>

<template>
  <MobileSheet :title="payday ? 'Распределить выплату' : 'Распределить доход'" :eyebrow="payday ? `Выплата ${payday}-го` : income?.source" @close="$emit('close')">
    <template v-if="actual || income">
      <div class="m-income-allocation-available">
        <span>Доступно <b><MobileMoney :value="Math.max(0, remaining)" /></b></span>
        <button class="m-text-btn" type="button" :disabled="remaining <= 0 || saving" @click="amountText = fmt(remaining)">Весь остаток</button>
      </div>
      <div class="m-segment" role="group" aria-label="Куда распределить доход">
        <button
          v-for="(item, key) in modes"
          :key="key"
          type="button"
          :disabled="saving"
          :aria-pressed="destinationType === key"
          :class="{ on: destinationType === key }"
          @click="switchDestination(key)"
        >{{ item.title }}</button>
      </div>
      <MobileDestinationPicker
        v-if="destinations.length"
        :key="destinationType"
        v-model="destination"
        :label="mode.label"
        :list-label="mode.list"
        :placeholder="mode.placeholder"
        :options="destinations"
        :disabled="saving"
      />
      <button v-else class="m-add-row" type="button" @click="emit('open', destinationType, { isNew: true })">
        <MobileIcon name="plus" :size="20" />{{ mode.add }}
      </button>
      <template v-if="!toGoal && destinations.length">
        <MobileDestinationPicker
          v-if="accountOptions.length > 1"
          v-model="storageAccount"
          label="Где будут лежать деньги"
          list-label="Карты и счета для конверта"
          placeholder="Выберите карту или счёт"
          :options="accountOptions"
          :disabled="saving"
        />
        <button v-else-if="!accountOptions.length" class="m-add-row" type="button" :disabled="saving" @click="emit('open', 'money-account', { isNew: true })">
          <MobileIcon name="plus" :size="20" />Добавить карту или счёт
        </button>
        <label v-if="budget.envelopePurposesAvailable" class="m-field">
          <span class="m-field-label">На что откладываете</span>
          <input v-model="purposeName" class="m-input" maxlength="120" placeholder="Например, платёж за телефон" :disabled="saving">
        </label>
      </template>
      <label class="m-field">
        <span class="m-field-label">Сумма перевода, ₽</span>
        <input v-model="amountText" class="m-input" inputmode="decimal" placeholder="0" :disabled="saving" @keydown.enter="submit">
        <span v-if="amount > Math.max(0, remaining)" class="m-hint--warn">Сумма больше доступного остатка</span>
      </label>
    </template>
    <template #footer>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSubmit" @click="submit">
        {{ saving ? 'Записываю…' : toGoal ? 'Пополнить цель' : 'Пополнить конверт' }}
      </button>
    </template>
  </MobileSheet>
</template>
