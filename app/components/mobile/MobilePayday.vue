<script setup>
import { dateKey } from "~/utils/budget";
import { fmt, fmtPrecise, longDate, monthInfo, paydayDates } from "~/utils/family";

const props = defineProps({ payday: { type: Number, default: 20 } });
defineEmits(["go", "open"]);

const budget = useFamilyBudget();
const month = computed(() => monthInfo(budget.month));
const pay = computed(() => budget.calendarPaydays.find(item => item.payday === props.payday));
const dates = computed(() => paydayDates(pay.value));
const actual = computed(() => budget.getPaydayBalance(pay.value.month, props.payday));
const actualPeriod = computed(() => ({ month: pay.value.month, payday: props.payday, date: dateKey(pay.value.date) }));
const tone = computed(() => (props.payday === 5 ? "cyan" : "purple"));
const items = computed(() => budget.expenses
  .filter(item => item.payday === props.payday)
  .map(item => ({ ...item, paid: budget.isExpensePaid(item.id, pay.value.month) })));
// Goals closed after this payday still count here: their money is already set aside.
const savings = computed(() => pay.value.goals.filter(goal => goal.planned > 0).map(goal => ({
  ...goal,
  progress: budget.getPaydayGoalProgress(pay.value.month, props.payday, goal, goal.planned)
})));
const paidCount = computed(() => items.value.filter(item => item.paid).length);
const distributed = computed(() => pay.value.expenses + pay.value.tithe + pay.value.goalAllocated);
const bar = computed(() => [
  { key: "expenses", label: "Расходы", value: pay.value.expenses, color: "var(--m-purple)" },
  { key: "tithe", label: `Десятина ${budget.household?.tithe_rate || 0}%`, value: pay.value.tithe, color: "var(--m-contrast)" },
  { key: "goals", label: "На цели", value: pay.value.goalAllocated, color: "var(--m-cyan)" }
]);
const due = goal => (goal.closed ? `Закрыта ${longDate(goal.closedAt)}` : goal.dueDate ? `к ${longDate(goal.dueDate)}` : "Без срока");
</script>

<template>
  <div class="m-page">
    <header class="m-top m-top--simple">
      <h1 class="m-h1"><b>Выплаты</b></h1>
      <button class="m-chip m-chip--button" type="button" @click="$emit('open', 'month')">{{ month.title }} {{ month.year }}<MobileIcon name="chevron-down" :size="16" /></button>
    </header>

    <div class="m-segment" role="tablist" aria-label="Выплата">
      <button
        v-for="item in budget.calendarPaydays"
        :key="item.payday"
        type="button"
        role="tab"
        :aria-selected="payday === item.payday"
        :class="{ on: payday === item.payday }"
        @click="$emit('go', 'payday', { payday: item.payday })"
      >
        {{ paydayDates(item).nominal }}
      </button>
    </div>

    <section class="m-pay-hero m-pattern" :class="'m-pay-hero--' + tone">
      <div class="m-pay-hero-top">
        <span>{{ dates.date }}, {{ dates.weekday }}</span>
        <span class="m-pay-hero-chip">{{ pay.days }} раб. дней</span>
      </div>
      <p class="m-pay-hero-amount"><MobileMoney :value="pay.salary" /></p>
      <p class="m-pay-hero-period">За {{ pay.period }}</p>
      <span class="m-pay-hero-chip m-pay-hero-formula">{{ fmt(pay.monthlySalary) }} ÷ {{ pay.monthlyWorkdays }} × {{ pay.days }}</span>
    </section>

    <section class="m-card m-mt">
      <div class="m-card-row m-actual-payday-head">
        <h2 class="m-label"><b>Фактическая выплата</b></h2>
        <button class="m-text-btn" type="button" @click="$emit('open', 'payday-actual', actualPeriod)">{{ actual ? 'Изменить' : 'Указать сумму' }}</button>
      </div>
      <ul v-if="actual" class="m-legend">
        <li>Получено <span><MobileMoney :value="actual.received" precise /></span></li>
        <li>Отмечено оплаченным <span><MobileMoney :value="actual.paid" :sign="actual.paid ? '−' : ''" precise /></span></li>
        <li>В конверты <span><MobileMoney :value="actual.deposits" :sign="actual.deposits ? '−' : ''" precise /></span></li>
        <li>На цели <span><MobileMoney :value="actual.goals" :sign="actual.goals ? '−' : ''" precise /></span></li>
        <li>На карты и счета <span><MobileMoney :value="actual.accounts" :sign="actual.accounts ? '−' : ''" precise /></span></li>
        <li class="m-legend-total">
          {{ actual.remaining < 0 ? 'Не хватает' : 'Свободный остаток' }}
          <span :class="actual.remaining < 0 ? 'm-minus' : 'm-plus'"><MobileMoney :value="actual.remaining" precise /></span>
        </li>
      </ul>
      <button
        v-if="actual && actual.remaining > 0"
        class="m-btn m-btn--primary m-payday-allocate"
        type="button"
        @click="$emit('open', 'income-allocation', actualPeriod)"
      >Распределить выплату</button>
    </section>

    <section class="m-card m-mt">
      <div class="m-card-row">
        <span class="m-label"><b>Распределение по плану</b></span>
        <span class="m-muted">{{ fmtPrecise(distributed) }} из {{ fmt(pay.salary) }} ₽</span>
      </div>
      <div class="m-bar m-bar--lg">
        <i v-for="part in bar.filter(item => item.value > 0)" :key="part.key" :style="{ flexGrow: part.value, background: part.color }" />
        <i class="m-bar-rest" :style="{ flexGrow: Math.max(0, pay.afterGoals) }" />
      </div>
      <ul class="m-legend">
        <li v-for="part in bar" :key="part.key">
          <i class="m-legend-dot" :style="{ background: part.color }" />{{ part.label }}
          <span><MobileMoney :value="part.value" :sign="part.value ? '−' : ''" precise /></span>
        </li>
        <li class="m-legend-total">
          {{ pay.afterGoals >= 0 ? 'Остаётся после целей' : 'Не хватает' }}
          <span :class="pay.afterGoals >= 0 ? 'm-plus' : 'm-minus'"><MobileMoney :value="pay.afterGoals" :sign="pay.afterGoals < 0 ? '−' : ''" precise /></span>
        </li>
      </ul>
    </section>

    <div class="m-section-head">
      <h2 class="m-h2"><b>Расходы</b> · {{ items.length }}</h2>
      <span class="m-muted">Оплачено {{ paidCount }} из {{ items.length }}</span>
    </div>
    <ul v-if="items.length" class="m-list m-list--card">
      <li v-for="item in items" :key="item.id" class="m-row" :class="{ 'is-done': item.paid }">
        <button
          class="m-check"
          type="button"
          role="checkbox"
          :aria-checked="item.paid"
          :aria-label="'Оплачено: ' + item.name"
          @click="budget.togglePaid(item.id, pay.month)"
        >
          <span><MobileIcon name="check" :size="16" /></span>
        </button>
        <button class="m-row-main" type="button" @click="$emit('open', 'expense', item)">
          <span class="m-row-title">{{ item.name }}</span>
          <span class="m-row-meta"><i class="m-cat-dot" :style="{ background: item.meta.color }" />{{ item.meta.label }}</span>
        </button>
        <span class="m-row-amount"><MobileMoney :value="item.amount" /></span>
      </li>
    </ul>
    <p v-else class="m-empty">С этой выплаты расходов нет.</p>

    <template v-if="savings.length">
      <div class="m-section-head">
        <h2 class="m-h2">Откладываем <b>на цели</b></h2>
        <button class="m-link" type="button" @click="$emit('go', 'goals')">Все цели<MobileIcon name="chevron-right" :size="18" /></button>
      </div>
      <ul class="m-list m-list--card">
        <li v-for="goal in savings" :key="goal.id" class="m-row" :class="{ 'is-done': !goal.progress.remaining }">
          <button
            class="m-check"
            type="button"
            role="checkbox"
            :aria-checked="goal.progress.remaining ? (goal.progress.paid ? 'mixed' : false) : true"
            :aria-label="'Отложено: ' + goal.name"
            :disabled="goal.progress.remaining ? goal.closed : !goal.progress.marked"
            @click="$emit('open', 'payday-goal', {
              ...actualPeriod, nominalDate: dateKey(pay.nominalDate), goal: goal.id, name: goal.name, planned: goal.planned,
              undo: !goal.progress.remaining
            })"
          >
            <span><MobileIcon :name="goal.progress.paid && goal.progress.remaining ? 'minus' : 'check'" :size="16" /></span>
          </button>
          <button class="m-row-main" type="button" @click="$emit('open', 'goal', goal)">
            <span class="m-row-title">{{ goal.name }}</span>
            <span class="m-row-meta">
              <template v-if="goal.progress.paid">Отложено <MobileMoney :value="goal.progress.paid" precise /></template>
              <template v-else>{{ due(goal) }}</template>
            </span>
          </button>
          <span class="m-row-amount"><MobileMoney :value="goal.planned" precise /></span>
        </li>
      </ul>
    </template>

    <button class="m-add-row" type="button" @click="$emit('open', 'expense', { isNew: true, payday })">
      <MobileIcon name="plus" :size="20" />Добавить расход
    </button>
    <div class="m-total"><span>Итого с выплаты</span><b><MobileMoney :value="pay.expenses + pay.goalAllocated" precise /></b></div>
  </div>
</template>
