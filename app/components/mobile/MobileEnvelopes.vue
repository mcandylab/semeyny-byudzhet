<script setup>
import { fmt, fmtPrecise, monthInfo, plural } from "~/utils/family";

const emit = defineEmits(["go", "open"]);

const PAGE = 40;
const budget = useFamilyBudget();
const month = computed(() => monthInfo(budget.month));
const swiped = ref("");
const busy = ref("");
const limit = ref(PAGE);
const showArchive = ref(false);
const { listEvents, rowProps, triggerProps, blocksClick } = useListReorder(budget.moveEnvelope);
const envelopes = computed(() => [...budget.envelopes].sort((a, b) => Number(a.amount === 0) - Number(b.amount === 0)));
const share = item => (item.amount && budget.calc.balances ? Math.max(1, Math.round(item.amount / budget.calc.balances * 100)) : 0);
const actions = [
  { type: "purchase", label: "Покупка", icon: "minus" },
  { type: "deposit", label: "Пополнение", icon: "plus" },
  { type: "transfer", label: "Перевод", icon: "transfer" }
];
const canTransfer = computed(() => envelopes.value.length > 1 || (envelopes.value.length > 0 && budget.moneyAccounts.length > 0));

function openEnvelope(event, id) {
  if (!blocksClick(event)) emit("open", "operation", { envelope: id });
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
    transfer: `Перевод отменён: ${fmt(item.amount)} ₽ вернулись в «${item.envelope}»`
  }[item.type]);
}
</script>

<template>
  <div class="m-page">
    <section class="m-panel">
      <p class="m-label">Сейчас <b>отложено</b></p>
      <p class="m-display"><MobileMoney :value="budget.calc.balances" /></p>
      <div class="m-chips-row">
        <span v-if="budget.monthFlow" class="m-chip m-chip--sm" :class="budget.monthFlow > 0 ? 'm-chip--green' : 'm-chip--warn'">
          <MobileIcon name="trend" :size="14" />{{ budget.monthFlow > 0 ? '+' : '−' }}{{ fmt(budget.monthFlow) }} ₽ в {{ month.prepositional }}
        </span>
        <span class="m-chip m-chip--sm">{{ plural(budget.envelopes.length, ['конверт', 'конверта', 'конвертов']) }}</span>
      </div>
      <p class="m-panel-hint">Это уже имеющиеся деньги. Они не прибавляются к свободному остатку от будущей зарплаты.</p>
    </section>

    <div class="m-bar m-bar--lg m-mt" aria-hidden="true">
      <i v-for="item in budget.envelopes" :key="item.id" :style="{ flexGrow: item.amount, background: item.color }" />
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
        v-bind="rowProps(item.id, String(item.amount === 0))"
      >
        <button
          type="button"
          class="m-envelope-row-main"
          :aria-label="`Операция с конвертом «${item.name}», остаток ${fmtPrecise(item.amount)} ₽`"
          v-bind="triggerProps"
          @click="openEnvelope($event, item.id)"
        >
          <span class="m-row-icon m-row-icon--sm m-envelope-row-icon" :style="{ '--c': item.color }"><MobileIcon :name="item.icon" :size="20" /></span>
          <span class="m-row-main">
            <span class="m-row-title">{{ item.name }}</span>
            <span v-for="source in item.sources" :key="source.id" class="m-row-meta m-envelope-source">
              {{ source.name }} <MobileMoney :value="source.amount" precise />
            </span>
            <span v-if="!item.sources.length && share(item)" class="m-row-meta">{{ share(item) }}% от отложенного</span>
          </span>
          <span class="m-row-amount"><MobileMoney :value="item.amount" precise /></span>
        </button>
        <button class="m-envelope-row-edit" type="button" :aria-label="`Настроить конверт «${item.name}»`" @click="$emit('open', 'envelope', item)">
          <MobileIcon name="dots" :size="20" />
        </button>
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
