<script setup>
const props = defineProps({
  label: { type: String, required: true },
  listLabel: { type: String, required: true },
  placeholder: { type: String, required: true },
  options: { type: Array, required: true },
  disabled: Boolean
});
const pickedId = defineModel({ type: String, required: true });
const open = ref(false);
const trigger = ref(null);
const id = useId();
const selected = computed(() => props.options.find(item => item.id === pickedId.value));

function close() {
  open.value = false;
  trigger.value?.focus({ preventScroll: true });
}

function pick(id) {
  pickedId.value = id;
  close();
}

function onEscape(event) {
  if (!open.value) return;
  event.stopPropagation();
  close();
}

function onFocusOut(event) {
  if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) open.value = false;
}
</script>

<template>
  <div class="m-field" @keydown.esc="onEscape" @focusout="onFocusOut">
    <span :id="id + '-label'" class="m-field-label">{{ label }}</span>
    <button
      ref="trigger"
      class="m-input m-destination-picker-trigger"
      type="button"
      :disabled="disabled"
      :aria-labelledby="id + '-label ' + id + '-value'"
      :aria-expanded="open"
      :aria-controls="id"
      @click="open = !open"
    >
      <span :id="id + '-value'" class="m-destination-picker-copy" :class="{ 'm-destination-picker-placeholder': !selected }">
        <span>{{ selected?.name || placeholder }}</span>
        <small v-if="selected?.detail">{{ selected.detail }}</small>
      </span>
      <MobileIcon :name="open ? 'chevron-up' : 'chevron-down'" :size="18" />
    </button>
    <ul v-show="open" :id="id" class="m-destination-picker-list" :aria-label="listLabel">
      <li v-for="item in options" :key="item.id">
        <button
          class="m-destination-picker-option"
          type="button"
          :aria-pressed="item.id === pickedId"
          :disabled="disabled"
          @click="pick(item.id)"
        >
          <span class="m-destination-picker-icon" :style="{ '--c': item.color || 'var(--m-purple-light)' }">
            <MobileIcon :name="item.icon" :size="16" />
          </span>
              <span class="m-destination-picker-copy">
                <span>{{ item.name }}</span>
                <small v-if="item.detail">{{ item.detail }}</small>
              </span>
          <MobileIcon v-if="item.id === pickedId" name="check" :size="17" />
        </button>
      </li>
    </ul>
  </div>
</template>
