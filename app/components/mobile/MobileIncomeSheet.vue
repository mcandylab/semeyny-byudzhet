<script setup>
import { dateKey } from "~/utils/budget";
import { fmtPrecise, monthInfo, parseAmount, paydayDates, shortDate, todayKey } from "~/utils/family";

const emit = defineEmits(["close", "open"]);
const budget = useFamilyBudget();
const mode = ref("salary");
const editing = ref("");
const source = ref("");
const sourceInput = ref(null);
const amountText = ref("");
const today = todayKey();
const date = ref(today);
const busy = ref(false);
const amount = computed(() => parseAmount(amountText.value));
const alreadyAllocated = computed(() => budget.otherIncome.find(item => item.id === editing.value)?.allocated || 0);
const canSave = computed(() => !busy.value && source.value.trim() && amount.value > 0 && amount.value <= 100000000
  && amount.value >= alreadyAllocated.value && date.value && date.value <= today);

const salaryMonth = computed(() => monthInfo(budget.month));
const payouts = computed(() => budget.calendarPaydays.map(pay => ({
  payday: pay.payday,
  month: pay.month,
  date: dateKey(pay.date),
  label: paydayDates(pay).date,
  expected: pay.salary,
  actual: budget.getPaydayActual(pay.month, pay.payday)
})));
const otherMonthKey = computed(() => (date.value || today).slice(0, 7));
const otherMonth = computed(() => monthInfo(otherMonthKey.value));
const otherEntries = computed(() => budget.otherIncome.filter(item => item.date.startsWith(otherMonthKey.value)));
const otherTotal = computed(() => otherEntries.value.reduce((total, item) => total + Math.round(item.amount * 100), 0) / 100);

function openPayday(pay) {
  emit("open", "payday-actual", { month: pay.month, payday: pay.payday, date: pay.date, expected: pay.expected });
}

function edit(item) {
  editing.value = item.id;
  source.value = item.source;
  amountText.value = fmtPrecise(item.amount);
  date.value = item.date;
  sourceInput.value?.focus();
}

function clearDraft() {
  editing.value = "";
  source.value = "";
  amountText.value = "";
}

async function save() {
  if (!canSave.value) return;
  busy.value = true;
  const done = await budget.saveOtherIncome({ id: editing.value, source: source.value, amount: amount.value, date: date.value });
  busy.value = false;
  if (done) {
    clearDraft();
    budget.notify("Доход сохранён");
  }
}
</script>

<template>
  <MobileSheet title="Добавить доход" tall @close="$emit('close')">
    <div class="m-segment" role="group" aria-label="Источник дохода">
      <button type="button" :disabled="busy" :aria-pressed="mode === 'salary'" :class="{ on: mode === 'salary' }" @click="mode = 'salary'">Зарплата</button>
      <button type="button" :disabled="busy" :aria-pressed="mode === 'other'" :class="{ on: mode === 'other' }" @click="mode = 'other'">Другой доход</button>
    </div>

    <section v-if="mode === 'salary'" aria-label="Выплаты за выбранный месяц">
      <h3 class="m-income-heading">{{ salaryMonth.title }} {{ salaryMonth.year }}</h3>
      <ul class="m-list m-list--card m-income-list">
        <li v-for="pay in payouts" :key="pay.payday">
          <button class="m-income-row" type="button" @click="openPayday(pay)">
            <span class="m-row-main">
              <span class="m-row-title">Выплата {{ pay.payday }}‑го</span>
              <span class="m-row-meta">{{ pay.label }}</span>
            </span>
            <span class="m-income-row-value">
              <b><MobileMoney :value="pay.actual?.received ?? pay.expected" precise /></b>
              <small>{{ pay.actual ? 'Получено' : 'По плану' }}</small>
            </span>
            <MobileIcon name="chevron-right" :size="16" />
          </button>
        </li>
      </ul>
    </section>

    <template v-else>
      <label class="m-field">
        <span class="m-field-label">Откуда пришли деньги</span>
        <input ref="sourceInput" v-model="source" class="m-input" maxlength="120" placeholder="Например, подработка" @keydown.enter="save">
      </label>
      <label class="m-field">
        <span class="m-field-label">Сколько пришло, ₽</span>
        <input v-model="amountText" class="m-input" inputmode="decimal" placeholder="0" @keydown.enter="save">
        <span v-if="alreadyAllocated" class="m-muted">Уже распределено <MobileMoney :value="alreadyAllocated" precise /></span>
      </label>
      <label class="m-field">
        <span class="m-field-label">Дата поступления</span>
        <input v-model="date" class="m-input" type="date" :max="today">
      </label>

      <section v-if="otherEntries.length" aria-label="Записанные доходы">
        <div class="m-income-heading m-income-heading--total">
          <h3>Другие доходы · {{ otherMonth.title.toLowerCase() }} {{ otherMonth.year }}</h3>
          <b><MobileMoney :value="otherTotal" precise /></b>
        </div>
        <ul class="m-list m-list--card m-income-list">
          <li v-for="item in otherEntries" :key="item.id">
            <button class="m-income-row" type="button" :disabled="busy" @click="edit(item)">
              <span class="m-row-main">
                <span class="m-row-title">{{ item.source }}</span>
                <span class="m-row-meta">
                  {{ shortDate(item.date) }}
                  <template v-if="item.allocated && item.remaining">· Осталось <MobileMoney :value="item.remaining" precise /></template>
                  <template v-else-if="item.allocated">· Распределено</template>
                </span>
              </span>
              <b><MobileMoney :value="item.amount" precise /></b>
              <MobileIcon name="edit" :size="16" />
            </button>
          </li>
        </ul>
      </section>
    </template>

    <template v-if="mode === 'other'" #footer>
      <button v-if="editing" class="m-btn m-btn--ghost" type="button" :disabled="busy" @click="clearDraft">Отмена</button>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSave" @click="save">{{ busy ? 'Сохраняю…' : 'Сохранить доход' }}</button>
    </template>
  </MobileSheet>
</template>
