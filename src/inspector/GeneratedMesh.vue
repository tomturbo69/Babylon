<script setup lang="ts">
/** Fields of buildings and cars made by the engine. */
import type { BuildingMesh, BuildingStyle, CarMesh, EntityDef } from '@studio/runtime/types'
import ColorField from '@/components/inputs/ColorField.vue'
import SelectField from '@/components/inputs/SelectField.vue'
import SliderField from '@/components/inputs/SliderField.vue'
import { editComponent } from './edits'

const props = defineProps<{ entity: EntityDef; mesh: BuildingMesh | CarMesh }>()
const cap = (v: string) => v[0]!.toUpperCase() + v.slice(1)
const styles = (['office', 'apartment', 'deco', 'house', 'warehouse'] as BuildingStyle[]).map(value => ({ value, label: cap(value) }))
const bodies = (['sedan', 'coupe', 'wagon', 'van'] as const).map(value => ({ value, label: cap(value) }))
const building = <K extends keyof BuildingMesh>(key: K, value: BuildingMesh[K]) => editComponent(props.entity.id, 'mesh', key, m => { if (m.kind === 'building') m[key] = value })
const car = <K extends keyof CarMesh>(key: K, value: CarMesh[K]) => editComponent(props.entity.id, 'mesh', key, m => { if (m.kind === 'car') m[key] = value })
const seed = (value: number) => editComponent(props.entity.id, 'mesh', 'seed', m => { if (m.kind === 'building' || m.kind === 'car') m.seed = value })
</script>

<template>
  <template v-if="mesh.kind === 'building'">
    <SelectField label="Style" :options="styles" :model-value="mesh.style" @update:model-value="v => building('style', v)" />
    <SliderField label="Floors" :min="1" :max="40" :step="1" :model-value="mesh.floors" @update:model-value="v => building('floors', Math.round(v))" />
    <SliderField label="Width" :min="4" :max="80" :step="0.5" :model-value="mesh.width" @update:model-value="v => building('width', v)" />
    <SliderField label="Depth" :min="4" :max="80" :step="0.5" :model-value="mesh.depth" @update:model-value="v => building('depth', v)" />
    <SliderField label="Into Ground" tooltip="How far the walls reach below the ground floor" :min="0" :max="20" :step="0.1" :model-value="mesh.base ?? 0.5" @update:model-value="v => building('base', v)" />
    <ColorField label="Colour" :model-value="mesh.color ?? '#d8cdbb'" @update:model-value="v => building('color', v)" />
  </template>
  <template v-else>
    <SelectField label="Body" :options="bodies" :model-value="mesh.body ?? 'sedan'" @update:model-value="v => car('body', v)" />
    <ColorField label="Colour" :model-value="mesh.color ?? '#8a1c1c'" @update:model-value="v => car('color', v)" />
  </template>
  <SliderField label="Variation" :min="1" :max="999" :step="1" :model-value="mesh.seed ?? 1" @update:model-value="v => seed(Math.round(v))" />
</template>
