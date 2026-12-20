<script setup>
import { fmt } from "~/utils/family";

const props = defineProps({
  value: { type: Number, required: true },
  sign: { type: String, default: "" }
});
// Kopecks are set smaller, like the ruble sign, so big sums keep their width.
const parts = computed(() => {
  const [rubles, kopecks] = fmt(props.value).split(",");
  return { rubles, kopecks };
});
</script>

<template>
  <span class="m-money"><span v-if="sign" class="m-money-sign">{{ sign }}</span>{{ parts.rubles }}<span v-if="parts.kopecks" class="m-money-kop">,{{ parts.kopecks }}</span><span class="m-money-cur">₽</span></span>
</template>
