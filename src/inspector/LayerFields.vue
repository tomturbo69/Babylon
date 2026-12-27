<script setup lang="ts">
import type { MaterialDef, MaterialLayer } from '@studio/runtime/types'
import { completeLayer, defaultLayer, MAX_LAYERS } from '@studio/runtime/defaults'
import AssetField from '@/components/inputs/AssetField.vue'
import CheckField from '@/components/inputs/CheckField.vue'
import ColorField from '@/components/inputs/ColorField.vue'
import SliderField from '@/components/inputs/SliderField.vue'
import { project } from '@/stores/project'
import { toast } from '@/stores/ui'

const props = defineProps<{ def: MaterialDef }>()
const emit = defineEmits<{ change: [key: string, fn: (def: MaterialDef) => void] }>()

const maps = [['albedo', 'Albedo'], ['normal', 'Normal'], ['roughness', 'Roughness'], ['metallic', 'Metallic'], ['height', 'Height']] as const
type Slider = [key: 'size' | 'offsetX' | 'offsetZ' | 'rotation' | 'opacity' | 'coverage' | 'patchSize' | 'heightBlend' | 'relief' | 'normalStrength' | 'roughnessScale' | 'specular', label: string, min: number, max: number, step: number, overlay?: boolean]
const sliders: Slider[] = [
  ['opacity', 'Opacity', 0, 1, 0.01, true], ['coverage', 'Coverage', 0, 1, 0.01, true], ['patchSize', 'Patch size (m)', 0.2, 40, 0.1, true], ['heightBlend', 'Height blend', 0, 1, 0.01, true],
  ['size', 'Texture size (m)', 0.25, 20, 0.05], ['offsetX', 'Offset X (m)', -20, 20, 0.05], ['offsetZ', 'Offset Z (m)', -20, 20, 0.05], ['rotation', 'Rotation (°)', 0, 360, 1],
  ['normalStrength', 'Normal strength', 0, 2, 0.05], ['roughnessScale', 'Roughness', 0, 2, 0.01], ['specular', 'Shine', 0, 1, 0.01], ['relief', 'Depth (m)', 0, 0.1, 0.002],
]
const layer = (i: number) => completeLayer(props.def.layers![i])
const set = <K extends keyof MaterialLayer>(i: number, key: K, value: MaterialLayer[K]) => emit('change', `layers.${i}.${key}`, d => { d.layers![i] = { ...completeLayer(d.layers![i]), [key]: value } })
/** Choosing the colour of a set brings the other pictures that lie beside it under the usual names. */
function setMap(i: number, key: (typeof maps)[number][0], path: string) {
  set(i, key, path)
  const match = key === 'albedo' && /^(.*[/_])(color|albedo|c)\.(jpg|jpeg|png|webp)$/i.exec(path)
  if (!match) return
  const found = (...names: string[]) => project.files.find(f => names.some(n => f.path.toLowerCase() === `${match[1]}${n}.${match[3]}`.toLowerCase()))?.path ?? ''
  set(i, 'normal', found('normal', 'n')); set(i, 'roughness', found('roughness', 'r')); set(i, 'metallic', found('metallic', 'metalness', 'm')); set(i, 'height', found('height', 'displacement', 'h'))
}
const add = () => emit('change', 'layers', d => { d.layers = [...d.layers!, { ...defaultLayer(), coverage: d.layers!.length ? 0.4 : 1 }] })
const remove = (i: number) => emit('change', 'layers', d => { d.layers = d.layers!.filter((_, n) => n !== i) })
const move = (i: number) => emit('change', 'layers', d => { const l = [...d.layers!];[l[i - 1], l[i]] = [l[i]!, l[i - 1]!]; d.layers = l })
const reject = (m: string) => toast(m, 'warn')
</script>

<template>
  <div class="border-t border-line pt-2 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">Layers</div>
  <p class="text-[10px] text-neutral-500">Laid out in metres of the world. Each layer covers the ones above it in this list.</p>
  <SliderField label="Light and dark patches" :model-value="def.macroVariation ?? 0.25" @update:model-value="v => emit('change', 'macroVariation', d => { d.macroVariation = v })" />
  <details v-for="(_, i) in def.layers" :key="i" class="rounded border border-line px-2 py-1" :open="i === 0">
    <summary class="cursor-pointer text-[11px] text-neutral-300">{{ i ? `Layer ${i + 1}` : 'Base' }} <span class="text-neutral-500">{{ layer(i).albedo.split('/').slice(-2)[0] }}</span></summary>
    <div class="mt-1 space-y-1.5">
      <AssetField v-for="[key, label] in maps" :key="key" :label="label" :types="['texture']" :model-value="layer(i)[key]" @update:model-value="setMap(i, key, $event)" @reject="reject" />
      <ColorField label="Tint" :model-value="layer(i).tint" @update:model-value="set(i, 'tint', $event)" />
      <SliderField v-for="[key, label, min, max, step] in sliders.filter(s => i > 0 || !s[5])" :key="key" :label="label" :min="min" :max="max" :step="step" soft-max :model-value="layer(i)[key]" @update:model-value="set(i, key, $event)" />
      <CheckField label="Hide repeats" tooltip="Shuffles pieces of the picture. Leave off for paving, bricks and other regular patterns." :model-value="layer(i).untile" @update:model-value="set(i, 'untile', $event)" />
      <div class="flex justify-between text-[11px]">
        <button v-if="i > 1" type="button" class="text-sky-400 hover:text-sky-300" @click="move(i)">Move up</button><span v-else />
        <button v-if="i > 0" type="button" class="text-red-400 hover:text-red-300" @click="remove(i)">Remove layer</button>
      </div>
    </div>
  </details>
  <button v-if="(def.layers?.length ?? 0) < MAX_LAYERS" type="button" class="w-full rounded border border-line py-1 text-[11px] text-neutral-300 hover:bg-white/5" @click="add">Add layer</button>
</template>
