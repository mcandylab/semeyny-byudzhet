<script setup>
import { dayLabel, daysLabel, fmt, todayKey } from "~/utils/family";

const props = defineProps({ data: { type: Object, default: null } });
const emit = defineEmits(["close", "done"]);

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
const initialType = props.data?.type === "account_transfer" ? "transfer" : props.data?.type;
const type = ref(TYPES.some(item => item.key === initialType) ? initialType : "purchase");
// A transfer moves money between envelopes (accounts stay) or between accounts (envelopes stay).
const transferBetween = ref(props.data?.type === "account_transfer" ? "accounts" : "envelopes");
// The operation type for the server: purchase, deposit, transfer or account_transfer.
const kind = computed(() => (type.value === "transfer" && transferBetween.value === "accounts" ? "account_transfer" : type.value));
const deposit = computed(() => kind.value === "deposit");
const transfer = computed(() => kind.value === "transfer");
const accountTransfer = computed(() => kind.value === "account_transfer");
const usesEnvelope = computed(() => !accountTransfer.value);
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
// The account passed in, else the one of the last purchase or deposit, else the first.
function initialAccount() {
  const ids = budget.accounts.map(item => item.id);
  if (ids.includes(props.data?.account)) return props.data.account;
  const last = budget.operations.find(item => (item.type === "purchase" || item.type === "deposit") && ids.includes(item.accountId));
  return last?.accountId || ids[0] || "";
}
const envelopeId = ref(initialEnvelope());
const envelope = computed(() => budget.envelopeById[envelopeId.value]);
// Where a transfer goes: picked by hand, never where the money leaves.
const toEnvelopeId = ref("");
const toEnvelope = computed(() => (toEnvelopeId.value !== envelopeId.value ? budget.envelopeById[toEnvelopeId.value] : null));
const targets = computed(() => budget.envelopes.filter(item => item.id !== envelopeId.value));
const accountId = ref(initialAccount());
const account = computed(() => budget.accountById[accountId.value]);
const toAccountId = ref("");
const toAccount = computed(() => (toAccountId.value !== accountId.value ? budget.accountById[toAccountId.value] : null));
const accountTargets = computed(() => budget.accounts.filter(item => item.id !== accountId.value));
// With a single account there is nothing to choose: the money lies there.
const pickAccount = computed(() => accountTransfer.value || (!transfer.value && budget.accounts.length > 1));

// Names used recently come first, then the usual ones.
const suggestions = computed(() => {
  const recent = budget.operations.filter(item => item.type === kind.value).map(item => item.name);
  return [...new Set([...recent, ...DEFAULTS[kind.value]])].slice(0, 8);
});

function reset() {
  name.value = suggestions.value[0] || "";
  days.value = kind.value === "purchase" ? 1 : 0;
}
reset();
watch(kind, reset);

const envelopeRow = ref(null);
const accountRow = ref(null);
// The chosen chip may be far down its row: bring it into view.
// Only the row scrolls: scrollIntoView would also move the page around the sheet.
function centerChosen(row) {
  const chosen = row?.querySelector(".on");
  if (!chosen) return;
  const offset = chosen.getBoundingClientRect().left - row.getBoundingClientRect().left;
  row.scrollLeft += offset - (row.clientWidth - chosen.offsetWidth) / 2;
}
onMounted(() => {
  centerChosen(envelopeRow.value);
  centerChosen(accountRow.value);
});

// What was typed on the keypad: "1250", "1250," or "1250,5". Kopecks go after the comma.
const amount = computed(() => Number(digits.value.replace(",", ".")) || 0);
const typedAmount = computed(() => {
  const [rubles, kopecks] = digits.value.split(",");
  return kopecks === undefined ? fmt(Number(rubles)) : `${fmt(Number(rubles))},${kopecks}`;
});
// Money leaves an envelope on a purchase or a transfer, and an account on a purchase or a transfer between accounts.
const envelopeShort = computed(() => (kind.value === "purchase" || transfer.value) && envelope.value && amount.value > envelope.value.amount);
const accountShort = computed(() => (kind.value === "purchase" || accountTransfer.value) && account.value && amount.value > account.value.amount);
const shortage = computed(() => envelopeShort.value || accountShort.value);
const shortageText = computed(() => {
  if (envelopeShort.value) return `В «${envelope.value.name}» только ${fmt(envelope.value.amount)} ₽`;
  if (accountShort.value) return `На счёте «${account.value.name}» только ${fmt(account.value.amount)} ₽`;
  return "";
});
const ready = computed(() => {
  if (accountTransfer.value) return Boolean(account.value && toAccount.value);
  if (transfer.value) return Boolean(envelope.value && toEnvelope.value);
  return Boolean(envelope.value && account.value);
});
const canSubmit = computed(() => amount.value > 0 && ready.value && !shortage.value && !busy.value);
const submitLabel = computed(() => {
  if (busy.value) return transfer.value || accountTransfer.value ? "Перевожу…" : "Записываю…";
  if (accountTransfer.value) return toAccount.value ? "Перевести" : "Выберите, куда перевести";
  if (transfer.value) return toEnvelope.value ? "Перевести" : "Выберите, куда перевести";
  return deposit.value ? "Пополнить конверт" : "Записать покупку";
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
  const fromAccount = account.value?.name;
  const toAccountName = toAccount.value?.name;
  const operationKind = kind.value;
  const done = await budget.recordOperation({
    type: operationKind, envelope: envelopeId.value, toEnvelope: toEnvelopeId.value, account: accountId.value, toAccount: toAccountId.value,
    name: name.value, amount: amount.value, days: days.value, date: date.value || todayKey()
  });
  busy.value = false;
  if (!done) return;
  const title = name.value.trim() || DEFAULTS[operationKind][0];
  const sum = fmt(amount.value);
  const where = budget.accounts.length > 1 ? ` (${fromAccount})` : "";
  emit("done", {
    account_transfer: `${title}: ${sum} ₽ с «${fromAccount}» на «${toAccountName}»`,
    transfer: `${title}: ${sum} ₽ из «${from}» в «${to}»`,
    deposit: `${title}: +${sum} ₽ в «${from}»${where}`,
    purchase: `${title}: −${sum} ₽ из «${from}»${where}`
  }[operationKind]);
}
</script>

<template>
  <MobileSheet title="Новая операция" tall @close="$emit('close')">
    <div class="m-segment">
      <button v-for="item in TYPES" :key="item.key" type="button" :class="{ on: type === item.key }" :aria-pressed="type === item.key" @click="type = item.key">{{ item.label }}</button>
    </div>
    <div v-if="type === 'transfer'" class="m-segment m-segment--sm" role="radiogroup" aria-label="Что переводим">
      <button type="button" role="radio" :aria-checked="!accountTransfer" :class="{ on: !accountTransfer }" @click="transferBetween = 'envelopes'">Между конвертами</button>
      <button type="button" role="radio" :aria-checked="accountTransfer" :class="{ on: accountTransfer }" @click="transferBetween = 'accounts'">Между счетами</button>
    </div>

    <div class="m-amount" :class="{ 'm-amount--plus': deposit, 'm-amount--short': shortage }" aria-live="polite">
      <span v-if="!transfer && !accountTransfer" class="m-amount-sign">{{ deposit ? '+' : '−' }}</span>{{ typedAmount }}<span class="m-amount-cur">₽</span><i class="m-caret" aria-hidden="true" />
    </div>
    <p v-if="shortage" class="m-hint m-hint--flush m-hint--warn">{{ shortageText }}</p>

    <template v-if="(budget.envelopes.length || accountTransfer) && budget.accounts.length">
      <div class="m-suggest">
        <input v-model="name" class="m-chip m-chip-input" maxlength="200" :placeholder="kind === 'purchase' ? 'Своё название' : DEFAULTS[kind][0]" aria-label="Название операции">
        <button v-for="item in suggestions" :key="item" type="button" class="m-chip m-chip--button" :class="{ 'm-chip--on': name === item }" @click="name = item">{{ item }}</button>
      </div>

      <div v-if="usesEnvelope" class="m-field">
        <span class="m-field-label">{{ deposit ? 'В конверт' : 'Из конверта' }}</span>
        <div ref="envelopeRow" class="m-env-chips">
          <button
            v-for="item in budget.envelopes"
            :key="item.id"
            type="button"
            class="m-env-chip"
            :class="{ on: envelopeId === item.id }"
            :aria-pressed="envelopeId === item.id"
            :style="{ '--c': item.color }"
            @click="envelopeId = item.id"
          >
            <MobileIcon :name="item.icon" :size="18" /><span><b>{{ item.name }}</b><small>{{ fmt(item.amount) }} ₽</small></span>
          </button>
        </div>
      </div>

      <div v-if="transfer" class="m-field">
        <span class="m-field-label">В конверт</span>
        <div v-if="targets.length" class="m-env-chips">
          <button
            v-for="item in targets"
            :key="item.id"
            type="button"
            class="m-env-chip"
            :class="{ on: toEnvelopeId === item.id }"
            :aria-pressed="toEnvelopeId === item.id"
            :style="{ '--c': item.color }"
            @click="toEnvelopeId = item.id"
          >
            <MobileIcon :name="item.icon" :size="18" /><span><b>{{ item.name }}</b><small>{{ fmt(item.amount) }} ₽</small></span>
          </button>
        </div>
        <p v-else class="m-hint m-hint--flush">Для перевода нужен второй конверт.</p>
      </div>

      <div v-if="pickAccount" class="m-field">
        <span class="m-field-label">{{ deposit ? 'На счёт' : 'Со счёта' }}</span>
        <div ref="accountRow" class="m-env-chips">
          <button
            v-for="item in budget.accounts"
            :key="item.id"
            type="button"
            class="m-env-chip"
            :class="{ on: accountId === item.id }"
            :aria-pressed="accountId === item.id"
            :style="{ '--c': item.color }"
            @click="accountId = item.id"
          >
            <MobileIcon :name="item.icon" :size="18" /><span><b>{{ item.name }}</b><small>{{ fmt(item.amount) }} ₽</small></span>
          </button>
        </div>
      </div>

      <div v-if="accountTransfer" class="m-field">
        <span class="m-field-label">На счёт</span>
        <div v-if="accountTargets.length" class="m-env-chips">
          <button
            v-for="item in accountTargets"
            :key="item.id"
            type="button"
            class="m-env-chip"
            :class="{ on: toAccountId === item.id }"
            :aria-pressed="toAccountId === item.id"
            :style="{ '--c': item.color }"
            @click="toAccountId = item.id"
          >
            <MobileIcon :name="item.icon" :size="18" /><span><b>{{ item.name }}</b><small>{{ fmt(item.amount) }} ₽</small></span>
          </button>
        </div>
        <p v-else class="m-hint m-hint--flush">Для перевода нужен второй счёт.</p>
      </div>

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
    <p v-else-if="!budget.accounts.length" class="m-callout"><MobileIcon name="info" :size="20" />Сначала добавьте счёт на вкладке «Конверты»: деньги должны где-то лежать.</p>
    <p v-else class="m-callout"><MobileIcon name="info" :size="20" />Сначала создайте конверт на вкладке «Конверты».</p>

    <div class="m-keypad">
      <button v-for="key in KEYS" :key="key" type="button" class="m-key" :aria-label="KEY_LABELS[key]" @click="press(key)">
        <MobileIcon v-if="key === 'back'" name="backspace" :size="24" /><template v-else>{{ key }}</template>
      </button>
    </div>

    <template #footer>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSubmit" @click="submit">{{ submitLabel }}</button>
    </template>
  </MobileSheet>
</template>
