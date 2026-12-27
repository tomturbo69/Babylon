<script setup lang="ts">
/** Fields of buildings, cars and street furniture made by the engine. */
import type { BuildingMesh, BuildingStyle, CarMesh, EntityDef, PropMesh } from '@studio/runtime/types'
import { CULTURES } from '@studio/runtime/streets/culture'
import { PROP_KINDS } from '@studio/runtime/streets/prop'
import ColorField from '@/components/inputs/ColorField.vue'
import SelectField from '@/components/inputs/SelectField.vue'
import SliderField from '@/components/inputs/SliderField.vue'
import { bakeWeathering } from '@/streets/weathering'
import { editComponent } from './edits'

const props = defineProps<{ entity: EntityDef; mesh: BuildingMesh | CarMesh | PropMesh }>()
const cap = (v: string) => v[0]!.toUpperCase() + v.slice(1)
const styles = (['office', 'apartment', 'deco', 'house', 'warehouse'] as BuildingStyle[]).map(value => ({ value, label: cap(value) }))
const bodies = (['sedan', 'coupe', 'wagon', 'van'] as const).map(value => ({ value, label: cap(value) }))
function building<K extends keyof BuildingMesh>(key: K, value: BuildingMesh[K]) {
  editComponent(props.entity.id, 'mesh', key, m => {
    if (m.kind !== 'building') return
    m[key] = value
    if (m.weathering && key !== 'color') bakeWeathering(m, m.weathering.cleanness)
  })
}
const car = <K extends keyof CarMesh>(key: K, value: CarMesh[K]) => editComponent(props.entity.id, 'mesh', key, m => { if (m.kind === 'car') m[key] = value })
const prop = <K extends keyof PropMesh>(key: K, value: PropMesh[K]) => editComponent(props.entity.id, 'mesh', key, m => { if (m.kind === 'prop') m[key] = value })
const seed = (value: number) => props.mesh.kind === 'building' ? building('seed', value) : props.mesh.kind === 'prop' ? prop('seed', value) : car('seed', value)
</script>

<template>
  <template v-if="mesh.kind === 'building'">
    <SelectField label="Culture" :options="CULTURES.map(value => ({ value, label: value }))" :model-value="mesh.culture ?? 'Western'" @update:model-value="v => building('culture', v)" />
    <SelectField label="Style" :options="styles" :model-value="mesh.style" @update:model-value="v => building('style', v)" />
    <SliderField label="Floors" :min="1" :max="40" :step="1" :model-value="mesh.floors" @update:model-value="v => building('floors', Math.round(v))" />
    <SliderField label="Width" :min="4" :max="80" :step="0.5" :model-value="mesh.width" @update:model-value="v => building('width', v)" />
    <SliderField label="Depth" :min="4" :max="80" :step="0.5" :model-value="mesh.depth" @update:model-value="v => building('depth', v)" />
    <SliderField label="Into Ground" tooltip="How far the walls reach below the ground floor" :min="0" :max="20" :step="0.1" :model-value="mesh.base ?? 0.5" @update:model-value="v => building('base', v)" />
    <SliderField label="Cleanness (%)" :min="0" :max="100" :step="1" :model-value="mesh.weathering?.cleanness ?? 100" @update:model-value="v => editComponent(entity.id, 'mesh', 'cleanness', m => { if (m.kind === 'building') bakeWeathering(m, v) })" />
    <ColorField label="Colour" :model-value="mesh.color ?? '#d8cdbb'" @update:model-value="v => building('color', v)" />
  </template>
  <SelectField v-else-if="mesh.kind === 'prop'" label="Thing" :options="PROP_KINDS.map(value => ({ value, label: cap(value) }))" :model-value="mesh.prop" @update:model-value="v => prop('prop', v)" />
  <template v-else>
    <SelectField label="Body" :options="bodies" :model-value="mesh.body ?? 'sedan'" @update:model-value="v => car('body', v)" />
    <ColorField label="Colour" :model-value="mesh.color ?? '#8a1c1c'" @update:model-value="v => car('color', v)" />
  </template>
  <SliderField label="Variation" :min="1" :max="999" :step="1" :model-value="mesh.seed ?? 1" @update:model-value="v => seed(Math.round(v))" />
</template>
