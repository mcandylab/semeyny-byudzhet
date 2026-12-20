<script setup>
import { dayLabel, daysLabel, fmt, fmtPrecise, todayKey } from "~/utils/family";
import { moneyAccountOption } from "~/utils/money-accounts";
import MobileDestinationPicker from "./MobileDestinationPicker.vue";

const props = defineProps({ data: { type: Object, default: null } });
const emit = defineEmits(["close", "done", "open"]);

const DEFAULTS = {
  purchase: ["Продукты", "Кафе", "Аптека", "Бензин", "Подарок"],
  deposit: ["Пополнение", "С зарплаты", "Кэшбэк", "Возврат"],
  transfer: ["Перевод", "Остаток", "Не хватило"]
};
const TYPES = [
  { key: "purchase", label: "Покупка" },
  { key: "deposit", label: "Пополнение" },
  { key: "transfer", label: "Перевод" }
];
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "000", "0", "back"];

const budget = useFamilyBudget();
const type = ref(TYPES.some(item => item.key === props.data?.type) ? props.data.type : "purchase");
const deposit = computed(() => type.value === "deposit");
const transfer = computed(() => type.value === "transfer");
const digits = ref("");
const name = ref("");
const days = ref(1);
const date = ref(todayKey());
const busy = ref(false);

// The envelope passed in, else the last one used, else «Еда», else the first.
function initialEnvelope() {
  const ids = budget.envelopes.map(item => item.id);
  if (ids.includes(props.data?.envelope)) return props.data.envelope;
  const last = budget.operations.find(item => ids.includes(item.envelopeId));
  if (last) return last.envelopeId;
  return budget.envelopes.find(item => item.name.trim().toLowerCase() === "еда")?.id || ids[0] || "";
}
const envelopeId = ref(initialEnvelope());
const envelopeOptions = computed(() => budget.envelopes.map(item => ({ ...item, detail: `${fmtPrecise(item.amount)} ₽` })));
const envelope = computed(() => envelopeOptions.value.find(item => item.id === envelopeId.value));
const destinationId = ref("");
const targets = computed(() => [
  ...envelopeOptions.value.filter(item => item.id !== envelopeId.value).map(item => ({
    ...item, id: `envelope:${item.id}`, envelope: item.id, detail: `Конверт · ${item.detail}`
  })),
  ...budget.moneyAccounts.map(item => ({
    ...moneyAccountOption(item), id: `account:${item.id}`, account: item.id, detail: item.kind === "card" ? "Карта" : "Счёт"
  }))
]);
const destination = computed(() => targets.value.find(item => item.id === destinationId.value));

// Names used recently come first, then the usual ones.
const suggestions = computed(() => {
  const recent = budget.operations
    .filter(item => item.type === type.value && !(item.type === "deposit" && item.moneyAccountName))
    .map(item => item.name);
  return [...new Set([...recent, ...DEFAULTS[type.value]])].slice(0, 8);
});

function reset() {
  name.value = suggestions.value[0] || "";
  days.value = type.value === "purchase" ? 1 : 0;
}
reset();
watch(type, reset);

const amount = computed(() => Number(digits.value) || 0);
const shortage = computed(() => !deposit.value && envelope.value && amount.value > envelope.value.amount);
const canSubmit = computed(() => amount.value > 0 && envelope.value && (!transfer.value || destination.value) && !shortage.value && !busy.value);
const submitLabel = computed(() => {
  if (busy.value) return transfer.value ? "Перевожу…" : "Записываю…";
  if (transfer.value) return destination.value ? "Перевести" : "Выберите, куда перевести";
  return deposit.value ? "Пополнить конверт" : "Записать покупку";
});

function press(key) {
  if (key === "back") digits.value = digits.value.slice(0, -1);
  else if ((digits.value + key).length <= 9) digits.value = (digits.value + key).replace(/^0+/, "");
}

function openPicker(event) {
  try {
    event.target.showPicker?.();
  } catch {}
}

async function submit() {
  if (!canSubmit.value) return;
  busy.value = true;
  const from = envelope.value.name;
  const target = transfer.value ? destination.value : null;
  const done = await budget.recordOperation({
    type: target?.account ? "purchase" : type.value, envelope: envelopeId.value,
    toEnvelope: target?.envelope, toMoneyAccount: target?.account,
    name: name.value, amount: amount.value, days: days.value, date: date.value || todayKey()
  });
  busy.value = false;
  if (!done) return;
  const title = name.value.trim() || TYPES.find(item => item.key === type.value).label;
  if (target) emit("done", `${title}: ${fmt(amount.value)} ₽ из «${from}» → «${target.name}»`);
  else emit("done", deposit.value ? `${title}: +${fmt(amount.value)} ₽ в «${from}»` : `${title}: −${fmt(amount.value)} ₽ из «${from}»`);
}
</script>

<template>
  <MobileSheet title="Новая операция" tall @close="$emit('close')">
    <div class="m-segment">
      <button v-for="item in TYPES" :key="item.key" type="button" :class="{ on: type === item.key }" :aria-pressed="type === item.key" @click="type = item.key">{{ item.label }}</button>
    </div>

    <div class="m-amount" :class="{ 'm-amount--plus': deposit, 'm-amount--short': shortage }" aria-live="polite">
      <span v-if="!transfer" class="m-amount-sign">{{ deposit ? '+' : '−' }}</span>{{ fmt(amount) }}<span class="m-amount-cur">₽</span><i class="m-caret" aria-hidden="true" />
    </div>
    <p v-if="shortage" class="m-hint m-hint--flush m-hint--warn">В «{{ envelope.name }}» только {{ fmt(envelope.amount) }} ₽</p>

    <template v-if="budget.envelopes.length">
      <div class="m-suggest">
        <input v-model="name" class="m-chip m-chip-input" maxlength="200" :placeholder="type === 'purchase' ? 'Своё название' : DEFAULTS[type][0]" aria-label="Название операции">
        <button v-for="item in suggestions" :key="item" type="button" class="m-chip m-chip--button" :class="{ 'm-chip--on': name === item }" @click="name = item">{{ item }}</button>
      </div>

      <MobileDestinationPicker
        v-model="envelopeId"
        :label="deposit ? 'В конверт' : 'Из конверта'"
        list-label="Доступные конверты"
        placeholder="Выберите конверт"
        :options="envelopeOptions"
        :disabled="busy"
      />
      <MobileDestinationPicker
        v-if="transfer && targets.length"
        v-model="destinationId"
        label="Куда перевести"
        list-label="Конверты, карты и счета для перевода"
        placeholder="Выберите конверт, карту или счёт"
        :options="targets"
        :disabled="busy"
      />
      <p v-else-if="transfer" class="m-hint m-hint--flush">Для перевода нужен другой конверт, карта или счёт.</p>

      <div class="m-inline">
        <label class="m-mini m-mini--date">
          <MobileIcon name="calendar" :size="18" />{{ dayLabel(date || todayKey()) }}
          <input v-model="date" class="m-date-input" type="date" :max="todayKey()" aria-label="Дата операции" @click="openPicker">
        </label>
        <div v-if="type === 'purchase'" class="m-stepper" role="group" aria-label="На сколько дней покупка">
          <button type="button" aria-label="Меньше дней" :disabled="days <= 0" @click="days = Math.max(0, days - 1)"><MobileIcon name="minus" :size="16" /></button>
          <b>{{ days ? 'на ' + daysLabel(days) : 'без дней' }}</b>
          <button type="button" aria-label="Больше дней" @click="days += 1"><MobileIcon name="plus" :size="16" /></button>
        </div>
      </div>
    </template>
    <button v-else class="m-add-row" type="button" @click="emit('open', 'envelope', { isNew: true })">
      <MobileIcon name="plus" :size="20" />Создать конверт
    </button>

    <div class="m-keypad">
      <button v-for="key in KEYS" :key="key" type="button" class="m-key" :aria-label="key === 'back' ? 'Стереть' : undefined" @click="press(key)">
        <MobileIcon v-if="key === 'back'" name="backspace" :size="24" /><template v-else>{{ key }}</template>
      </button>
    </div>

    <template #footer>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSubmit" @click="submit">{{ submitLabel }}</button>
    </template>
  </MobileSheet>
</template>
