<script setup>
import { fmt, groupOperationsByDay, monthInfo } from "~/utils/family";
import { groupEnvelopeRows } from "~/utils/envelope-groups";

const props = defineProps({ account: { type: Object, default: null } });
defineEmits(["go", "open", "select-account"]);
const strip = ref(null);
const accountPanelId = useId();
const showAllAccountOperations = ref(false);
const showArchive = ref(false);

watch(() => props.account?.id, () => {
  showAllAccountOperations.value = false;
  const row = strip.value;
  const selected = row?.querySelector('[aria-expanded="true"]');
  if (!selected) return;
  const viewport = row.getBoundingClientRect();
  const item = selected.getBoundingClientRect();
  if (item.left < viewport.left) row.scrollLeft -= viewport.left - item.left;
  if (item.right > viewport.right) row.scrollLeft += item.right - viewport.right;
}, { flush: "post" });

const budget = useFamilyBudget();
const calc = computed(() => budget.calc);
const month = computed(() => monthInfo(budget.month));
const current = computed(() => budget.current);
const actual = computed(() => budget.getPaydayBalance(current.value.month, current.value.payday));
const incomeToAllocate = computed(() => budget.otherIncome.filter(item => item.remaining > 0));
const summary = computed(() => {
  const payouts = [...budget.calendarPaydays].reverse().map(pay => {
    const receipt = budget.getPaydayActual(pay.month, pay.payday);
    return {
      key: pay.payday, title: `Выплата ${pay.payday}‑го`, icon: "calendar",
      tone: pay.payday === 20 ? "purple" : "cyan",
      amount: receipt?.received ?? pay.salary,
      caption: receipt ? "Получено" : "Ожидается"
    };
  });
  return [...payouts, {
    key: "goals", title: "На цели", icon: "target", tone: "green",
    amount: calc.value.goalAllocated, caption: "По плану"
  }];
});
const actions = computed(() => [
  { type: "deposit", label: "Пополнение", icon: "plus" },
  { type: "purchase", label: "Покупка", icon: "minus" },
  { type: "account_transfer", label: "Перевод", icon: "transfer", disabled: budget.accounts.length < 2 }
]);

const statusChip = computed(() => ({
  saving: { text: "Сохраняю…", tone: "m-dot--busy" },
  offline: { text: "Нет связи", tone: "m-dot--off" }
}[budget.status]));

// The account itself is not repeated in its own history.
const accountHistory = computed(() => {
  const id = props.account?.id;
  if (!id) return [];
  return budget.operations.filter(item => item.accountId === id || item.toAccountId === id).map(item => ({
    ...item,
    account: item.type === "account_transfer" ? item.account : "",
    amountSign: item.type === "deposit" || item.toAccountId === id ? "+" : "−"
  }));
});
const accountAllocation = computed(() => {
  const breakdown = budget.accountBreakdowns[props.account?.id];
  if (!breakdown || !budget.envelopeGroups.length || props.account.manualBreakdown) return breakdown;
  // Use only the rows in this section, preserving each account's own share.
  const grouped = rows => groupEnvelopeRows(rows, budget.envelopeGroups);
  return {
    ...breakdown, items: grouped(breakdown.items),
    group: breakdown.group && { ...breakdown.group, items: grouped(breakdown.group.items) },
    unlinked: grouped(breakdown.unlinked || [])
  };
});

const top = computed(() => budget.categoryTotals[0]);
const topShare = computed(() => (calc.value.expenses ? Math.round(top.value.amount / calc.value.expenses * 100) : 0));
const recent = computed(() => groupOperationsByDay(showAllAccountOperations.value ? accountHistory.value : accountHistory.value.slice(0, 3)));
</script>

<template>
  <div class="m-page">
    <div class="m-home-head">
      <header class="m-top m-home-top">
        <button class="m-avatar" type="button" aria-label="Настройки" @click="$emit('go', 'settings')">
          <MobileIcon name="family" :size="24" />
        </button>
        <button class="m-top-title" type="button" @click="$emit('open', 'month')">
          <span class="m-top-hello">{{ budget.household?.name || 'Семейный бюджет' }}</span>
          <span class="m-top-main"><span class="m-home-month">{{ month.title }} <b>{{ month.year }}</b></span><MobileIcon name="chevron-down" :size="18" /></span>
        </button>
        <span v-if="statusChip" class="m-chip m-home-status" :title="statusChip.text">
          <i class="m-dot" :class="statusChip.tone" />
          <span class="m-home-status-text">{{ statusChip.text }}</span>
        </span>
        <MobileThemeToggle />
      </header>

      <div class="m-home-income-bar">
        <button class="m-account-add" type="button" @click="$emit('open', 'income')">
          <MobileIcon name="plus" :size="17" />Добавить доход
        </button>
      </div>
      <ul class="m-overview-summary" aria-label="Выплаты и цели">
        <li v-for="item in summary" :key="item.key" class="m-overview-summary-item" :class="'m-overview-summary-item--' + item.tone">
          <span class="m-overview-summary-icon"><MobileIcon :name="item.icon" :size="15" /></span>
          <span class="m-overview-summary-title">{{ item.title }}</span>
          <strong><MobileMoney :value="item.amount" /></strong>
          <span class="m-overview-summary-caption">{{ item.caption }}</span>
        </li>
      </ul>

      <button
        v-if="budget.freeEnvelope"
        type="button"
        class="m-overview-balance m-overview-income-balance"
        :aria-label="`Свободный остаток, ${fmt(budget.freeEnvelope.amount)} ₽`"
        @click="$emit('open', 'envelope-article', { id: budget.freeEnvelope.id, standalone: true })"
      >
        <span class="m-overview-income-source">Свободный остаток</span>
        <span class="m-overview-amount" aria-live="polite"><MobileMoney :value="budget.freeEnvelope.amount" /></span>
        <MobileIcon name="chevron-right" :size="16" />
      </button>
      <section v-else class="m-overview-balance" :aria-label="budget.homeReserves.length ? 'Остаток зарплаты' : 'Свободный остаток'">
        <div>
          <h1>{{ budget.homeReserves.length ? 'Остаток зарплаты' : 'Свободный остаток' }}</h1>
          <p v-if="actual?.remaining < 0" class="m-overview-short">Не хватает <MobileMoney :value="-actual.remaining" /></p>
          <p v-else-if="!actual" class="m-overview-balance-hint">Выплата ещё не указана</p>
        </div>
        <p class="m-overview-amount" aria-live="polite">
          <MobileMoney v-if="actual" :value="Math.max(0, actual.remaining)" />
          <span v-else>—</span>
        </p>
      </section>
      <button
        v-for="plan in budget.homeReserves"
        :key="plan.id"
        type="button"
        class="m-overview-balance m-overview-income-balance"
        :aria-label="`Свободный остаток в «${plan.name}», ${fmt(plan.free)} ₽`"
        @click="$emit('open', 'envelope-article', { id: plan.id, free: true })"
      >
        <span class="m-overview-income-source">Свободный остаток<br>
          <span class="m-overview-balance-hint">{{ plan.name }}</span>
        </span>
        <span class="m-overview-amount"><MobileMoney :value="plan.free" /></span>
        <MobileIcon name="chevron-right" :size="16" />
      </button>
      <button
        v-for="item in incomeToAllocate"
        :key="item.id"
        class="m-overview-balance m-overview-income-balance"
        type="button"
        :aria-label="`Распределить доход «${item.source}», осталось ${fmt(item.remaining)} ₽`"
        @click="$emit('open', 'income-allocation', { incomeId: item.id })"
      >
        <span class="m-overview-income-source">{{ item.source }}</span>
        <span class="m-overview-amount"><MobileMoney :value="item.remaining" /></span>
        <MobileIcon name="chevron-right" :size="16" />
      </button>
    </div>

    <section class="m-overview-accounts" aria-label="Карты и счета">
      <header class="m-account-bar">
        <h2 class="m-h2"><b>Карты и счета</b></h2>
        <button class="m-account-add" type="button" aria-label="Добавить карту или счёт" @click="$emit('open', 'money-account')">
          <MobileIcon name="plus" :size="17" />Добавить
        </button>
      </header>
      <div v-if="budget.accounts.length" ref="strip" class="m-account-strip" role="group" aria-label="Выбор карты или счёта">
        <button
          v-for="item in budget.accounts"
          :key="item.id"
          class="m-account-tab"
          type="button"
          :aria-expanded="item.id === account?.id"
          :aria-controls="item.id === account?.id ? accountPanelId : undefined"
          @click="$emit('select-account', item.id === account?.id ? '' : item.id)"
        >
          <span class="m-account-tab-icon" :class="{ 'm-account-tab-icon--card': item.kind === 'card' }">
            <MobileIcon :name="item.icon" :size="15" />
          </span>
          <span class="m-account-tab-name" :title="item.name">{{ item.name }}</span>
          <span v-if="item.subtitle" class="m-account-tab-subtitle" :title="item.subtitle">{{ item.subtitle }}</span>
          <strong><MobileMoney :value="item.amount" /></strong>
        </button>
      </div>

      <div v-if="account" :id="accountPanelId" class="m-overview-account-details" role="region" :aria-label="'Счёт «' + account.label + '»'">
        <section v-if="accountAllocation" class="m-card m-account-breakdown" aria-label="На что лежат деньги">
          <div class="m-account-breakdown-head">
            <h3 class="m-h2"><b>На что лежат деньги</b></h3>
            <button
              v-if="account.manualBreakdown !== undefined"
              class="m-text-btn"
              type="button"
              aria-label="Изменить назначения"
              @click="$emit('open', 'account-breakdown', { id: account.id })"
            ><MobileIcon name="edit" :size="15" />Изменить</button>
          </div>
          <ul v-if="account.amount > 0" class="m-list">
            <li v-for="item in accountAllocation.items" :key="item.id" class="m-account-breakdown-row">
              <span class="m-account-breakdown-icon" :style="{ '--c': item.color }"><MobileIcon :name="item.icon" :size="15" /></span>
              <span class="m-account-breakdown-name">
                {{ item.name }}
                <small v-if="item.envelope">{{ item.envelope }}</small>
              </span>
              <MobileMoney :value="item.amount" />
            </li>
            <li v-if="accountAllocation.group" :key="account.id" class="m-account-group">
              <details open>
                <summary class="m-account-breakdown-row">
                  <span class="m-account-breakdown-icon"><MobileIcon name="chevron-down" :size="15" /></span>
                  <span class="m-account-breakdown-name">
                    Остальные конверты
                    <small>Полные остатки по всем счетам</small>
                  </span>
                </summary>
                <ul class="m-list" aria-label="Полные остатки в конвертах">
                  <li v-for="item in accountAllocation.group.items" :key="item.id" class="m-account-breakdown-row">
                    <span class="m-account-breakdown-icon" :style="{ '--c': item.color }"><MobileIcon :name="item.icon" :size="15" /></span>
                    <span class="m-account-breakdown-name">{{ item.name }}</span>
                    <MobileMoney :value="item.amount" />
                  </li>
                </ul>
              </details>
            </li>
            <li v-if="accountAllocation.unknown > 0" class="m-account-breakdown-row m-account-breakdown-unknown">
              <span class="m-account-breakdown-icon"><MobileIcon name="wallet" :size="15" /></span>
              <span class="m-account-breakdown-name">На счёте без уточнения</span>
              <MobileMoney :value="accountAllocation.unknown" />
            </li>
          </ul>
          <p v-else class="m-muted">На счёте пока нет денег.</p>
          <details v-if="accountAllocation.unlinked?.length" :key="account.id" class="m-account-unlinked" open>
            <summary>Конверты без привязки к счёту <MobileIcon name="chevron-down" :size="16" /></summary>
            <ul class="m-list" aria-label="Суммы в конвертах без привязки к счёту">
              <li v-for="item in accountAllocation.unlinked" :key="item.id" class="m-account-breakdown-row">
                <span class="m-account-breakdown-icon" :style="{ '--c': item.color }"><MobileIcon :name="item.icon" :size="15" /></span>
                <span class="m-account-breakdown-name">
                  {{ item.name }}
                  <small v-if="item.envelope">{{ item.envelope }}</small>
                </span>
                <MobileMoney :value="item.amount" />
              </li>
            </ul>
          </details>
          <p v-if="account.manualBreakdown === undefined" class="m-muted">Редактирование появится после обновления сервера.</p>
        </section>
        <p v-if="account.description" class="m-account-description">{{ account.description }}</p>
        <div class="m-overview-actions" role="group" aria-label="Новая операция">
          <button
            v-for="action in actions"
            :key="action.type"
            class="m-overview-action"
            type="button"
            :disabled="action.disabled"
            @click="$emit('open', 'operation', { type: action.type, account: account.id })"
          >
            <span><MobileIcon :name="action.icon" :size="19" /></span>{{ action.label }}
          </button>
        </div>

        <section class="m-card m-overview-history" aria-label="Последние операции">
          <header class="m-card-row">
            <h3 class="m-h2"><b>История операций</b></h3>
            <div class="m-overview-history-tools">
              <button
                v-if="accountHistory.length > 3"
                class="m-link"
                type="button"
                :aria-expanded="showAllAccountOperations"
                @click="showAllAccountOperations = !showAllAccountOperations"
              >
                {{ showAllAccountOperations ? 'Свернуть' : 'Все операции' }}
                <MobileIcon :name="showAllAccountOperations ? 'chevron-up' : 'chevron-down'" :size="16" />
              </button>
              <button type="button" class="m-overview-account-edit" aria-label="Настроить карту или счёт" @click="$emit('open', 'money-account', account)">
                <MobileIcon name="edit" :size="17" />
              </button>
            </div>
          </header>
          <template v-if="recent.length">
            <div v-for="group in recent" :key="group.day" class="m-overview-history-day">
              <h4 class="m-day-label">{{ group.label }}</h4>
              <ul class="m-list">
                <li v-for="item in group.items" :key="item.id"><MobileOperation :item="item" /></li>
              </ul>
            </div>
          </template>
          <p v-else class="m-muted">По этому счёту пока нет операций.</p>
        </section>
      </div>

      <template v-if="budget.archivedAccounts.length">
        <button class="m-disclosure" type="button" :aria-expanded="showArchive" @click="showArchive = !showArchive">
          <span>В архиве · {{ budget.archivedAccounts.length }}</span>
          <MobileIcon :name="showArchive ? 'chevron-up' : 'chevron-down'" :size="20" />
        </button>
        <ul v-if="showArchive" class="m-list m-list--card">
          <li v-for="item in budget.archivedAccounts" :key="item.id" class="m-row is-done">
            <span class="m-row-icon m-row-icon--sm" :style="{ color: item.color }"><MobileIcon name="archive" :size="20" /></span>
            <button class="m-row-main" type="button" @click="$emit('open', 'money-account', item)">
              <span class="m-row-title">{{ item.name }}</span>
              <span class="m-row-meta">{{ item.subtitle || item.kindLabel }}</span>
            </button>
            <button class="m-chip m-chip--button m-chip--sm" type="button" @click="budget.setAccountArchived(item.id, false)">Вернуть</button>
          </li>
        </ul>
      </template>
    </section>

    <button class="m-card m-insight" type="button" @click="$emit('go', 'analytics')">
      <span class="m-card-row">
        <span class="m-label">Куда уходит <b>зарплата</b></span>
        <span class="m-insight-value"><MobileMoney :value="calc.expenses" /></span>
      </span>
      <span class="m-bar">
        <i v-for="item in budget.categoryTotals" :key="item.key" :style="{ flexGrow: item.amount, background: item.color }" />
      </span>
      <span class="m-insight-foot">
        <template v-if="top">Больше всего — {{ top.label.toLowerCase() }}, {{ topShare }}%</template>
        <template v-else>Расходов пока нет</template>
        <MobileIcon name="chevron-right" :size="18" />
      </span>
    </button>
  </div>
</template>
