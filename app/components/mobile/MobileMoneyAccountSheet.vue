<script setup>
// A place where money lies: a card, cash or a bank account. Its balance changes
// with operations; a balance typed here moves the difference from another account
// or to it as a transfer, because the money of the envelopes is always on accounts.
import { ACCOUNT_KINDS, fmt, parseAmount } from "~/utils/family";

const props = defineProps({ data: { type: Object, default: null } });
const emit = defineEmits(["close", "done"]);

const budget = useFamilyBudget();
const item = props.data?.id ? props.data : null;
const form = reactive({
  name: item?.name || "",
  amount: item?.amount ? fmt(item.amount) : "",
  kind: item?.kind || "card"
});
// Set once a new account is saved: if the transfer then fails, saving again updates it.
const createdId = ref("");
const busy = ref(false);
const typed = computed(() => parseAmount(form.amount));
const shown = item ? parseAmount(fmt(item.amount)) : 0;
const change = computed(() => typed.value - shown);

// The other account that gives the difference or takes it: the main one by default.
const others = computed(() => budget.accounts.filter(entry => entry.id !== item?.id && entry.id !== createdId.value));
const counterpartId = ref(others.value[0]?.id || "");
const counterpart = computed(() => budget.accountById[counterpartId.value]);
const short = computed(() => change.value > 0 && counterpart.value && change.value > counterpart.value.amount);
const canSave = computed(() => form.name.trim() && !busy.value && !item?.archived && (!change.value || (counterpart.value && !short.value)));

async function save() {
  if (!canSave.value) return;
  busy.value = true;
  const payload = {
    id: item?.id || createdId.value || undefined,
    name: form.name,
    kind: form.kind,
    amount: change.value ? typed.value : undefined,
    counterpart: counterpartId.value
  };
  const done = await budget.saveAccount(payload);
  busy.value = false;
  if (!item && payload.id) createdId.value = payload.id;
  if (done) emit("done", item ? "Счёт сохранён" : `Счёт «${form.name.trim()}» добавлен`);
}

async function archive() {
  busy.value = true;
  const done = await budget.setAccountArchived(item.id, !item.archived);
  busy.value = false;
  if (done) emit("done", item.archived ? `«${item.name}» снова в счетах` : `«${item.name}» убран в архив`);
}
</script>

<template>
  <MobileSheet :title="item ? item.name : 'Новый счёт'" :eyebrow="item?.archived ? 'В архиве' : 'Где лежат деньги'" @close="$emit('close')">
    <label class="m-amount-field">
      <span class="m-field-label">{{ item ? 'Сейчас на счёте' : 'Сколько на нём сейчас' }}</span>
      <span class="m-amount-input"><input v-model="form.amount" inputmode="decimal" placeholder="0" aria-label="Остаток в рублях" :readonly="item?.archived"><span>₽</span></span>
    </label>
    <div v-if="change" class="m-field">
      <span class="m-field-label">{{ change > 0 ? `+${fmt(change)} ₽ переведём со счёта` : `${fmt(change)} ₽ переведём на счёт` }}</span>
      <div v-if="others.length" class="m-env-chips">
        <button
          v-for="entry in others"
          :key="entry.id"
          type="button"
          class="m-env-chip"
          :class="{ on: counterpartId === entry.id }"
          :aria-pressed="counterpartId === entry.id"
          :style="{ '--c': entry.color }"
          @click="counterpartId = entry.id"
        >
          <MobileIcon :name="entry.icon" :size="18" /><span><b>{{ entry.name }}</b><small>{{ fmt(entry.amount) }} ₽</small></span>
        </button>
      </div>
      <p v-if="!others.length" class="m-hint m-hint--flush m-hint--warn">Деньги приходят на счета с пополнениями конвертов. Сначала пополните конверт.</p>
      <p v-else-if="short" class="m-hint m-hint--flush m-hint--warn">На «{{ counterpart.name }}» только {{ fmt(counterpart.amount) }} ₽.</p>
      <p v-else class="m-hint m-hint--flush">Деньги конвертов всегда лежат на каком-то счёте, поэтому разницу переводим между счетами. Перевод появится в истории.</p>
    </div>
    <label class="m-field">
      <span class="m-field-label">Название</span>
      <input v-model="form.name" class="m-input" maxlength="120" placeholder="Например, Карта Visa *1234" @keydown.enter="save">
    </label>
    <div class="m-field">
      <span class="m-field-label">Что это</span>
      <div class="m-kinds">
        <button
          v-for="(meta, key) in ACCOUNT_KINDS"
          :key="key"
          type="button"
          class="m-cat"
          :class="{ on: form.kind === key }"
          :aria-pressed="form.kind === key"
          :style="{ '--c': meta.color }"
          @click="form.kind = key"
        >
          <MobileIcon :name="meta.icon" :size="20" />{{ meta.label }}
        </button>
      </div>
    </div>
    <div v-if="item" class="m-sheet-links">
      <p v-if="!item.archived && item.amount > 0" class="m-hint m-hint--flush">Чтобы убрать счёт в архив, сначала переведите с него все деньги.</p>
      <button v-else class="m-text-btn" type="button" :disabled="busy" @click="archive">
        <MobileIcon name="archive" :size="20" />{{ item.archived ? 'Вернуть из архива' : 'Убрать в архив' }}
      </button>
    </div>
    <template #footer>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSave" @click="save">Сохранить</button>
    </template>
  </MobileSheet>
</template>
