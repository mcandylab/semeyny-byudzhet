<script setup>
import { fmtPrecise } from "~/utils/family";
import { parseAccountAmount } from "~/utils/money-accounts";

const props = defineProps({ account: { type: Object, default: null } });
const emit = defineEmits(["close", "saved"]);
const budget = useFamilyBudget();
const account = props.account;
const name = ref(account?.name || "");
const subtitle = ref(account?.subtitle || "");
const kind = ref(account?.kind || "card");
const balance = ref(account ? (account.opening_balance < 0 ? "−" : "") + fmtPrecise(account.opening_balance) : "");
const busy = ref(false);
const amount = computed(() => balance.value.trim() ? parseAccountAmount(balance.value) : 0);
const canSave = computed(() => !busy.value && name.value.trim() && Math.abs(amount.value) <= 100000000);

async function submit() {
  if (!canSave.value) return;
  busy.value = true;
  const saved = await budget.saveMoneyAccount({
    id: account?.id, name: name.value, subtitle: subtitle.value, kind: kind.value, openingBalance: amount.value
  });
  busy.value = false;
  if (saved) emit("saved", saved);
}
</script>

<template>
  <MobileSheet :title="account ? 'Карта или счёт' : 'Добавить карту или счёт'" @close="$emit('close')">
    <div class="m-segment" role="group" aria-label="Тип счёта">
      <button type="button" :aria-pressed="kind === 'card'" :class="{ on: kind === 'card' }" @click="kind = 'card'">Карта</button>
      <button type="button" :aria-pressed="kind === 'account'" :class="{ on: kind === 'account' }" @click="kind = 'account'">Счёт</button>
    </div>
    <label class="m-field">
      <span class="m-field-label">Название</span>
      <input v-model="name" class="m-input" maxlength="80" :placeholder="kind === 'card' ? 'Например, зарплатная' : 'Например, общий счёт'" @keydown.enter="submit">
    </label>
    <label class="m-field">
      <span class="m-field-label">Подпись</span>
      <input v-model="subtitle" class="m-input" maxlength="32" placeholder="Например, Общий или *3100" @keydown.enter="submit">
    </label>
    <label class="m-field">
      <span class="m-field-label">Начальный остаток, ₽</span>
      <input v-model="balance" class="m-input" inputmode="decimal" placeholder="0" @keydown.enter="submit">
    </label>
    <template #footer>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSave" @click="submit">{{ busy ? 'Сохраняю…' : 'Сохранить' }}</button>
    </template>
  </MobileSheet>
</template>
