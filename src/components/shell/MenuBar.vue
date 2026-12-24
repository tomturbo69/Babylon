<script setup lang="ts">
import { nextTick, ref, shallowRef } from 'vue'
import type { MenuEntry } from '@/stores/ui'
import { MENUS } from './menus'
import MenuList from './MenuList.vue'

const open = ref(-1)
const roving = ref(0)
const entries = shallowRef<MenuEntry[]>([])
const buttons = ref<HTMLButtonElement[]>([])
const list = ref<InstanceType<typeof MenuList>[]>([])
let focusBefore: HTMLElement | null = null

async function show(index: number, keyboard: boolean): Promise<void> {
  if (open.value < 0) {
    const active = document.activeElement
    focusBefore = active instanceof HTMLElement && !buttons.value.includes(active as HTMLButtonElement) ? active : focusBefore
  }
  roving.value = open.value = (index + MENUS.length) % MENUS.length
  entries.value = MENUS[open.value]!.entries()
  await nextTick()
  if (keyboard) list.value[0]?.focusBy(1)
}
function close(restore: boolean): void {
  open.value = -1
  // Give focus back to the panel in use, so a command such as Delete or Undo acts where the user was.
  if (restore) (focusBefore?.isConnected ? focusBefore : buttons.value[roving.value])?.focus()
  focusBefore = null
}
function rememberFocus(e: FocusEvent): void {
  if (open.value < 0 && e.relatedTarget instanceof HTMLElement && !buttons.value.includes(e.relatedTarget as HTMLButtonElement)) focusBefore = e.relatedTarget
}
function onKey(e: KeyboardEvent, index: number): void {
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    roving.value = (index + (e.key === 'ArrowRight' ? 1 : -1) + MENUS.length) % MENUS.length
    buttons.value[roving.value]?.focus()
  } else if (['ArrowDown', 'Enter', ' '].includes(e.key)) void show(index, true)
  else if (e.key === 'Escape') close(true)
  else return
  e.preventDefault()
}
</script>

<template>
  <div role="menubar" aria-label="Main menu" class="flex items-center">
    <div v-for="(menu, i) in MENUS" :key="menu.title" class="relative">
      <button
        ref="buttons" type="button" role="menuitem" aria-haspopup="menu" data-menu-trigger :aria-expanded="open === i" :tabindex="roving === i ? 0 : -1"
        class="rounded px-2 py-1 text-neutral-200 hover:bg-hover" :class="{ 'bg-hover': open === i }"
        @focus="rememberFocus" @click="open === i ? close(true) : show(i, false)" @pointerenter="open >= 0 && open !== i && show(i, false)" @keydown="onKey($event, i)"
      >{{ menu.title }}</button>
      <div v-if="open === i" class="absolute left-0 z-[1000] mt-1">
        <MenuList ref="list" :entries="entries" :label="menu.title" @close="close" @sideways="show(i + $event, true)" />
      </div>
    </div>
  </div>
</template>
