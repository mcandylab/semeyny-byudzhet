<script setup>
import { balanceOption, CATEGORY_META, fmt, parseAmount } from "~/utils/family";
import { roundMoney } from "~/utils/budget";
import MobileDestinationPicker from "./MobileDestinationPicker.vue";

const props = defineProps({ data: { type: Object, default: null } });
const emit = defineEmits(["close", "done", "open"]);

const budget = useFamilyBudget();
const item = props.data?.id ? props.data : null;
const free = Boolean(item?.free);
const plan = computed(() => budget.reserves[item?.id]);
const shown = free ? plan.value?.free ?? 0 : item?.amount || 0;
const group = computed(() => budget.envelopeGroups.find(entry => entry.id === props.data?.groupId));
const canGroup = computed(() => budget.envelopeRows.filter(entry => !entry.articles).length >= 2);
const form = reactive({
  name: item?.name || "",
  amount: shown || free ? fmt(shown) : "",
  category: item?.category || group.value?.category || "other"
});
// Set once a new envelope is saved: if its balance then fails, saving again updates it.
const createdId = ref("");
const confirming = ref(false);
const accountOnlyPrompt = ref(false);
const canExclude = computed(() => item && !item.archived && item.amount > 0 && !free && !group.value &&
  !plan.value && !item.purposes.length && item.id !== budget.freeEnvelope?.id);
const busy = ref(false);
const typed = computed(() => parseAmount(form.amount));
// What the field showed at first, so an untouched field never changes the balance.
const change = computed(() => roundMoney(typed.value - shown));
const balanceChanged = computed(() => Boolean(change.value));
const stale = computed(() => free && (!plan.value || plan.value.shortage || plan.value.free !== shown));
const belowReserved = computed(() => !free && balanceChanged.value && typed.value < (plan.value?.minimum || 0));
const validBalance = computed(() => !form.amount && !free || /^\d+([,.]\d{1,2})?$/.test(form.amount.replace(/[\s₽]/g, "")));

// The money of an envelope lies on accounts: a new balance takes the difference
// from an account or puts it back there.
const accountId = ref(budget.accounts[0]?.id || "");
const account = computed(() => budget.accountById[accountId.value]);
const accountOptions = computed(() => budget.accounts.map(balanceOption));
const accountShort = computed(() => change.value < 0 && account.value && -change.value > account.value.amount);
const canSave = computed(() => form.name.trim() && !busy.value && validBalance.value && !stale.value && !belowReserved.value &&
  (!free || balanceChanged.value) && (!balanceChanged.value || (account.value && !accountShort.value)));

async function save() {
  if (!canSave.value) return;
  busy.value = true;
  const payload = {
    id: item?.id || createdId.value || undefined,
    name: form.name,
    category: form.category,
    free, previousFree: shown,
    amount: free ? roundMoney(plan.value.minimum + typed.value) : balanceChanged.value ? typed.value : undefined,
    account: accountId.value
  };
  const done = await budget.saveEnvelope(payload);
  busy.value = false;
  if (done && free) return emit("done", "Свободный остаток изменён");
  if (!item && payload.id) createdId.value = payload.id;
  if (done && !item && group.value) {
    const linked = await budget.saveEnvelopeGroup({ ...group.value, members: [...group.value.members, payload.id] });
    emit("done", linked ? "Статья добавлена" : "Конверт создан отдельно. Добавьте его через настройки группы.");
    return;
  }
  if (done && item && group.value) return emit("done", "Статья сохранена");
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

async function excludeFromEnvelopes() {
  busy.value = true;
  const excluded = await budget.setAccountOnly(item, true);
  busy.value = false;
  if (excluded) emit("done", "Сумма осталась на счетах");
}
</script>

<template>
  <MobileSheet v-if="accountOnlyPrompt" title="Убрать из конвертов?" :eyebrow="item.name" @close="accountOnlyPrompt = false">
    <p><b><MobileMoney :value="item.amount" /></b> останутся на счетах. Сумма в конвертах уменьшится до <b><MobileMoney :value="roundMoney(budget.envelopeTotal - item.amount)" /></b>.</p>
    <p class="m-muted">Конверт пропадёт из списка у всей семьи. История сохранится. Вернуть его можно в настройках.</p>
    <template #footer>
      <button type="button" class="m-btn m-btn--primary" :disabled="busy" @click="excludeFromEnvelopes">Оставить только на счетах</button>
    </template>
  </MobileSheet>
  <MobileSheet v-else :title="free ? 'Свободный остаток' : item ? item.name : group ? 'Новая статья' : 'Новый конверт'" :eyebrow="free ? item.name : item?.archived ? 'В архиве' : group?.name || 'Деньги, отложенные на дело'" @close="$emit('close')">
    <button v-if="!item && !group && canGroup" type="button" class="m-text-btn" @click="emit('open', 'envelope-group')">
      <MobileIcon name="grid" :size="18" />Объединить конверты
    </button>
    <label class="m-amount-field">
      <span class="m-field-label">{{ free ? 'Сколько оставить свободными' : item ? (group ? 'Сейчас в статье' : 'Сейчас в конверте') : 'Сколько кладём сейчас' }}</span>
      <span class="m-amount-input"><input v-model="form.amount" inputmode="decimal" placeholder="0" aria-label="Остаток в рублях" :readonly="item?.archived"><span>₽</span></span>
    </label>
    <p v-if="stale" class="m-hint m-hint--flush m-hint--warn">Остаток изменился. Проверьте назначения и откройте остаток заново.</p>
    <p v-else-if="!validBalance" class="m-hint m-hint--flush m-hint--warn">Укажите сумму в рублях и копейках.</p>
    <p v-else-if="belowReserved" class="m-hint m-hint--flush m-hint--warn">Уже отложено <MobileMoney :value="plan.minimum" />. Сначала измените назначения.</p>
    <p v-else-if="free" class="m-hint m-hint--flush">На назначения останется <MobileMoney :value="plan.minimum" />. Всего в конверте будет <MobileMoney :value="roundMoney(plan.minimum + typed)" />.</p>
    <button v-if="item && !free && !item.archived" class="m-text-btn" type="button" :disabled="busy" @click="emit('open', 'envelope-reserves', { id: item.id })">
      <MobileIcon name="grid" :size="18" />{{ plan ? 'Изменить назначения' : 'Распределить остаток' }}
    </button>
    <template v-if="balanceChanged && validBalance && !belowReserved && !stale">
      <MobileDestinationPicker
        v-model="accountId"
        :label="change > 0 ? `+${fmt(change)} ₽ добавятся на счёт` : `−${fmt(change)} ₽ спишутся со счёта`"
        list-label="Карты и счета"
        placeholder="Выберите счёт"
        :options="accountOptions"
        :disabled="busy"
      />
      <p v-if="accountShort" class="m-hint m-hint--flush m-hint--warn">На «{{ account.label }}» только {{ fmt(account.amount) }} ₽ — выберите другой счёт.</p>
      <p v-else-if="item" class="m-hint m-hint--flush m-hint--warn">Ручное изменение остатка не попадает в историю.</p>
    </template>
    <label v-if="!free" class="m-field">
      <span class="m-field-label">Название</span>
      <input v-model="form.name" class="m-input" maxlength="120" placeholder="Например, еда" @keydown.enter="save">
    </label>
    <div v-if="!free" class="m-field">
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
    <div v-if="item && !free" class="m-sheet-links">
      <button v-if="canExclude" class="m-text-btn" type="button"
        :disabled="busy || balanceChanged || form.name !== item.name || form.category !== item.category"
        @click="accountOnlyPrompt = true">
        <MobileIcon name="wallet" :size="18" />Убрать из конвертов
      </button>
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
