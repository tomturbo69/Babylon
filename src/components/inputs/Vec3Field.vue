<script setup lang="ts">
import type { Vec3 } from '@studio/runtime/types'
import NumberField from './NumberField.vue'
withDefaults(defineProps<{ modelValue: Vec3; label?: string; step?: number; min?: number; mixed?: { x: boolean; y: boolean; z: boolean }; disabled?: boolean }>(), { step: 0.1 })
/** Emits only the changed axis, so a multi-selection keeps its other axes. */
const emit = defineEmits<{ axis: [axis: 'x' | 'y' | 'z', value: number] }>()
const axes = ['x', 'y', 'z'] as const
</script>

<template>
  <div>
    <div v-if="label || $slots.actions" class="mb-1 flex items-center justify-between text-[11px] text-neutral-400"><span>{{ label }}</span><slot name="actions" /></div>
    <div class="grid grid-cols-3 gap-1.5">
      <NumberField v-for="a in axes" :key="a" :axis="a" :title="`${label ?? ''} ${a.toUpperCase()}`" :model-value="modelValue[a]" :step="step" :min="min" :mixed="mixed?.[a]" :disabled="disabled" @update:model-value="emit('axis', a, $event)" />
    </div>
  </div>
</template>
