<script setup>
import { fmtPrecise, parseAmount, todayKey } from "~/utils/family";
import { moneyAccountOption } from "~/utils/money-accounts";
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
  goal: { title: "На цель", label: "Цель", list: "Доступные цели", placeholder: "Выберите цель", add: "Создать цель" },
  "money-account": { title: "На счёт", label: "Карта или счёт", list: "Доступные карты и счета", placeholder: "Выберите карту или счёт", add: "Добавить карту или счёт" }
};
const destinationType = ref(budget.envelopes.length ? "envelope" : budget.goals.length ? "goal" : "money-account");
const destination = ref("");
const storageAccount = ref("");
const amountText = ref("");
const saving = ref(false);
const toGoal = computed(() => destinationType.value === "goal");
const mode = computed(() => modes[destinationType.value]);
const accountOptions = computed(() => budget.moneyAccounts.map(moneyAccountOption));
const storageOptions = computed(() => [
  ...accountOptions.value,
  { id: "", name: "Без привязки к счёту", icon: "wallet" }
]);
const destinations = computed(() => {
  if (toGoal.value) return budget.goals.map(goal => ({ id: goal.id, name: goal.name, icon: "target" }));
  if (destinationType.value === "money-account") return accountOptions.value;
  return budget.envelopes;
});
const amount = computed(() => parseAmount(amountText.value));
const canSubmit = computed(() => !saving.value && amount.value > 0 && amount.value <= (remaining.value || 0)
  && destinations.value.some(item => item.id === destination.value)
  && (destinationType.value !== "envelope" || storageOptions.value.some(item => item.id === storageAccount.value)));

function switchDestination(type) {
  if (destinationType.value === type) return;
  destinationType.value = type;
  destination.value = "";
}

async function submit() {
  if (!canSubmit.value) return;
  saving.value = true;
  const data = { type: "deposit", amount: amount.value, date: todayKey() };
  const paydayId = actual.value?.id;
  const incomeId = income.value?.id;
  let saved;
  if (toGoal.value) {
    saved = await budget.contributeIncomeToGoal({
      income: incomeId, payday_actual: paydayId, goal: destination.value, amount: amount.value
    });
  } else if (destinationType.value === "money-account") {
    saved = await budget.recordAccountOperation({ ...data, account: destination.value, other_income: incomeId, payday_actual: paydayId });
  } else {
    saved = await budget.recordOperation({
      ...data, envelope: destination.value, otherIncome: incomeId, paydayActual: paydayId, moneyAccount: storageAccount.value
    });
  }
  saving.value = false;
  if (saved) emit("done", toGoal.value ? "Цель пополнена" : "Перевод записан");
}
</script>

<template>
  <MobileSheet :title="payday ? 'Распределить выплату' : 'Распределить доход'" :eyebrow="payday ? `Выплата ${payday}-го` : income?.source" @close="$emit('close')">
    <template v-if="actual || income">
      <div class="m-income-allocation-available">
        <span>Доступно <b><MobileMoney :value="Math.max(0, remaining)" precise /></b></span>
        <button class="m-text-btn" type="button" :disabled="remaining <= 0 || saving" @click="amountText = fmtPrecise(remaining)">Весь остаток</button>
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
      <template v-if="destinationType === 'envelope' && destinations.length">
        <MobileDestinationPicker
          v-if="accountOptions.length"
          v-model="storageAccount"
          label="Где будут лежать деньги"
          list-label="Карты и счета для конверта"
          placeholder="Выберите карту или счёт"
          :options="storageOptions"
          :disabled="saving"
        />
        <button v-else class="m-add-row" type="button" :disabled="saving" @click="emit('open', 'money-account', { isNew: true })">
          <MobileIcon name="plus" :size="20" />Добавить карту или счёт
        </button>
      </template>
      <label class="m-field">
        <span class="m-field-label">Сумма перевода, ₽</span>
        <input v-model="amountText" class="m-input" inputmode="decimal" placeholder="0" :disabled="saving" @keydown.enter="submit">
        <span v-if="amount > Math.max(0, remaining)" class="m-hint--warn">Сумма больше доступного остатка</span>
      </label>
    </template>
    <template #footer>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSubmit" @click="submit">
        {{ saving ? 'Записываю…' : toGoal ? 'Пополнить цель' : 'Перевести' }}
      </button>
    </template>
  </MobileSheet>
</template>
