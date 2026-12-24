<script setup lang="ts">
import { ref } from 'vue'
import FieldRow from './FieldRow.vue'
defineProps<{ modelValue: string; label: string; tooltip?: string; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const text = ref<string | null>(null)
function onText(e: Event) {
  text.value = (e.target as HTMLInputElement).value
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.value.trim())
  // Three digits are only expanded on blur/Enter; otherwise typing #112233 would pass through #111122.
  if (m && m[1]!.length === 6) emit('update:modelValue', `#${m[1]!.toLowerCase()}`)
}
function onBlur() {
  const m = /^#?([0-9a-f]{3})$/i.exec(text.value?.trim() ?? '')
  if (m) emit('update:modelValue', `#${[...m[1]!.toLowerCase()].map(c => c + c).join('')}`)
  text.value = null
}
</script>

<template>
  <FieldRow :label="label" :tooltip="tooltip">
    <input class="w-18 rounded border border-line bg-input px-1.5 py-0.5 font-mono text-[11px] outline-none focus:border-sky-500" :aria-label="`${label} hex`" spellcheck="false" maxlength="7" :value="text ?? modelValue" :disabled="disabled" @input="onText" @blur="onBlur" @keydown.enter="($event.target as HTMLInputElement).blur()" />
    <input type="color" class="h-5 w-7 cursor-pointer rounded border border-line bg-transparent p-0" :aria-label="label" :value="modelValue" :disabled="disabled" @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)" />
  </FieldRow>
</template>
