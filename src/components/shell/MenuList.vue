<script setup lang="ts">
/** A keyboard-operable popup menu. The parent positions it. */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { MenuEntry, MenuItem } from '@/stores/ui'

defineProps<{ entries: MenuEntry[]; label?: string }>()
const emit = defineEmits<{ close: [restoreFocus: boolean]; sideways: [direction: 1 | -1] }>()
const root = ref<HTMLElement>()
const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
let typed = ''
let typedAt = 0

const items = (): HTMLElement[] => [...(root.value?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])') ?? [])]
function focusBy(step: number): void {
  const list = items()
  if (!list.length) { root.value?.focus(); return }
  const at = list.indexOf(document.activeElement as HTMLElement)
  list[at < 0 ? (step > 0 ? 0 : list.length - 1) : (at + step + list.length) % list.length]?.focus()
}
function activate(item: MenuItem): void {
  if (item.disabled) return
  emit('close', true)
  item.run?.()
}
function onKey(e: KeyboardEvent): void {
  e.stopPropagation()
  if (e.key === 'ArrowDown') focusBy(1)
  else if (e.key === 'ArrowUp') focusBy(-1)
  else if (e.key === 'Home') items()[0]?.focus()
  else if (e.key === 'End') items().at(-1)?.focus()
  else if (e.key === 'ArrowRight') emit('sideways', 1)
  else if (e.key === 'ArrowLeft') emit('sideways', -1)
  else if (e.key === 'Escape') emit('close', true)
  else if (e.key === 'Tab') emit('close', false)
  else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    typed = e.timeStamp - typedAt > 600 ? e.key : typed + e.key
    typedAt = e.timeStamp
    items().find(i => i.textContent?.trim().toLowerCase().startsWith(typed.toLowerCase()))?.focus()
  } else return // Enter and Space reach the focused button
  if (e.key !== 'Tab') e.preventDefault()
}
const onOutside = (e: PointerEvent): void => {
  const target = e.target as Element | null
  if (!root.value?.contains(target) && !target?.closest('[data-menu-trigger]')) emit('close', false)
}
const onBlur = (): void => emit('close', false)
onMounted(() => {
  root.value?.focus()
  window.addEventListener('pointerdown', onOutside, true)
  window.addEventListener('blur', onBlur)
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onOutside, true)
  window.removeEventListener('blur', onBlur)
})
defineExpose({ focusBy, restoreFocus: () => previous?.focus() })
</script>

<template>
  <div ref="root" role="menu" :aria-label="label" tabindex="-1" class="min-w-52 max-h-[80vh] overflow-y-auto rounded-md border border-line bg-panel py-1 shadow-xl outline-none" @keydown="onKey" @contextmenu.prevent>
    <template v-for="(entry, i) in entries" :key="i">
      <div v-if="'separator' in entry" role="separator" class="my-1 border-t border-line" />
      <div v-else-if="'heading' in entry" role="presentation" class="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">{{ entry.heading }}</div>
      <button
        v-else type="button" tabindex="-1" :role="entry.checked === undefined ? 'menuitem' : 'menuitemcheckbox'" :aria-checked="entry.checked" :aria-disabled="entry.disabled || undefined"
        class="flex w-full items-center gap-2 px-3 py-1.5 text-left outline-none"
        :class="entry.disabled ? 'cursor-default text-neutral-600' : entry.danger ? 'text-red-300 focus:bg-red-800 focus:text-white' : 'text-neutral-200 focus:bg-accent focus:text-white'"
        @pointermove="!entry.disabled && ($event.currentTarget as HTMLElement).focus()" @click="activate(entry)"
      >
        <i class="w-3.5 text-center" :class="entry.checked ? 'fa-solid fa-check' : entry.icon" aria-hidden="true" />
        <span class="flex-1 truncate">{{ entry.label }}</span>
        <kbd v-if="entry.key" class="ml-4 font-sans text-[10px] text-neutral-400">{{ entry.key }}</kbd>
      </button>
    </template>
  </div>
</template>
