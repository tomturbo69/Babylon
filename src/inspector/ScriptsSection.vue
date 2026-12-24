<script setup lang="ts">
import { computed } from 'vue'
import type { EntityDef, ScriptRef } from '@studio/runtime/types'
import { toast } from '@/stores/ui'
import AssetField from '@/components/inputs/AssetField.vue'
import Section from '@/components/inputs/Section.vue'
import ScriptItem from './ScriptItem.vue'
import { editEntities } from './edits'

const props = defineProps<{ entity: EntityDef }>()
const scripts = computed(() => props.entity.components.scripts ?? [])
const editList = (label: string, key: string, fn: (list: ScriptRef[]) => void) => editEntities(label, [props.entity.id], `scripts.${key}`, e => {
  const list = (e.components.scripts ??= [])
  fn(list)
  if (!list.length) delete e.components.scripts
})
function attach(src: string) {
  if (!src) return
  if (scripts.value.some(s => s.src === src)) return toast('This script is already attached', 'warn')
  editList('Attach script', 'attach', l => { l.push({ src }) })
}
const change = (i: number, key: string, fn: (s: ScriptRef) => void) => editList('Edit script', `${i}.${key}`, l => { const s = l[i]; if (s) fn(s) })
const move = (i: number, by: number) => editList('Reorder scripts', 'move', l => { const [s] = l.splice(i, 1); if (s) l.splice(i + by, 0, s) })
</script>

<template>
  <Section title="Scripts" icon="fa-solid fa-code text-amber-400">
    <template #actions><span class="text-[10px] text-neutral-400">{{ scripts.length }}</span></template>
    <ScriptItem v-for="(s, i) in scripts" :key="s.src" :script="s" :first="i === 0" :last="i === scripts.length - 1" @change="(k, fn) => change(i, k, fn)" @move="move(i, $event)" @remove="editList('Detach script', 'detach', l => { l.splice(i, 1) })" />
    <AssetField name="Attach script" :types="['script']" :clearable="false" placeholder="+ Attach script…" model-value="" @update:model-value="attach" @reject="toast($event, 'warn')" />
  </Section>
</template>
