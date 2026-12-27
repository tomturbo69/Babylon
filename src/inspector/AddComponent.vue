<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import type { EntityComponents, EntityDef } from '@studio/runtime/types'
import { defaultCamera, defaultGrass, defaultLight, defaultMaterial, defaultNetwork, defaultPhysics, defaultStreets } from '@studio/runtime/defaults'
import { sceneState } from '@/stores/scene'
import { setComponent } from './edits'

const props = defineProps<{ entity: EntityDef }>()
const open = ref(false)
const root = ref<HTMLElement>()
const all: { key: keyof EntityComponents; label: string; icon: string; make: () => EntityComponents[keyof EntityComponents] }[] = [
  { key: 'mesh', label: 'Mesh', icon: 'fa-cube text-sky-400', make: () => ({ kind: 'primitive', shape: 'box' }) },
  { key: 'material', label: 'PBR Material', icon: 'fa-palette text-pink-400', make: defaultMaterial },
  { key: 'light', label: 'Light', icon: 'fa-lightbulb text-amber-400', make: () => defaultLight('point') },
  { key: 'camera', label: 'Camera', icon: 'fa-video text-emerald-400', make: () => ({ ...defaultCamera(), main: !sceneState.doc?.entities.some(e => e.components.camera?.main) }) },
  { key: 'physics', label: 'Physics', icon: 'fa-atom text-orange-400', make: defaultPhysics },
  { key: 'network', label: 'Network', icon: 'fa-tower-broadcast text-indigo-400', make: defaultNetwork },
  { key: 'grass', label: 'Grass Patch', icon: 'fa-seedling text-green-400', make: defaultGrass },
  { key: 'streets', label: 'Streets', icon: 'fa-road text-slate-300', make: defaultStreets },
  { key: 'audio', label: 'Audio', icon: 'fa-volume-high text-teal-400', make: () => ({ src: '', volume: 1, loop: false, autoplay: true, spatial: false }) },
]
const available = computed(() => all.filter(c => props.entity.components[c.key] === undefined))
const outside = (e: PointerEvent) => { if (!root.value?.contains(e.target as Node)) close() }
function close() { open.value = false; window.removeEventListener('pointerdown', outside, true) }
function toggle() { if (open.value) return close(); open.value = true; window.addEventListener('pointerdown', outside, true) }
onBeforeUnmount(close)
function add(c: (typeof all)[number]) { close(); setComponent(props.entity.id, c.key, c.make(), `Add ${c.label}`) }
</script>

<template>
  <div v-if="available.length" ref="root" class="relative" @keydown.esc="close">
    <button type="button" class="w-full rounded border border-line bg-bg py-1.5 text-[11px] text-neutral-200 hover:bg-hover" :aria-expanded="open" @click="toggle"><i class="fa-solid fa-plus mr-1.5" />Add Component</button>
    <div v-if="open" class="mt-1 rounded border border-line bg-panel py-1 shadow-xl">
      <button v-for="c in available" :key="c.key" type="button" class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] hover:bg-accent" @click="add(c)"><i class="fa-solid w-4 text-center" :class="c.icon" />{{ c.label }}</button>
    </div>
  </div>
</template>
