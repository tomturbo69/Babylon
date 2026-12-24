<script setup lang="ts">
defineProps<{ modelValue: boolean; label: string; tooltip?: string; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()
</script>

<template>
  <label class="flex min-h-6 cursor-pointer items-center justify-between gap-2" :title="tooltip">
    <span class="truncate text-[11px] text-neutral-400">{{ label }}</span>
    <input type="checkbox" class="accent-accent-bright" :checked="modelValue" :disabled="disabled" @change="emit('update:modelValue', ($event.target as HTMLInputElement).checked)" />
  </label>
</template>
