<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { clamp, formatNumber, parseNumber, tidy } from './number'
import { endGesture } from './gesture'

const props = withDefaults(defineProps<{
  modelValue: number | undefined; label?: string; axis?: 'x' | 'y' | 'z'; min?: number; max?: number; step?: number
  integer?: boolean; mixed?: boolean; disabled?: boolean; title?: string
}>(), { step: 0.1 })
const emit = defineEmits<{ 'update:modelValue': [value: number] }>()

const text = ref<string | null>(null)
const shown = computed(() => text.value ?? (props.mixed ? '' : formatNumber(props.modelValue ?? 0)))
const axisClass = computed(() => ({ x: 'bg-red-500/20 text-red-400', y: 'bg-emerald-500/20 text-emerald-400', z: 'bg-blue-500/20 text-blue-400' })[props.axis ?? 'x'])
const handle = computed(() => props.axis?.toUpperCase() ?? props.label)

function send(n: number) {
  const v = clamp(props.integer ? Math.round(n) : tidy(n), props.min, props.max)
  if (Number.isFinite(v) && (props.mixed || v !== props.modelValue)) emit('update:modelValue', v)
}
function onInput(e: Event) {
  text.value = (e.target as HTMLInputElement).value
  const n = parseNumber(text.value)
  if (n !== null) send(n)
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
  else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault()
    text.value = null
    send((props.modelValue ?? 0) + (e.key === 'ArrowUp' ? 1 : -1) * props.step * (e.shiftKey ? 10 : 1))
  }
}

let stop: (() => void) | null = null
function startScrub(e: PointerEvent) {
  if (props.disabled || e.button !== 0) return
  e.preventDefault()
  const el = e.currentTarget as HTMLElement
  el.setPointerCapture(e.pointerId)
  let value = props.modelValue ?? 0
  const move = (m: PointerEvent) => {
    if (!m.movementX) return
    value += m.movementX * props.step * (m.shiftKey ? 5 : m.altKey ? 0.1 : 0.5)
    send(value)
  }
  stop = () => {
    el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', finish); el.removeEventListener('pointercancel', finish)
    document.body.style.cursor = ''; stop = null
  }
  const finish = () => { stop?.(); endGesture() }
  text.value = null
  document.body.style.cursor = 'ew-resize'
  el.addEventListener('pointermove', move); el.addEventListener('pointerup', finish); el.addEventListener('pointercancel', finish)
}
onBeforeUnmount(() => stop?.())
</script>

<template>
  <label class="flex min-w-0 items-center overflow-hidden rounded border border-line bg-input focus-within:border-sky-500" :class="disabled && 'opacity-50'" :title="title">
    <span v-if="handle" class="shrink-0 cursor-ew-resize select-none px-1.5 py-1 text-[10px]" :class="axis ? ['font-bold', axisClass] : 'text-neutral-400'" title="Drag to change (Shift: faster, Alt: finer)" @pointerdown="startScrub" @click.prevent>{{ handle }}</span>
    <input type="text" inputmode="decimal" spellcheck="false" class="w-full min-w-0 bg-transparent px-1.5 py-1 text-[11px] outline-none" :aria-label="title ?? label ?? axis" :value="shown" :placeholder="mixed ? '—' : ''" :disabled="disabled"
      @focus="($event.target as HTMLInputElement).select()" @input="onInput" @keydown="onKey" @blur="text = null" />
  </label>
</template>
