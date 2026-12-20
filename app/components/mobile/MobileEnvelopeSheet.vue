<script setup>
import { CATEGORY_META, fmt, parseAmount } from "~/utils/family";

const props = defineProps({ data: { type: Object, default: null } });
const emit = defineEmits(["close", "done"]);

const budget = useFamilyBudget();
const item = props.data?.id ? props.data : null;
const form = reactive({
  name: item?.name || "",
  amount: item?.amount ? fmt(item.amount) : "",
  category: item?.category || "other"
});
// Set once a new envelope is saved: if its balance then fails, saving again updates it.
const createdId = ref("");
const confirming = ref(false);
const busy = ref(false);
const typed = computed(() => parseAmount(form.amount));
// What the field showed at first, so an untouched field never changes the balance.
const shown = item ? parseAmount(fmt(item.amount)) : 0;
const change = computed(() => typed.value - shown);
const balanceChanged = computed(() => Boolean(change.value));

// The money of an envelope lies on accounts: a new balance takes the difference
// from an account or puts it back there.
const accountId = ref(budget.accounts[0]?.id || "");
const account = computed(() => budget.accountById[accountId.value]);
const accountShort = computed(() => change.value < 0 && account.value && -change.value > account.value.amount);
const canSave = computed(() => form.name.trim() && !busy.value && (!balanceChanged.value || (account.value && !accountShort.value)));

async function save() {
  if (!canSave.value) return;
  busy.value = true;
  const payload = {
    id: item?.id || createdId.value || undefined,
    name: form.name,
    category: form.category,
    amount: balanceChanged.value ? typed.value : undefined,
    account: accountId.value
  };
  const done = await budget.saveEnvelope(payload);
  busy.value = false;
  if (!item && payload.id) createdId.value = payload.id;
  if (done) emit("done", item ? "Конверт сохранён" : `Конверт «${form.name.trim()}» создан`);
}

async function archive() {
  if (!item.archived && !confirming.value) {
    confirming.value = true;
    return;
  }
  busy.value = true;
  const done = await budget.setEnvelopeArchived(item.id, !item.archived);
  busy.value = false;
  if (done) emit("done", item.archived ? `«${item.name}» снова в конвертах` : `«${item.name}» убран в архив`);
}
</script>

<template>
  <MobileSheet :title="item ? item.name : 'Новый конверт'" :eyebrow="item?.archived ? 'В архиве' : 'Деньги, отложенные на дело'" @close="$emit('close')">
    <label class="m-amount-field">
      <span class="m-field-label">{{ item ? 'Сейчас в конверте' : 'Сколько кладём сейчас' }}</span>
      <span class="m-amount-input"><input v-model="form.amount" inputmode="decimal" placeholder="0" aria-label="Остаток в рублях" :readonly="item?.archived"><span>₽</span></span>
    </label>
    <div v-if="balanceChanged" class="m-field">
      <span class="m-field-label">{{ change > 0 ? `+${fmt(change)} ₽ добавятся на счёт` : `−${fmt(change)} ₽ спишутся со счёта` }}</span>
      <div class="m-env-chips">
        <button
          v-for="entry in budget.accounts"
          :key="entry.id"
          type="button"
          class="m-env-chip"
          :class="{ on: accountId === entry.id }"
          :aria-pressed="accountId === entry.id"
          :style="{ '--c': entry.color }"
          @click="accountId = entry.id"
        >
          <MobileIcon :name="entry.icon" :size="18" /><span><b>{{ entry.name }}</b><small>{{ fmt(entry.amount) }} ₽</small></span>
        </button>
      </div>
      <p v-if="accountShort" class="m-hint m-hint--flush m-hint--warn">На «{{ account.name }}» только {{ fmt(account.amount) }} ₽ — выберите другой счёт.</p>
      <p v-else-if="item" class="m-hint m-hint--flush m-hint--warn">Ручное изменение остатка не попадает в историю. Для покупок и пополнений есть кнопка «+».</p>
    </div>
    <label class="m-field">
      <span class="m-field-label">Название</span>
      <input v-model="form.name" class="m-input" maxlength="120" placeholder="Например, еда" @keydown.enter="save">
    </label>
    <div class="m-field">
      <span class="m-field-label">Категория — от неё зависит значок</span>
      <div class="m-cat-scroll">
        <button
          v-for="(meta, key) in CATEGORY_META"
          :key="key"
          type="button"
          class="m-cat"
          :class="{ on: form.category === key }"
          :aria-pressed="form.category === key"
          :style="{ '--c': meta.color }"
          @click="form.category = key"
        >
          <MobileIcon :name="meta.icon" :size="20" />{{ meta.label }}
        </button>
      </div>
    </div>
    <div v-if="item" class="m-sheet-links">
      <p v-if="!item.archived && item.amount > 0" class="m-hint m-hint--flush">Чтобы убрать конверт в архив, сначала переведите остаток в другой конверт.</p>
      <button v-else class="m-text-btn" type="button" :disabled="busy" @click="archive">
        <MobileIcon name="archive" :size="20" />{{ item.archived ? 'Вернуть из архива' : confirming ? 'Нажмите ещё раз: конверт пропадёт из списка, история останется' : 'Убрать в архив' }}
      </button>
    </div>
    <template #footer>
      <button class="m-btn m-btn--primary" type="button" :disabled="!canSave" @click="save">Сохранить</button>
    </template>
  </MobileSheet>
</template>
