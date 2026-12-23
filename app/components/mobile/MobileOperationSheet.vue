<script setup>
import { balanceOption, dayLabel, daysLabel, fmt, todayKey } from "~/utils/family";
import { purchaseSources } from "~/utils/account-breakdown";
import MobileDestinationPicker from "./MobileDestinationPicker.vue";

const props = defineProps({ data: { type: Object, default: null } });
const emit = defineEmits(["close", "done", "open"]);

const DEFAULTS = {
  purchase: ["Продукты", "Кафе", "Аптека", "Бензин", "Подарок"],
  deposit: ["Пополнение", "С зарплаты", "Кэшбэк", "Возврат"],
  transfer: ["Перевод", "Остаток", "Не хватило"],
  account_transfer: ["Перевод между счетами", "Снял наличные", "Положил на карту"]
};
const TYPES = [
  { key: "purchase", label: "Покупка" },
  { key: "deposit", label: "Пополнение" },
  { key: "transfer", label: "Перевод" }
];
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ",", "0", "back"];
const KEY_LABELS = { ",": "Запятая", back: "Стереть" };

const budget = useFamilyBudget();
const free = Boolean(props.data?.free);
const fixedEnvelope = Boolean(props.data?.envelope);
const fromAccount = Boolean(props.data?.account && !fixedEnvelope);
const initialType = props.data?.type === "account_transfer" ? "transfer" : props.data?.type;
const actions = fixedEnvelope ? [
  { key: "purchase", label: "Потратить" },
  { key: "deposit", label: "Пополнить" },
  { key: "transfer", label: "Перевести" }
] : TYPES;
const type = ref(TYPES.some(item => item.key === initialType) ? initialType : "purchase");
// A transfer moves money between envelopes (accounts stay) or between accounts (envelopes stay).
const transferBetween = ref(props.data?.type === "account_transfer" ? "accounts" : "envelopes");
// The operation type for the server: purchase, deposit, transfer or account_transfer.
const kind = computed(() => (type.value === "transfer" && transferBetween.value === "accounts" ? "account_transfer" : type.value));
const deposit = computed(() => kind.value === "deposit");
const envelopeDeposit = computed(() => fixedEnvelope && deposit.value);
const buying = computed(() => kind.value === "purchase");
const transfer = computed(() => kind.value === "transfer");
const spending = computed(() => buying.value || transfer.value);
const accountTransfer = computed(() => kind.value === "account_transfer");
const usesEnvelope = computed(() => !accountTransfer.value);
// A deposit goes to the envelope. Never reuse a prefilled expense or its reserve.
const fromPurpose = computed(() => spending.value && Boolean(props.data?.purposeDeposit || props.data?.reserveId));
const enteredAmount = ref("");
const depositAmount = ref("");
const digits = computed({
  get: () => envelopeDeposit.value ? depositAmount.value : enteredAmount.value,
  set(value) {
    if (envelopeDeposit.value) depositAmount.value = value;
    else enteredAmount.value = value;
  }
});
const name = ref("");
const purposeName = ref("");
const purposeDeposit = ref(props.data?.purposeDeposit || "");
const days = ref(1);
const date = ref(todayKey());
const busy = ref(false);

// The envelope passed in, else the last one used, else «Еда», else the first.
function initialEnvelope() {
  if (fixedEnvelope) return props.data.envelope;
  const ids = budget.envelopes.map(item => item.id);
  const last = budget.operations.find(item => ids.includes(item.envelopeId));
  if (last) return last.envelopeId;
  return budget.envelopes.find(item => item.name.trim().toLowerCase() === "еда")?.id || ids[0] || "";
}
// The account passed in, else the one of the last purchase or deposit, else the first.
function initialAccount() {
  const ids = budget.accounts.map(item => item.id);
  if (ids.includes(props.data?.account)) return props.data.account;
  const last = budget.operations.find(item => (item.type === "purchase" || item.type === "deposit") && ids.includes(item.accountId));
  return last?.accountId || ids[0] || "";
}
const envelopeId = ref(initialEnvelope());
const envelope = computed(() => budget.envelopeById[envelopeId.value]);
const envelopeOptions = computed(() => budget.envelopeOptions);
const plan = computed(() => budget.reserves[envelopeId.value]);
const available = computed(() => plan.value?.free ?? envelope.value?.unassigned ?? 0);
const onlyPurpose = computed(() => !available.value && envelope.value?.purposes.length === 1 && !free && !props.data?.reserveId);
const purpose = computed(() => {
  if (!spending.value) return null;
  if (props.data?.reserveId) return plan.value?.items.find(row => row.id === props.data.reserveId);
  if (onlyPurpose.value && !purposeDeposit.value) return envelope.value.purposes[0];
  return envelope.value?.purposes.find(item => item.id === purposeDeposit.value);
});
const purposeOptions = computed(() => [
  ...(available.value ? [balanceOption({ id: "", name: plan.value ? "Свободный остаток" : "Без назначения", amount: available.value, icon: "wallet" })] : []),
  ...envelope.value.purposes.map(item => balanceOption({ ...item, icon: "target" }))
]);
watch(envelopeId, () => { purposeDeposit.value = ""; });
// Where a transfer goes: picked by hand, never where the money leaves.
const toEnvelopeId = ref("");
const toEnvelope = computed(() => (toEnvelopeId.value !== envelopeId.value ? budget.envelopeById[toEnvelopeId.value] : null));
const targets = computed(() => envelopeOptions.value.filter(item => item.id !== envelopeId.value));
// Keep deposits and account transfers independent of the purchase source.
const defaultAccountId = ref(fixedEnvelope ? props.data?.account || "" : initialAccount());
const sources = computed(() => purchaseSources(budget.accounts, budget.accountBreakdowns, envelope.value, purpose.value));
const pickedAccountId = ref("");
const changingAccount = ref(false);
watch([envelopeId, purposeDeposit], () => {
  pickedAccountId.value = "";
  changingAccount.value = false;
});
const accountId = computed({
  get() {
    if (envelopeDeposit.value) return defaultAccountId.value || sources.value.suggestedId;
    if (!buying.value) return defaultAccountId.value;
    const selected = pickedAccountId.value || props.data?.account;
    if (selected && (fromAccount || !sources.value.shares.length || sources.value.shares.some(row => row.account.id === selected))) {
      return selected;
    }
    return sources.value.suggestedId;
  },
  set(id) {
    if (buying.value) pickedAccountId.value = id;
    else defaultAccountId.value = id;
    changingAccount.value = false;
  }
});
const account = computed(() => budget.accounts.find(item => item.id === accountId.value));
const accountOptions = computed(() => budget.accounts.map(balanceOption));
const sourceOptions = computed(() => {
  if (!buying.value || !sources.value.shares.length || fromAccount) return accountOptions.value;
  return sources.value.shares.map(({ account, amount }) => balanceOption({ ...account, amount }));
});
const toAccountId = ref("");
const toAccount = computed(() => (toAccountId.value !== accountId.value ? budget.accountById[toAccountId.value] : null));
const accountTargets = computed(() => accountOptions.value.filter(item => item.id !== accountId.value));
const pickAccount = computed(() => {
  if (transfer.value) return false;
  if (!buying.value) return accountTransfer.value || budget.accounts.length > 1;
  return !account.value || changingAccount.value || (fromAccount && budget.accounts.length > 1);
});

// Names used recently come first, then the usual ones.
const suggestions = computed(() => {
  // Deposits handed out from an income are named after it, not by hand.
  const recent = budget.operations
    .filter(item => item.type === kind.value && !item.otherIncomeId && !item.paydayDeposit)
    .map(item => item.name);
  return [...new Set([...recent, ...DEFAULTS[kind.value]])].slice(0, 8);
});

function reset() {
  if (fromPurpose.value && purpose.value) name.value = purpose.value.name;
  else if (fixedEnvelope) name.value = buying.value ? "" : DEFAULTS[kind.value][0];
  else name.value = suggestions.value[0] || "";
  days.value = buying.value && !fromPurpose.value ? 1 : 0;
}
reset();
watch(kind, reset);
if (fromPurpose.value && purpose.value) {
  digits.value = String(purpose.value.amount).replace(".", ",");
}

// What was typed on the keypad: "1250", "1250," or "1250,5". Kopecks go after the comma.
const amount = computed(() => Number(digits.value.replace(",", ".")) || 0);
const typedAmount = computed(() => {
  const [rubles, kopecks] = digits.value.split(",");
  return kopecks === undefined ? fmt(Number(rubles)) : `${fmt(Number(rubles))},${kopecks}`;
});
// Money leaves an envelope on a purchase or a transfer, and an account on a purchase or a transfer between accounts.
const envelopeLimit = computed(() => purpose.value?.amount ?? available.value);
const sheetTitle = computed(() => {
  if (free) return "Свободный остаток";
  if (fromPurpose.value && purpose.value) return purpose.value.name;
  return fixedEnvelope && envelope.value ? envelope.value.name : "Новая операция";
});
const balanceLabel = computed(() => {
  if (!fixedEnvelope) return "";
  if (fromPurpose.value || free) return `${envelope.value?.name} · ${fmt(envelopeLimit.value)} ₽`;
  if (spending.value && (purpose.value || plan.value)) return `Доступно ${fmt(envelopeLimit.value)} ₽`;
  return `В конверте ${fmt(envelope.value?.amount || 0)} ₽`;
});
const envelopeShort = computed(() => spending.value && envelope.value && amount.value > envelopeLimit.value);
const accountLimit = computed(() => {
  const total = account.value?.amount || 0;
  if (!buying.value || !sources.value.shares.length) return total;
  const share = sources.value.shares.find(row => row.account.id === accountId.value);
  return Math.min(total, share?.amount ?? 0);
});
const accountShort = computed(() => (buying.value || accountTransfer.value) && account.value && amount.value > accountLimit.value);
const shortage = computed(() => envelopeShort.value || accountShort.value);
const shortageText = computed(() => {
  if (envelopeShort.value) {
    if (purpose.value) return `На «${purpose.value.name}» отложено ${fmt(envelopeLimit.value)} ₽`;
    if (!envelopeLimit.value && envelope.value.purposes.length > 1) return "Выберите назначение в конверте";
    if (plan.value) return `В «${envelope.value.name}» свободно только ${fmt(envelopeLimit.value)} ₽`;
    const available = envelope.value.purposes.length ? " без назначения" : "";
    return `В «${envelope.value.name}»${available} только ${fmt(envelopeLimit.value)} ₽`;
  }
  if (accountShort.value && accountLimit.value < account.value.amount) {
    return `На этом счёте для «${envelope.value.name}» доступно ${fmt(accountLimit.value)} ₽`;
  }
  if (accountShort.value) return `На счёте «${account.value.label}» только ${fmt(accountLimit.value)} ₽`;
  return "";
});
const ready = computed(() => {
  if (free && !plan.value) return false;
  if (fromPurpose.value && (!purpose.value || (props.data?.reserveId && plan.value?.shortage))) return false;
  if (accountTransfer.value) return Boolean(account.value && toAccount.value);
  if (spending.value && purposeDeposit.value && !purpose.value) return false;
  if (transfer.value) return Boolean(envelope.value && toEnvelope.value);
  return Boolean(envelope.value && account.value);
});
const canSubmit = computed(() => amount.value > 0 && ready.value && !shortage.value && !busy.value);
const submitLabel = computed(() => {
  if (busy.value) return transfer.value || accountTransfer.value ? "Перевожу…" : "Записываю…";
  if (accountTransfer.value) return toAccount.value ? "Перевести" : "Выберите, куда перевести";
  if (transfer.value) return toEnvelope.value ? "Перевести" : "Выберите, куда перевести";
  if (!account.value) return "Выберите счёт";
  if (deposit.value) return free || props.data?.standalone ? "Пополнить остаток" : props.data?.article ? "Пополнить статью" : "Пополнить конверт";
  return fixedEnvelope ? "Записать расход" : "Записать покупку";
});

// Up to 9 digits of rubles (the server takes at most 100 000 000) and 2 of kopecks.
function press(key) {
  const [rubles, kopecks] = digits.value.split(",");
  if (key === "back") digits.value = digits.value.slice(0, -1);
  else if (key === ",") digits.value = kopecks === undefined ? `${rubles || "0"},` : digits.value;
  else if (kopecks !== undefined) digits.value = kopecks.length < 2 ? digits.value + key : digits.value;
  else if ((rubles + key).length <= 9) digits.value = (rubles + key).replace(/^0+/, "");
}

function openPicker(event) {
  try {
    event.target.showPicker?.();
  } catch {}
}

async function submit() {
  if (!canSubmit.value) return;
  busy.value = true;
  const from = envelope.value?.name;
  const to = toEnvelope.value?.name;
  const fromAccountLabel = account.value?.label;
  const toAccountName = toAccount.value?.label;
  const operationKind = kind.value;
  const done = await budget.recordOperation({
    type: operationKind, envelope: envelopeId.value, toEnvelope: toEnvelopeId.value, account: accountId.value, toAccount: toAccountId.value,
    name: name.value, amount: amount.value, days: days.value, date: date.value || todayKey(),
    free, reserveId: spending.value ? props.data?.reserveId : undefined,
    purposeName: purposeName.value, purposeDeposit: props.data?.reserveId ? undefined : purpose.value?.id
  });
  busy.value = false;
  if (!done) return;
  const title = name.value.trim() || (operationKind === "purchase" ? "Покупка" : DEFAULTS[operationKind][0]);
  const sum = fmt(amount.value);
  const where = budget.accounts.length > 1 ? ` (${fromAccountLabel})` : "";
  emit("done", {
    account_transfer: `${title}: ${sum} ₽ с «${fromAccountLabel}» на «${toAccountName}»`,
    transfer: `${title}: ${sum} ₽ из «${from}» в «${to}»`,
    deposit: `${title}: +${sum} ₽ в «${from}»${where}`,
    purchase: `${title}: −${sum} ₽ из «${from}»${where}`
  }[operationKind]);
}
</script>

<template>
  <MobileSheet :title="sheetTitle" :eyebrow="balanceLabel" :class="{ 'm-envelope-deposit': envelopeDeposit }" tall @close="$emit('close')">
    <div class="m-segment" :class="{ 'm-segment--envelope': fixedEnvelope }">
      <button v-for="item in actions" :key="item.key" type="button" :disabled="busy" :class="{ on: type === item.key }" :aria-pressed="type === item.key" @click="type = item.key">{{ item.label }}</button>
    </div>
    <div v-if="type === 'transfer' && !fixedEnvelope" class="m-segment m-segment--sm" role="radiogroup" aria-label="Что переводим">
      <button type="button" role="radio" :aria-checked="!accountTransfer" :class="{ on: !accountTransfer }" @click="transferBetween = 'envelopes'">Между конвертами</button>
      <button type="button" role="radio" :aria-checked="accountTransfer" :class="{ on: accountTransfer }" @click="transferBetween = 'accounts'">Между счетами</button>
    </div>

    <div class="m-amount" :class="{ 'm-amount--plus': deposit, 'm-amount--short': shortage }" aria-live="polite">
      <span v-if="!transfer && !accountTransfer" class="m-amount-sign">{{ deposit ? '+' : '−' }}</span>{{ typedAmount }}<span class="m-amount-cur">₽</span><i class="m-caret" aria-hidden="true" />
    </div>
    <p v-if="shortage" class="m-hint m-hint--flush m-hint--warn">{{ shortageText }}</p>
    <p v-else-if="fromPurpose && !purpose" class="m-hint m-hint--flush m-hint--warn">На это назначение больше нет остатка.</p>

    <template v-if="(budget.envelopes.length || accountTransfer) && (budget.accounts.length || transfer)">
      <div class="m-suggest">
        <input v-model="name" class="m-chip m-chip-input" maxlength="200" :placeholder="kind === 'purchase' ? 'Своё название' : DEFAULTS[kind][0]" aria-label="Название операции">
        <button v-for="item in suggestions" :key="item" type="button" class="m-chip m-chip--button" :class="{ 'm-chip--on': name === item }" @click="name = item">{{ item }}</button>
      </div>

      <MobileDestinationPicker
        v-if="usesEnvelope && !fixedEnvelope"
        v-model="envelopeId"
        :label="deposit ? 'В конверт' : 'Из конверта'"
        list-label="Доступные конверты"
        placeholder="Выберите конверт"
        :options="envelopeOptions"
        :disabled="busy"
      />
      <p v-if="plan && usesEnvelope && !fixedEnvelope" class="m-hint m-hint--flush">
        Свободно в «{{ envelope.name }}» · <MobileMoney :value="plan.free" />
      </p>
      <label v-if="deposit && !free && budget.envelopePurposesAvailable" class="m-field">
        <span class="m-field-label">На что откладываете</span>
        <input v-model="purposeName" class="m-input" maxlength="120" placeholder="Например, платёж за телефон" :disabled="busy">
      </label>
      <div v-if="!fromPurpose && onlyPurpose && purpose" class="m-field">
        <span class="m-field-label">Из отложенного</span>
        <p>{{ purpose.name }} · <MobileMoney :value="purpose.amount" /></p>
      </div>
      <MobileDestinationPicker
        v-else-if="!free && !fromPurpose && spending && envelope?.purposes.length"
        v-model="purposeDeposit"
        label="Из какого назначения"
        list-label="Назначения в конверте"
        placeholder="Выберите назначение"
        :options="purposeOptions"
        :disabled="busy"
      />
      <MobileDestinationPicker
        v-if="transfer && targets.length"
        v-model="toEnvelopeId"
        label="В какой конверт"
        list-label="Конверты для перевода"
        placeholder="Выберите конверт"
        :options="targets"
        :disabled="busy"
      />
      <p v-else-if="transfer" class="m-hint m-hint--flush">Для перевода нужен второй конверт.</p>

      <MobileDestinationPicker
        v-if="pickAccount"
        v-model="accountId"
        :label="deposit ? 'На счёт' : 'Со счёта'"
        list-label="Карты и счета"
        placeholder="Выберите счёт"
        :options="sourceOptions"
        :disabled="busy"
      />
      <div v-else-if="(buying || envelopeDeposit) && account" class="m-operation-source">
        <MobileIcon :name="account.icon" :size="18" :style="{ color: account.color }" />
        <span>{{ account.label }}<template v-if="buying && sources.shares.length > 1"> · <MobileMoney :value="accountLimit" /></template></span>
        <button v-if="sourceOptions.length > 1" type="button" :disabled="busy" @click="changingAccount = true">Сменить</button>
      </div>
      <MobileDestinationPicker
        v-if="accountTransfer && accountTargets.length"
        v-model="toAccountId"
        label="На какой счёт"
        list-label="Карты и счета для перевода"
        placeholder="Выберите счёт"
        :options="accountTargets"
        :disabled="busy"
      />
      <button v-else-if="accountTransfer" class="m-add-row" type="button" @click="emit('open', 'money-account')">
        <MobileIcon name="plus" :size="20" />Добавить второй счёт
      </button>

      <div class="m-inline">
        <label class="m-mini m-mini--date">
          <MobileIcon name="calendar" :size="18" />{{ dayLabel(date || todayKey()) }}
          <input v-model="date" class="m-date-input" type="date" :max="todayKey()" aria-label="Дата операции" @click="openPicker">
        </label>
        <div v-if="kind === 'purchase'" class="m-stepper" role="group" aria-label="На сколько дней покупка">
          <button type="button" aria-label="Меньше дней" :disabled="days <= 0" @click="days = Math.max(0, days - 1)"><MobileIcon name="minus" :size="16" /></button>
          <b>{{ days ? 'на ' + daysLabel(days) : 'без дней' }}</b>
          <button type="button" aria-label="Больше дней" @click="days += 1"><MobileIcon name="plus" :size="16" /></button>
        </div>
      </div>
    </template>
    <button v-else-if="!budget.accounts.length" class="m-add-row" type="button" @click="emit('open', 'money-account')">
      <MobileIcon name="plus" :size="20" />Добавить счёт
    </button>
    <button v-else class="m-add-row" type="button" @click="emit('open', 'envelope', { isNew: true })">
      <MobileIcon name="plus" :size="20" />Создать конверт
    </button>

    <div class="m-keypad">
      <button v-for="key in KEYS" :key="key" type="button" class="m-key" :aria-label="KEY_LABELS[key]" @click="press(key)">
        <MobileIcon v-if="key === 'back'" name="backspace" :size="24" /><template v-else>{{ key }}</template>
      </button>
    </div>

    <template #footer>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSubmit"
        :aria-label="transfer && toEnvelope ? `Перевести в «${toEnvelope.name}»` : undefined" @click="submit">{{ submitLabel }}</button>
    </template>
  </MobileSheet>
</template>
