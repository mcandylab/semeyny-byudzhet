<script setup>
import { fmt, monthInfo, plural } from "~/utils/family";
import { envelopeAccountSplits } from "~/utils/account-breakdown";

const emit = defineEmits(["go", "open"]);

const PAGE = 40;
const budget = useFamilyBudget();
const month = computed(() => monthInfo(budget.month));
const swiped = ref("");
const busy = ref("");
const limit = ref(PAGE);
const showArchive = ref(false);
const { listEvents, rowProps, triggerProps, blocksClick } = useListReorder(budget.moveEnvelope);
const envelopes = computed(() => budget.envelopeRows.map(item => {
  const plan = budget.reserves[item.id];
  if (!plan) return item;
  const purposes = [...item.purposes, ...plan.items.map(row => ({ ...row, local: true }))];
  return { ...item, plan, purposes };
}).sort((a, b) => Number(a.amount === 0) - Number(b.amount === 0)));
const collapsed = ref(new Set());

// Settings made before the family shared them, counted for the offer to take them over.
const sharing = ref(false);
const local = computed(() => {
  const found = budget.localSettings;
  return found && [
    [found.groups, ["объединённый конверт", "объединённых конверта", "объединённых конвертов"]],
    [found.reserves, ["распределение", "распределения", "распределений"]],
    [found.account_only, ["скрытый конверт", "скрытых конверта", "скрытых конвертов"]]
  ].filter(([list]) => list.length).map(([list, forms]) => plural(list.length, forms)).join(", ");
});
async function shareLocal() {
  sharing.value = true;
  await budget.shareLocalSettings();
  sharing.value = false;
}
const accountSplits = computed(() => envelopeAccountSplits(budget.accounts, budget.envelopes, budget.accountBreakdowns));
function shortAccountName(account) {
  const short = account.name.replace(/,\s*семейный сч[её]т$/iu, "").replace(/ Алены$/u, " Алёны");
  return budget.accounts.some(other => other.id !== account.id && (other.name === account.name || other.name === short))
    ? account.label : short;
}
const share = item => (item.amount && budget.envelopeTotal ? Math.max(1, Math.round(item.amount / budget.envelopeTotal * 100)) : 0);
const actions = [
  { type: "purchase", label: "Покупка", icon: "minus" },
  { type: "deposit", label: "Пополнение", icon: "plus" },
  { type: "transfer", label: "Перевод", icon: "transfer" }
];
const canTransfer = computed(() => budget.envelopes.length > 1 || budget.accounts.length > 1);

function openEnvelope(event, item) {
  if (blocksClick(event)) return;
  if (!item.articles && !item.plan) return emit("open", "operation", { envelope: item.id });
  if (collapsed.value.has(item.id)) collapsed.value.delete(item.id);
  else collapsed.value.add(item.id);
}

// The newest operations first, a page at a time, still grouped by day.
const groups = computed(() => {
  let left = limit.value;
  const result = [];
  for (const group of budget.operationGroups) {
    if (left <= 0) break;
    const items = group.items.slice(0, left);
    left -= items.length;
    result.push({ ...group, items });
  }
  return result;
});
const hasMore = computed(() => budget.operations.length > limit.value);

function toggleSwipe(id) {
  swiped.value = swiped.value === id ? "" : id;
}

let touch = null;
function touchStart(event, id) {
  touch = { id, x: event.touches[0].clientX, y: event.touches[0].clientY };
}
function touchEnd(event) {
  if (!touch) return;
  const dx = event.changedTouches[0].clientX - touch.x;
  const dy = event.changedTouches[0].clientY - touch.y;
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) swiped.value = dx < 0 ? touch.id : "";
  touch = null;
}

async function undo(item) {
  busy.value = item.id;
  const done = await budget.undoOperation(item.id);
  busy.value = "";
  if (!done) return;
  swiped.value = "";
  budget.notify({
    deposit: `Пополнение отменено: −${fmt(item.amount)} ₽ из «${item.envelope}»`,
    purchase: `Покупка отменена: ${fmt(item.amount)} ₽ вернулись в «${item.envelope}»`,
    transfer: `Перевод отменён: ${fmt(item.amount)} ₽ вернулись в «${item.envelope}»`,
    account_transfer: `Перевод отменён: ${fmt(item.amount)} ₽ вернулись на «${item.account}»`
  }[item.type]);
}
</script>

<template>
  <div class="m-page">
    <section class="m-panel">
      <p v-if="budget.accountOnly.length" class="m-label">Сейчас в <b>конвертах</b></p>
      <p v-else class="m-label">Сейчас <b>отложено</b></p>
      <p class="m-display"><MobileMoney :value="budget.envelopeTotal" /></p>
      <div class="m-chips-row">
        <span v-if="budget.monthFlow" class="m-chip m-chip--sm" :class="budget.monthFlow > 0 ? 'm-chip--green' : 'm-chip--warn'">
          <MobileIcon name="trend" :size="14" />{{ budget.monthFlow > 0 ? '+' : '−' }}{{ fmt(budget.monthFlow) }} ₽ в {{ month.prepositional }}
        </span>
        <span class="m-chip m-chip--sm">{{ plural(envelopes.length, ['конверт', 'конверта', 'конвертов']) }}</span>
      </div>
      <p v-if="budget.accountOnly.length" class="m-panel-hint">Здесь учтены только конверты из списка. Все деньги на картах и счетах видны в обзоре.</p>
      <p v-else class="m-panel-hint">Это уже имеющиеся деньги. Они не прибавляются к свободному остатку от будущей зарплаты.</p>
    </section>

    <section v-if="local" class="m-card m-mt m-share-local" aria-label="Настройки конвертов из этого браузера">
      <h2 class="m-h2"><b>Настройки только в этом браузере</b></h2>
      <p class="m-muted">Остальная семья их не видит: {{ local }}. Суммы при переносе не изменятся.</p>
      <button class="m-btn m-btn--primary" type="button" :disabled="sharing" @click="shareLocal">{{ sharing ? 'Переношу…' : 'Перенести для всей семьи' }}</button>
      <button class="m-text-btn" type="button" :disabled="sharing" @click="budget.dismissLocalSettings()">Не переносить</button>
    </section>

    <div class="m-bar m-bar--lg m-mt" aria-hidden="true">
      <i v-for="item in envelopes" :key="item.id" :style="{ flexGrow: item.amount, background: item.color }" />
    </div>

    <div class="m-overview-actions" role="group" aria-label="Новая операция">
      <button
        v-for="action in actions"
        :key="action.type"
        class="m-overview-action"
        type="button"
        :disabled="action.type === 'transfer' && !canTransfer"
        @click="$emit('open', 'operation', { type: action.type })"
      >
        <span><MobileIcon :name="action.icon" :size="19" /></span>{{ action.label }}
      </button>
    </div>

    <div class="m-section-head m-envelope-list-head">
      <h2 class="m-h2">Мои <b>конверты</b></h2>
      <button class="m-text-btn" type="button" @click="$emit('open', 'envelope', { isNew: true })"><MobileIcon name="plus" :size="18" />Новый конверт</button>
    </div>
    <ul
      v-if="envelopes.length"
      class="m-list m-list--card m-envelope-list"
      aria-label="Мои конверты"
      v-on="listEvents"
    >
      <li
        v-for="item in envelopes"
        :key="item.id"
        class="m-envelope-row"
        v-bind="rowProps(item.anchorId || item.id, String(item.amount === 0))"
      >
        <button
          type="button"
          class="m-envelope-row-main"
          :aria-label="item.articles || item.plan ? `Конверт «${item.name}», остаток ${fmt(item.amount)} ₽` : `Операция с конвертом «${item.name}», остаток ${fmt(item.amount)} ₽`"
          :aria-expanded="item.articles || item.plan ? !collapsed.has(item.id) : undefined"
          v-bind="triggerProps"
          @click="openEnvelope($event, item)"
        >
          <span class="m-row-icon m-row-icon--sm m-envelope-row-icon" :style="{ '--c': item.color }"><MobileIcon :name="item.icon" :size="20" /></span>
          <span class="m-row-main">
            <span class="m-row-title">{{ item.name }}</span>
            <span v-if="item.articles || item.plan" class="m-row-meta">
              {{ item.articles ? plural(item.articles.length, ['статья', 'статьи', 'статей']) : plural(item.purposes.length, ['назначение', 'назначения', 'назначений']) }}
              <MobileIcon :name="collapsed.has(item.id) ? 'chevron-down' : 'chevron-up'" :size="14" />
            </span>
            <span v-else-if="share(item)" class="m-row-meta">{{ share(item) }}% от отложенного</span>
          </span>
          <span class="m-row-amount"><MobileMoney :value="item.amount" /></span>
        </button>
        <button class="m-envelope-row-edit" type="button" :aria-label="`Настроить конверт «${item.name}»`" @click="$emit('open', item.articles ? 'envelope-group' : 'envelope', item)">
          <MobileIcon name="dots" :size="20" />
        </button>
        <ul v-if="accountSplits[item.id]" class="m-list m-envelope-accounts" :aria-label="`Где лежат деньги конверта «${item.name}»`">
          <li v-for="{ account, amount } in accountSplits[item.id]" :key="account.id">
            <button type="button" :aria-label="`Потратить из «${item.name}» со счёта «${account.label}», доступно ${fmt(amount)} ₽`"
              @click="$emit('open', 'operation', { envelope: item.id, account: account.id })">
              <MobileIcon :name="account.icon" :size="16" :style="{ color: account.color }" />
              <span :title="account.label">{{ shortAccountName(account) }}</span>
              <MobileMoney :value="amount" />
              <MobileIcon name="chevron-right" :size="14" />
            </button>
          </li>
        </ul>
        <div v-if="item.articles" v-show="!collapsed.has(item.id)" class="m-envelope-articles">
          <ul class="m-list" :aria-label="`Статьи конверта «${item.name}»`">
            <li v-for="article in item.articles" :key="article.id">
              <button class="m-envelope-article" type="button" :aria-label="`${article.name}, остаток ${fmt(article.amount)} ₽`"
                @click="$emit('open', 'envelope-article', { id: article.id })">
                <span>{{ article.name }}</span>
                <MobileMoney :class="{ 'm-muted': !article.amount }" :value="article.amount" />
                <MobileIcon name="chevron-right" :size="16" />
              </button>
            </li>
          </ul>
          <button type="button" class="m-text-btn" @click="$emit('open', 'envelope', { groupId: item.id, isNew: true })">
            <MobileIcon name="plus" :size="16" />Добавить статью
          </button>
        </div>
        <div v-else-if="item.plan || item.purposes.length" v-show="!collapsed.has(item.id)" :class="item.plan ? 'm-envelope-articles' : 'm-envelope-purposes'">
          <p v-if="!item.plan" class="m-field-label">На что отложено</p>
          <ul class="m-list" :aria-label="`На что отложено в «${item.name}»`">
            <li v-for="purpose in item.purposes" :key="purpose.id">
              <button
                type="button"
                :class="item.plan ? 'm-envelope-article' : 'm-envelope-purpose'"
                :disabled="purpose.local && (!purpose.amount || !!item.plan.shortage)"
                @click="$emit('open', 'operation', { type: 'purchase', envelope: item.id, [purpose.local ? 'reserveId' : 'purposeDeposit']: purpose.id })"
              >
                <span>{{ purpose.name }}</span>
                <MobileMoney :value="purpose.amount" />
                <MobileIcon name="chevron-right" :size="16" />
              </button>
            </li>
            <li v-if="item.plan?.free > 0">
              <button type="button" class="m-envelope-article m-envelope-free"
                :aria-label="`Свободный остаток в «${item.name}», ${fmt(item.plan.free)} ₽`"
                @click="$emit('open', 'envelope-article', { id: item.id, free: true })">
                <span>Свободный остаток</span>
                <MobileMoney :value="item.plan.free" />
                <MobileIcon name="chevron-right" :size="16" />
              </button>
            </li>
          </ul>
          <template v-if="item.plan">
            <p v-if="item.plan.shortage" class="m-hint m-hint--warn">На назначения не хватает <MobileMoney :value="item.plan.shortage" /></p>
            <button type="button" class="m-text-btn" @click="$emit('open', 'operation', { type: 'deposit', envelope: item.id })">
              <MobileIcon name="plus" :size="16" />Пополнить конверт
            </button>
            <button type="button" class="m-text-btn" @click="$emit('open', 'envelope-reserves', { id: item.id })">
              <MobileIcon name="edit" :size="16" />Изменить назначения
            </button>
          </template>
          <p v-else-if="item.unassigned > 0" class="m-row-meta">Без назначения · <MobileMoney :value="item.unassigned" /></p>
        </div>
      </li>
    </ul>
    <p v-else class="m-empty">У вас пока нет конвертов.</p>

    <template v-if="budget.archivedEnvelopes.length">
      <button class="m-disclosure" type="button" :aria-expanded="showArchive" @click="showArchive = !showArchive">
        <span>В архиве · {{ budget.archivedEnvelopes.length }}</span>
        <MobileIcon :name="showArchive ? 'chevron-up' : 'chevron-down'" :size="20" />
      </button>
      <ul v-if="showArchive" class="m-list m-list--card">
        <li v-for="item in budget.archivedEnvelopes" :key="item.id" class="m-row is-done">
          <span class="m-row-icon m-row-icon--sm" :style="{ color: item.color }"><MobileIcon name="archive" :size="20" /></span>
          <button class="m-row-main" type="button" @click="$emit('open', 'envelope', item)">
            <span class="m-row-title">{{ item.name }}</span>
            <span class="m-row-meta"><MobileMoney :value="item.amount" /></span>
          </button>
          <button class="m-chip m-chip--button m-chip--sm" type="button" @click="budget.setEnvelopeArchived(item.id, false)">Вернуть</button>
        </li>
      </ul>
    </template>

    <div class="m-section-head"><h2 class="m-h2">История <b>операций</b></h2></div>
    <template v-if="groups.length">
      <p class="m-hint m-hint--flush">Смахните операцию влево, чтобы отменить её. Деньги вернутся туда, где были.</p>
      <section v-for="group in groups" :key="group.day">
        <p class="m-day-label">{{ group.label }}</p>
        <ul class="m-list">
          <li v-for="item in group.items" :key="item.id" class="m-swipe" :class="{ open: swiped === item.id }">
            <button class="m-swipe-action" type="button" :tabindex="swiped === item.id ? 0 : -1" :disabled="busy === item.id" @click="undo(item)">
              <MobileIcon name="undo" :size="20" />Отменить
            </button>
            <button
              class="m-swipe-row"
              type="button"
              :aria-expanded="swiped === item.id"
              @click="toggleSwipe(item.id)"
              @touchstart.passive="touchStart($event, item.id)"
              @touchend="touchEnd"
            >
              <MobileOperation :item="item" />
            </button>
          </li>
        </ul>
      </section>
      <button v-if="hasMore" class="m-add-row" type="button" @click="limit += PAGE">Показать ещё</button>
    </template>
    <p v-else class="m-empty">Здесь появятся покупки, пополнения и переводы.</p>
  </div>
</template>
