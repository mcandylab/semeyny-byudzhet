<script setup>
defineProps({ fields: { type: Array, required: true }, busy: Boolean });
const emit = defineEmits(["add", "remove"]);
</script>

<template>
  <div class="m-breakdown-editor-list">
    <div v-for="(item, index) in fields" :key="item.key" class="m-breakdown-editor-row">
      <label class="m-field">
        <span class="m-field-label">Назначение</span>
        <input v-model="item.name" class="m-input" placeholder="На что" maxlength="120" :aria-label="`Назначение ${index + 1}`" :disabled="busy">
      </label>
      <label class="m-field">
        <span class="m-field-label">Сумма, ₽</span>
        <input v-model="item.amount" class="m-input" placeholder="0" inputmode="decimal" :aria-label="`Сумма ${index + 1}, ₽`" :disabled="busy">
      </label>
      <button class="m-icon-btn" type="button" :aria-label="`Убрать назначение ${index + 1}`" :disabled="busy" @click="emit('remove', index)">
        <MobileIcon name="trash" :size="16" />
      </button>
    </div>
  </div>
  <button class="m-add-row" type="button" :disabled="busy || fields.length >= 80" @click="emit('add')">
    <MobileIcon name="plus" :size="19" />Добавить назначение
  </button>
</template>
