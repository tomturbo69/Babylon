<script setup lang="ts">
import NumberField from './NumberField.vue'
withDefaults(defineProps<{ modelValue: number; label: string; min?: number; max?: number; step?: number; tooltip?: string; disabled?: boolean; /** Let typed values pass max. */ softMax?: boolean }>(), { min: 0, max: 1, step: 0.01 })
const emit = defineEmits<{ 'update:modelValue': [value: number] }>()
function onRange(e: Event) {
  const n = (e.target as HTMLInputElement).valueAsNumber
  if (Number.isFinite(n)) emit('update:modelValue', n)
}
</script>

<template>
  <div :title="tooltip">
    <div class="flex items-center justify-between gap-2 text-[11px]">
      <span class="truncate text-neutral-400">{{ label }}</span>
      <NumberField class="w-16 shrink-0" :title="label" :model-value="modelValue" :min="min" :max="softMax ? undefined : max" :step="step" :disabled="disabled" @update:model-value="emit('update:modelValue', $event)" />
    </div>
    <input type="range" class="h-1.5 w-full accent-accent-bright" :aria-label="label" :min="min" :max="max" :step="step" :value="modelValue" :disabled="disabled" @input="onRange" />
  </div>
</template>
