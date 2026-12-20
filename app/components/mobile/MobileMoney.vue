<script setup>
import { fmt, fmtPrecise } from "~/utils/family";

defineProps({
  value: { type: Number, required: true },
  sign: { type: String, default: "" },
  precise: Boolean
});
</script>

<template>
  <span class="m-money"><span v-if="sign" class="m-money-sign">{{ sign }}</span>{{ precise ? fmtPrecise(value) : fmt(value) }}<span class="m-money-cur">₽</span></span>
</template>
