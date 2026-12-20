<script setup>
import { dayLabel, daysLabel } from "~/utils/family";

const props = defineProps({
  item: { type: Object, required: true },
  withDate: Boolean
});

const deposit = computed(() => props.item.type === "deposit");
const transfer = computed(() => props.item.type === "transfer" || props.item.type === "account_transfer");
const meta = computed(() => {
  const { item } = props;
  const parts = [];
  if (props.withDate) parts.push(dayLabel(item.date));
  if (item.type === "account_transfer") parts.push(`«${item.account}» → «${item.toAccount}»`);
  else if (item.type === "transfer") parts.push(`«${item.envelope}» → «${item.toEnvelope}»`);
  else parts.push(`${deposit.value ? "в" : "из"} «${item.envelope}»`);
  if (!transfer.value && item.account) parts.push(item.account);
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
    <span class="m-row-amount" :class="{ 'm-row-amount--plus': deposit }">
      <MobileMoney :value="item.amount" :sign="deposit ? '+' : transfer ? '' : '−'" />
    </span>
  </span>
</template>
