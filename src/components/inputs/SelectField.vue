<script setup lang="ts" generic="T extends string | number">
import FieldRow from './FieldRow.vue'
const props = defineProps<{ modelValue: T; label: string; options: { value: T; label: string }[]; tooltip?: string; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: T] }>()
function onChange(e: Event) {
  const o = props.options[(e.target as HTMLSelectElement).selectedIndex]
  if (o) emit('update:modelValue', o.value)
}
</script>

<template>
  <FieldRow :label="label" :tooltip="tooltip">
    <select class="max-w-full rounded border border-line bg-input px-2 py-1 text-[11px] outline-none focus:border-sky-500" :aria-label="label" :value="modelValue" :disabled="disabled" @change="onChange">
      <option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option>
    </select>
  </FieldRow>
</template>
