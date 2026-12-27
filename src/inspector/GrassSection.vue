<script setup lang="ts">
import type { GrassPatchDef } from '@studio/runtime/types'
import Section from '@/components/inputs/Section.vue'
import CheckField from '@/components/inputs/CheckField.vue'
import ColorField from '@/components/inputs/ColorField.vue'
import SliderField from '@/components/inputs/SliderField.vue'
import { editComponent, setComponent } from './edits'

const props = defineProps<{ id: string; grass: GrassPatchDef }>()
function change<K extends keyof GrassPatchDef>(key: K, value: GrassPatchDef[K]) {
  editComponent(props.id, 'grass', key, g => { g[key] = value })
}
const patchFields = [
  ['width','Patch width (m)',0.25,32,0.25], ['depth','Patch depth (m)',0.25,32,0.25],
  ['density','Blades per m²',0,256,1], ['bladesPerTuft','Blades per tuft',1,12,1],
] as const
const bladeFields = [
  ['bladeHeight','Blade height (m)',0.03,1.5,0.01], ['bladeWidth','Blade width (m)',0.005,0.15,0.005],
  ['seed','Variation',1,999,1], ['windStrength','Wind strength',0,1,0.05],
  ['windDistance','Wind stops at (m)',0,100,1], ['lodDistance','Thin grass at (m)',1,150,1],
  ['drawDistance','Hide at (m)',1,250,1],
] as const
</script>
<template>
  <Section title="Grass Patch" icon="fa-solid fa-seedling text-green-400" removable @remove="setComponent(id, 'grass', undefined, 'Remove grass patch')">
    <p v-if="grass.areas" class="text-[11px] text-neutral-500">{{ grass.areas.length }} areas filled by Generate. Sizes and densities of grass and pebbles are in the Streets panel.</p>
    <CheckField v-else label="Single blade" :model-value="grass.single" @update:model-value="v => change('single', v)" />
    <template v-if="!grass.single">
      <SliderField v-for="[key,label,min,max,step] in patchFields.filter(f => !grass.areas || f[0] === 'bladesPerTuft')" :key="key" :label="label" :min="min" :max="max" :step="step" :model-value="grass[key]" @update:model-value="v => change(key,v)" />
    </template>
    <ColorField label="Blade colour" :model-value="grass.color" @update:model-value="v => change('color',v)" />
    <SliderField v-for="[key,label,min,max,step] in bladeFields.filter(f => !grass.areas || ['bladeWidth', 'seed', 'windStrength'].includes(f[0]))" :key="key" :label="label" :min="min" :max="max" :step="step" :model-value="grass[key]" @update:model-value="v => change(key,v)" />
  </Section>
</template>
