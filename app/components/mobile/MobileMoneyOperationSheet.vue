<script setup>
import { fmtPrecise, todayKey } from "~/utils/family";
import { moneyAccountLabel, parseAccountAmount } from "~/utils/money-accounts";
import MobileDestinationPicker from "./MobileDestinationPicker.vue";

const props = defineProps({ data: { type: Object, required: true } });
const emit = defineEmits(["close", "done", "open"]);
const budget = useFamilyBudget();
const { account, type } = props.data;
const title = { deposit: "Доход", purchase: "Расход", transfer: "Перевод" }[type];
const targets = computed(() => {
  const envelopes = budget.envelopes.map(item => ({
    id: `envelope:${item.id}`,
    envelope: item.id,
    name: item.name,
    detail: `Конверт · ${fmtPrecise(item.amount)} ₽`,
    icon: item.icon,
    color: item.color,
    balance: item.amount
  }));
  if (type === "purchase") return [{ id: "", name: "Без конверта", icon: "minus" }, ...envelopes];
  const accounts = budget.moneyAccounts.filter(item => item.id !== account.id).map(item => ({
    id: `account:${item.id}`,
    account: item.id,
    name: moneyAccountLabel(item),
    detail: item.kind === "card" ? "Карта" : "Счёт",
    icon: item.kind === "card" ? "card" : "wallet"
  }));
  return [...accounts, ...envelopes];
});
const amountText = ref("");
const name = ref("");
const destination = ref("");
const today = todayKey();
const date = ref(today);
const busy = ref(false);
const amount = computed(() => parseAccountAmount(amountText.value));
const selected = computed(() => targets.value.find(item => item.id === destination.value));
const shortage = computed(() => type === "purchase" && selected.value?.envelope && amount.value > selected.value.balance);
const canSave = computed(() => !busy.value && amount.value > 0 && amount.value <= 100000000
  && date.value && date.value <= today && !shortage.value && ((type !== "transfer" && !destination.value) || selected.value));

async function submit() {
  if (!canSave.value) return;
  busy.value = true;
  const operation = { date: date.value, amount: amount.value, name: name.value.trim() || title };
  const saved = selected.value?.envelope
    ? await budget.recordOperation({
      ...operation, moneyAccount: account.id, envelope: selected.value.envelope, type: type === "transfer" ? "deposit" : "purchase"
    })
    : await budget.recordAccountOperation({ ...operation, account: account.id, toAccount: selected.value?.account, type });
  busy.value = false;
  if (saved) emit("done", "Операция записана");
}
</script>

<template>
  <MobileSheet :title="title" :eyebrow="moneyAccountLabel(account)" @close="$emit('close')">
    <label class="m-field">
      <span class="m-field-label">Сумма, ₽</span>
      <input v-model="amountText" class="m-input" inputmode="decimal" placeholder="0" @keydown.enter="submit">
    </label>
    <MobileDestinationPicker
      v-if="(type === 'transfer' && targets.length) || (type === 'purchase' && budget.envelopes.length)"
      v-model="destination"
      :label="type === 'transfer' ? 'Куда перевести' : 'Списать также из конверта'"
      :list-label="type === 'transfer' ? 'Куда можно перевести' : 'Конверты для расхода'"
      :placeholder="type === 'transfer' ? 'Выберите карту, счёт или конверт' : 'Без конверта'"
      :options="targets"
      :disabled="busy"
    />
    <template v-else-if="type === 'transfer'">
      <button class="m-add-row" type="button" @click="emit('open', 'money-account')">
        <MobileIcon name="plus" :size="20" />Добавить второй счёт
      </button>
      <button class="m-add-row" type="button" @click="emit('open', 'envelope', { isNew: true })">
        <MobileIcon name="plus" :size="20" />Создать конверт
      </button>
    </template>
    <p v-if="shortage" class="m-hint m-hint--flush m-hint--warn">В «{{ selected.name }}» только {{ fmtPrecise(selected.balance) }} ₽</p>
    <label class="m-field">
      <span class="m-field-label">Название операции</span>
      <input v-model="name" class="m-input" maxlength="120" :placeholder="title" @keydown.enter="submit">
    </label>
    <label class="m-field">
      <span class="m-field-label">Дата</span>
      <input v-model="date" class="m-input" type="date" :max="today">
    </label>
    <template #footer>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSave" @click="submit">{{ busy ? 'Записываю…' : 'Записать операцию' }}</button>
    </template>
  </MobileSheet>
</template>
