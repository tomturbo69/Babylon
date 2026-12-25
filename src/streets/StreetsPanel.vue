<script setup lang="ts">
import { computed } from 'vue'
import type { StreetControl, StreetSegment } from '@studio/runtime/types'
import NumberField from '@/components/inputs/NumberField.vue'
import FieldRow from '@/components/inputs/FieldRow.vue'
import Section from '@/components/inputs/Section.vue'
import SelectField from '@/components/inputs/SelectField.vue'
import SliderField from '@/components/inputs/SliderField.vue'
import { CURVES, STYLES, type StreetStyle } from './ops'
import type { StreetPanelState } from './panel'

const props = defineProps<{ state: StreetPanelState | null; run: (action: string, args?: unknown) => void }>()
const s = computed(() => props.state)
const editing = computed(() => (s.value?.mode === 'edit' ? s.value.segment : null))
/** What the lane fields show: the selected street, or the style of the next one. */
const shown = computed((): Required<StreetStyle> | null => { const v = editing.value ?? s.value?.style; return v ? { forward: v.forward, backward: v.backward, median: v.median ?? 0, sidewalk: v.sidewalk ?? 0, speed: v.speed ?? 50 } : null })
const setStyle = (v: Partial<StreetStyle>) => props.run(editing.value ? 'segment' : 'style', v)
const preset = computed(() => STYLES.find(p => shown.value && (Object.keys(p.style) as (keyof StreetStyle)[]).every(k => p.style[k] === shown.value![k]))?.id)
const FIELDS: { key: keyof StreetStyle; label: string; min: number; max: number; step: number; tip?: string }[] = [
  { key: 'forward', label: 'Lanes Forward', min: 0, max: 6, step: 1 }, { key: 'backward', label: 'Lanes Back', min: 0, max: 6, step: 1 },
  { key: 'median', label: 'Median', min: 0, max: 12, step: 0.1, tip: 'Metres between the two directions' }, { key: 'sidewalk', label: 'Pavement', min: 0, max: 10, step: 0.1, tip: 'Metres on both sides; 0 = none' }, { key: 'speed', label: 'Speed Limit', min: 10, max: 200, step: 10, tip: 'km/h' },
]
const zones: { value: NonNullable<StreetSegment['zone']> | ''; label: string }[] = [{ value: '', label: 'As set below' }, { value: 'mixed', label: 'Mixed' }, { value: 'office', label: 'Offices' }, { value: 'apartment', label: 'Apartments' }, { value: 'deco', label: 'Art Deco' }, { value: 'house', label: 'Houses' }, { value: 'warehouse', label: 'Warehouses' }, { value: 'none', label: 'No buildings' }]
const controls: { value: StreetControl; label: string }[] = [{ value: 'auto', label: 'Automatic' }, { value: 'lights', label: 'Traffic lights' }, { value: 'stop', label: 'Stop signs' }, { value: 'yield', label: 'Give way' }, { value: 'none', label: 'None' }]
const BUILDING = [['density', 'Density', 0, 1, 0.05], ['minFloors', 'Fewest Floors', 1, 40, 1], ['maxFloors', 'Most Floors', 1, 60, 1], ['minWidth', 'Narrowest', 4, 60, 1], ['maxWidth', 'Widest', 4, 80, 1], ['depth', 'Depth', 5, 60, 1], ['setback', 'Set Back', 0, 30, 0.5], ['gap', 'Gap', 0, 30, 0.5]] as const
const button = 'rounded border border-line bg-input px-2 py-1.5 text-[11px] hover:bg-hover disabled:opacity-40'
</script>

<template>
  <div class="space-y-2 overflow-y-auto p-2.5 text-[11px]">
    <p v-if="!s?.open" class="p-4 text-center text-neutral-400">Open a scene to build streets.</p>
    <fieldset v-else class="space-y-2" :disabled="s.locked">
      <p v-if="s.locked" class="rounded bg-amber-950/60 px-2 py-1.5 text-amber-200">Stop the game to change streets.</p>
      <div class="grid grid-cols-2 gap-1.5" role="group" aria-label="Mode">
        <button type="button" :class="[button, s.active && s.mode === 'draw' && '!bg-accent text-white']" :aria-pressed="s.active && s.mode === 'draw'" @click="run('mode', 'draw')"><i class="fa-solid fa-pen mr-1.5" />Draw</button>
        <button type="button" :class="[button, s.active && s.mode === 'edit' && '!bg-accent text-white']" :aria-pressed="s.active && s.mode === 'edit'" @click="run('mode', 'edit')"><i class="fa-solid fa-arrow-pointer mr-1.5" />Edit</button>
      </div>
      <div class="grid grid-cols-3 gap-1.5" role="group" aria-label="Kind of curve">
        <button v-for="c in CURVES" :key="c.id" type="button" :class="[button, (editing?.curve ?? s.curve) === c.id && '!bg-accent text-white']" :aria-pressed="(editing?.curve ?? s.curve) === c.id" :title="`${c.label} (${c.key})`" @click="run('curve', c.id)"><i :class="c.icon" class="mr-1.5" />{{ c.label }}</button>
      </div>

      <Section :title="editing ? 'Selected Street' : 'New Streets'" icon="fa-solid fa-road text-slate-300">
        <div class="grid grid-cols-3 gap-1"><button v-for="p in STYLES" :key="p.id" type="button" :class="[button, '!px-1', preset === p.id && '!border-sky-500 text-sky-300']" @click="run('preset', p.id)">{{ p.label }}</button></div>
        <template v-if="shown"><FieldRow v-for="f in FIELDS" :key="f.key" :label="f.label" :tooltip="f.tip"><NumberField class="w-20" :title="f.label" :min="f.min" :max="f.max" :step="f.step" :integer="f.step === 1" :model-value="shown[f.key]" @update:model-value="v => setStyle({ [f.key]: v })" /></FieldRow></template>
        <SliderField v-if="!editing" label="Height above Ground" :min="0" :max="30" :step="0.5" soft-max :model-value="s.height" @update:model-value="v => run('height', v)" />
        <template v-else>
          <SelectField label="Buildings" :options="zones" :model-value="editing.zone ?? ''" @update:model-value="v => run('segment', { zone: v || undefined })" />
          <dl class="grid grid-cols-2 gap-x-3 gap-y-0.5 rounded bg-input/60 p-2 text-neutral-300">
            <dt class="text-neutral-400">Length</dt><dd class="text-right">{{ editing.length }} m</dd>
            <dt class="text-neutral-400">Above ground</dt><dd class="text-right">{{ editing.lowest }} to {{ editing.highest }} m</dd>
            <dt class="text-neutral-400">On a bridge</dt><dd class="text-right">{{ editing.bridge }} m</dd>
            <dt class="text-neutral-400">Steepest</dt><dd class="text-right" :class="editing.grade > 12 && 'text-amber-300'">{{ editing.grade }} %</dd>
          </dl>
          <div class="grid grid-cols-2 gap-1"><button type="button" :class="button" @click="run('split')">Add point</button><button type="button" :class="button" @click="run('reverse')">Turn round</button><button type="button" :class="button" @click="run('raise', 1)">Raise 1 m</button><button type="button" :class="button" @click="run('raise', -1)">Lower 1 m</button><button type="button" :class="button" title="Lays both ends on the ground" @click="run('drape')">Lay on ground</button><button type="button" :class="button" title="Adds points where hills would bury the street or hollows leave it in the air" @click="run('follow')">Follow ground</button><button type="button" :class="[button, 'col-span-2 text-red-300']" @click="run('remove')">Delete</button></div>
        </template>
      </Section>

      <Section v-if="s.node" :title="s.node.junction ? 'Selected Junction' : 'Selected Point'" icon="fa-solid fa-location-dot text-sky-400">
        <SelectField v-if="s.node.junction" label="Right of Way" :tooltip="`Now: ${s.node.effective}`" :options="controls" :model-value="s.node.control" @update:model-value="v => run('node', { control: v })" />
        <SliderField v-if="s.node.height !== null" label="Height above Ground" :min="0" :max="30" :step="0.1" soft-max :model-value="s.node.height" @update:model-value="v => run('node', { height: v })" />
        <div class="grid grid-cols-2 gap-1"><button type="button" :class="button" @click="run('drape')">Lay on ground</button><button type="button" :class="[button, 'text-red-300']" @click="run('remove')">Delete</button></div>
      </Section>

      <template v-if="s.settings">
        <Section title="Buildings" icon="fa-solid fa-building text-orange-200">
          <SelectField label="Style" :options="zones.filter(z => z.value && z.value !== 'none')" :model-value="s.settings.buildings.style" @update:model-value="v => run('settings', { buildings: { style: v } })" />
          <SliderField v-for="[key, label, min, max, step] in BUILDING" :key="key" :label="label" :min="min" :max="max" :step="step" :model-value="s.settings.buildings[key]" @update:model-value="v => run('settings', { buildings: { [key]: v } })" />
          <div class="grid grid-cols-2 gap-1">
            <button type="button" :class="[button, '!bg-accent text-white']" :disabled="!s.streets" @click="run('generate', {})">Generate</button><button type="button" :class="button" :disabled="!s.streets" @click="run('newSeed')">Another variation</button>
            <button type="button" :class="button" :disabled="!s.segment" @click="run('generate', { selected: true })">Only selected street</button><button type="button" :class="button" :disabled="!s.generated" @click="run('clear')">Remove {{ s.generated || '' }}</button>
          </div>
        </Section>
        <Section title="Traffic" icon="fa-solid fa-car text-sky-300">
          <SliderField label="Cars" :min="0" :max="80" :step="1" soft-max :model-value="s.settings.traffic.count" @update:model-value="v => run('settings', { traffic: { count: Math.round(v) } })" />
          <SliderField label="Around the Camera" tooltip="Metres; 0 = on all streets" :min="0" :max="600" :step="10" soft-max :model-value="s.settings.traffic.radius" @update:model-value="v => run('settings', { traffic: { radius: v } })" />
        </Section>
        <Section title="Bridges and Lanes" icon="fa-solid fa-bridge text-neutral-300">
          <SliderField label="Bridge from" tooltip="Metres above the ground at which the street stands on pillars instead of a ramp" :min="0.5" :max="10" :step="0.1" :model-value="s.settings.bridge.clearance" @update:model-value="v => run('settings', { bridge: { clearance: v } })" />
          <SliderField label="Pillars every" :min="8" :max="80" :step="1" :model-value="s.settings.bridge.spacing" @update:model-value="v => run('settings', { bridge: { spacing: v } })" />
          <SliderField label="Deck Thickness" :min="0.3" :max="4" :step="0.1" :model-value="s.settings.bridge.thickness" @update:model-value="v => run('settings', { bridge: { thickness: v } })" />
          <SliderField label="Lane Width" :min="2.5" :max="5" :step="0.1" :model-value="s.settings.laneWidth" @update:model-value="v => run('settings', { laneWidth: v })" />
        </Section>
      </template>
      <p class="px-1 text-neutral-500">{{ s.streets }} streets · {{ s.junctions }} junctions · {{ s.generated }} buildings</p>
    </fieldset>
  </div>
</template>
