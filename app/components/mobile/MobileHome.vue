<script setup>
import { fmtPrecise, groupOperationsByDay, monthInfo } from "~/utils/family";
import { moneyAccountLabel } from "~/utils/money-accounts";

const props = defineProps({ account: { type: Object, default: null } });
const emit = defineEmits(["go", "open", "select-account"]);
const strip = ref(null);
const accountPanelId = useId();
const showAllAccountOperations = ref(false);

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
const actions = [
  { type: "deposit", label: "Доход", icon: "plus" },
  { type: "purchase", label: "Расход", icon: "minus" },
  { type: "transfer", label: "Перевод", icon: "transfer" }
];

const statusChip = computed(() => ({
  saving: { text: "Сохраняю…", tone: "m-dot--busy" },
  offline: { text: "Нет связи", tone: "m-dot--off" }
}[budget.status]));

const accountNames = computed(() => Object.fromEntries(budget.moneyAccounts.map(item => [item.id, moneyAccountLabel(item)])));
const accountReserves = computed(() => {
  if (!props.account?.reserved) return [];
  return [...budget.envelopes, ...budget.archivedEnvelopes].flatMap(envelope => {
    const source = envelope.sources.find(item => item.id === props.account.id);
    return source ? [{ ...envelope, amount: source.amount }] : [];
  });
});
const accountHistory = computed(() => {
  const id = props.account?.id;
  if (!id) return [];
  return budget.accountOperations.filter(item => item.account === id || item.to_account === id).map(item => ({
    ...item,
    type: item.fromEnvelope ? "transfer" : item.type,
    envelope: item.fromEnvelope ? item.relatedEnvelope : accountNames.value[item.account],
    toEnvelope: item.fromEnvelope ? accountNames.value[item.account] : item.relatedEnvelope || accountNames.value[item.to_account],
    icon: "card",
    color: "var(--m-purple-light)",
    amountSign: item.type === "deposit" || item.to_account === id ? "+" : "−"
  }));
});

function openOperation(type) {
  if (props.account) emit("open", "money-operation", { account: props.account, type });
}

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
          <strong><MobileMoney :value="item.amount" precise /></strong>
          <span class="m-overview-summary-caption">{{ item.caption }}</span>
        </li>
      </ul>

      <section class="m-overview-balance" aria-label="Свободный остаток">
        <div>
          <h1>Свободный остаток</h1>
          <p v-if="actual?.remaining < 0" class="m-overview-short">Не хватает <MobileMoney :value="-actual.remaining" precise /></p>
          <p v-else-if="!actual" class="m-overview-balance-hint">Выплата ещё не указана</p>
        </div>
        <p class="m-overview-amount" aria-live="polite">
          <MobileMoney v-if="actual" :value="Math.max(0, actual.remaining)" precise />
          <span v-else>—</span>
        </p>
      </section>
      <button
        v-for="item in incomeToAllocate"
        :key="item.id"
        class="m-overview-balance m-overview-income-balance"
        type="button"
        :aria-label="`Распределить доход «${item.source}», осталось ${fmtPrecise(item.remaining)} ₽`"
        @click="$emit('open', 'income-allocation', { incomeId: item.id })"
      >
        <span class="m-overview-income-source">{{ item.source }}</span>
        <span class="m-overview-amount"><MobileMoney :value="item.remaining" precise /></span>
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
      <div v-if="budget.moneyAccounts.length" ref="strip" class="m-account-strip" role="group" aria-label="Выбор карты или счёта">
        <button
          v-for="item in budget.moneyAccounts"
          :key="item.id"
          class="m-account-tab"
          type="button"
          :aria-expanded="item.id === account?.id"
          :aria-controls="item.id === account?.id ? accountPanelId : undefined"
          @click="$emit('select-account', item.id === account?.id ? '' : item.id)"
        >
          <span class="m-account-tab-icon" :class="{ 'm-account-tab-icon--card': item.kind === 'card' }">
            <MobileIcon :name="item.kind === 'card' ? 'card' : 'wallet'" :size="15" />
          </span>
          <span class="m-account-tab-name" :title="item.name">{{ item.name }}</span>
          <span v-if="item.subtitle" class="m-account-tab-subtitle" :title="item.subtitle">{{ item.subtitle }}</span>
          <strong><MobileMoney :value="item.balance" :sign="item.balance < 0 ? '−' : ''" precise /></strong>
          <span v-if="item.reserved" class="m-account-tab-available">
            Свободно <MobileMoney :value="item.available" :sign="item.available < 0 ? '−' : ''" precise />
          </span>
        </button>
      </div>

      <div v-if="account" :id="accountPanelId" class="m-overview-account-details" role="region" :aria-label="'Операции по счёту «' + moneyAccountLabel(account) + '»'">
        <div class="m-overview-actions" role="group" aria-label="Новая операция">
          <button
            v-for="action in actions"
            :key="action.type"
            class="m-overview-action"
            type="button"
            @click="openOperation(action.type)"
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
        <section v-if="accountReserves.length" class="m-card m-account-reserves" aria-label="Распределено по конвертам">
          <h3 class="m-h2"><b>В конвертах</b></h3>
          <ul class="m-list">
            <li v-for="item in accountReserves" :key="item.id" class="m-card-row">
              <span>{{ item.name }}</span>
              <b><MobileMoney :value="item.amount" precise /></b>
            </li>
          </ul>
        </section>
      </div>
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
