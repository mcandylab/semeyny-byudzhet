<script setup>
// A place where money lies: a card, cash or a bank account. Its balance changes
// with operations; a balance typed here moves the difference from another account
// or to it as a transfer, because the money of the envelopes is always on accounts.
import { ACCOUNT_KINDS, balanceOption, fmt, parseAmount } from "~/utils/family";
import MobileDestinationPicker from "./MobileDestinationPicker.vue";

const props = defineProps({ data: { type: Object, default: null } });
const emit = defineEmits(["close", "done"]);

const budget = useFamilyBudget();
const item = props.data?.id ? props.data : null;
const form = reactive({
  name: item?.name || "",
  subtitle: item?.subtitle || "",
  description: item?.description || "",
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
const others = computed(() => budget.accounts.filter(entry => entry.id !== item?.id && entry.id !== createdId.value).map(balanceOption));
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
    subtitle: form.subtitle,
    ...(budget.accountDescriptionsAvailable && form.description.trim() !== (item?.description || "")
      ? { description: form.description }
      : {}),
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
  <MobileSheet :title="item ? 'Карта или счёт' : 'Добавить карту или счёт'" :eyebrow="item?.archived ? 'В архиве' : 'Где лежат деньги'" @close="$emit('close')">
    <div class="m-segment" role="group" aria-label="Что это">
      <button v-for="(meta, key) in ACCOUNT_KINDS" :key="key" type="button" :aria-pressed="form.kind === key" :class="{ on: form.kind === key }" @click="form.kind = key">{{ meta.label }}</button>
    </div>
    <label class="m-field">
      <span class="m-field-label">Название</span>
      <input v-model="form.name" class="m-input" maxlength="120" :placeholder="form.kind === 'card' ? 'Например, зарплатная' : form.kind === 'cash' ? 'Например, наличные дома' : 'Например, общий счёт'" @keydown.enter="save">
    </label>
    <label class="m-field">
      <span class="m-field-label">Подпись</span>
      <input v-model="form.subtitle" class="m-input" maxlength="32" :placeholder="form.kind === 'cash' ? 'Например, На десятину' : 'Например, Общий или *3100'" @keydown.enter="save">
      <span class="m-muted">Подпись с «На» указывает назначение всего остатка.</span>
    </label>
    <label class="m-field">
      <span class="m-field-label">На что отложены деньги</span>
      <textarea v-model="form.description" class="m-input m-textarea" rows="2" maxlength="240" placeholder="Например, 2 200 ₽ на еду" :disabled="!budget.accountDescriptionsAvailable || item?.archived" />
      <span v-if="!budget.accountDescriptionsAvailable" class="m-muted">Поле будет доступно после обновления сервера.</span>
    </label>
    <label class="m-field">
      <span class="m-field-label">{{ item ? 'Сейчас на счёте, ₽' : 'Сколько на нём сейчас, ₽' }}</span>
      <input v-model="form.amount" class="m-input" inputmode="decimal" placeholder="0" :readonly="item?.archived" @keydown.enter="save">
    </label>
    <template v-if="change">
      <MobileDestinationPicker
        v-if="others.length"
        v-model="counterpartId"
        :label="change > 0 ? `+${fmt(change)} ₽ переведём со счёта` : `${fmt(change)} ₽ переведём на счёт`"
        list-label="Другие карты и счета"
        placeholder="Выберите счёт"
        :options="others"
        :disabled="busy"
      />
      <p v-if="!others.length" class="m-hint m-hint--flush m-hint--warn">Деньги приходят на счета с пополнениями конвертов. Сначала пополните конверт.</p>
      <p v-else-if="short" class="m-hint m-hint--flush m-hint--warn">На «{{ counterpart.label }}» только {{ fmt(counterpart.amount) }} ₽.</p>
      <p v-else class="m-hint m-hint--flush">Деньги конвертов всегда лежат на каком-то счёте, поэтому разницу переводим между счетами. Перевод появится в истории.</p>
    </template>
    <div v-if="item" class="m-sheet-links">
      <p v-if="!item.archived && item.amount > 0" class="m-hint m-hint--flush">Чтобы убрать счёт в архив, сначала переведите с него все деньги.</p>
      <button v-else class="m-text-btn" type="button" :disabled="busy" @click="archive">
        <MobileIcon name="archive" :size="20" />{{ item.archived ? 'Вернуть из архива' : 'Убрать в архив' }}
      </button>
    </div>
    <template #footer>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSave" @click="save">{{ busy ? 'Сохраняю…' : 'Сохранить' }}</button>
    </template>
  </MobileSheet>
</template>
