<script setup lang="ts">
import FieldRow from './FieldRow.vue'
defineProps<{ modelValue: string; label: string; tooltip?: string; placeholder?: string; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
</script>

<template>
  <FieldRow :label="label" :tooltip="tooltip">
    <input class="w-full min-w-0 rounded border border-line bg-input px-2 py-1 text-[11px] outline-none focus:border-sky-500" :aria-label="label" :value="modelValue" :placeholder="placeholder" :disabled="disabled" @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)" />
  </FieldRow>
</template>
