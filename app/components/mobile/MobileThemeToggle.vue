<script setup>
const { light, setTheme } = useTheme();
const label = computed(() => light.value ? "Включить тёмную тему" : "Включить светлую тему");
</script>

<template>
  <button
    class="m-icon-btn m-theme-toggle"
    type="button"
    :aria-label="label"
    :title="label"
    @click="setTheme(light ? 'dark' : 'light')"
  >
    <MobileIcon :name="light ? 'moon' : 'sun'" :size="20" />
  </button>
</template>
