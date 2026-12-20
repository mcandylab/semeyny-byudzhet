<script setup>
import { daysLabel } from "~/utils/family";

const props = defineProps({
  item: { type: Object, required: true }
});

const deposit = computed(() => props.item.type === "deposit");
const transfer = computed(() => props.item.type === "transfer");
const sign = computed(() => props.item.amountSign ?? (deposit.value ? "+" : transfer.value ? "" : "−"));
const meta = computed(() => {
  const item = props.item;
  if (transfer.value) return `«${item.envelope}» → «${item.toEnvelope}»`;
  const parts = [`${deposit.value ? "в" : "из"} «${item.envelope}»`];
  if (item.moneyAccountName) parts.push(`${item.otherIncomeId || item.paydayDeposit ? "на" : "с"} «${item.moneyAccountName}»`);
  if (item.relatedEnvelope) parts.push(`конверт «${item.relatedEnvelope}»`);
  if (!deposit.value && item.days) parts.push(`на ${daysLabel(item.days)}`);
  return parts.join(" · ");
});
</script>

<template>
  <span class="m-row">
    <span class="m-row-icon" :style="{ color: deposit ? 'var(--m-green)' : transfer ? 'var(--m-cyan)' : item.color }">
      <MobileIcon :name="deposit ? 'deposit' : transfer ? 'transfer' : item.icon" />
    </span>
    <span class="m-row-main">
      <span class="m-row-title">{{ item.name }}</span>
      <span class="m-row-meta">{{ meta }}</span>
    </span>
    <span class="m-row-amount" :class="{ 'm-row-amount--plus': sign === '+' }">
      <MobileMoney :value="item.amount" :sign="sign" precise />
    </span>
  </span>
</template>
