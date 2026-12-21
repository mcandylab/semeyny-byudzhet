<script setup>
import { daysLabel } from "~/utils/family";

const props = defineProps({
  item: { type: Object, required: true }
});

const deposit = computed(() => props.item.type === "deposit");
const transfer = computed(() => props.item.type === "transfer" || props.item.type === "account_transfer");
// The history of one account shows which way a transfer went (`amountSign`).
const sign = computed(() => props.item.amountSign ?? (deposit.value ? "+" : transfer.value ? "" : "−"));
const meta = computed(() => {
  const { item } = props;
  if (item.type === "account_transfer") return `«${item.account}» → «${item.toAccount}»`;
  if (item.type === "transfer") return `«${item.envelope}» → «${item.toEnvelope}»`;
  const parts = [`${deposit.value ? "в" : "из"} «${item.envelope}»`];
  if (item.purposeName && item.purposeName !== item.name) parts.push(item.purposeName);
  if (item.account) parts.push(item.account);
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
      <MobileMoney :value="item.amount" :sign="sign" />
    </span>
  </span>
</template>
