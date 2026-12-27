<script setup lang="ts">
import type { MaterialDef, ShaderParamValue, ShaderUniform } from '@studio/runtime/types'
import { toast } from '@/stores/ui'
import AssetField from '@/components/inputs/AssetField.vue'
import CheckField from '@/components/inputs/CheckField.vue'
import ColorField from '@/components/inputs/ColorField.vue'
import NumberField from '@/components/inputs/NumberField.vue'
import FieldRow from '@/components/inputs/FieldRow.vue'
import SelectField from '@/components/inputs/SelectField.vue'
import SliderField from '@/components/inputs/SliderField.vue'
import { setOptional } from './edits'
import LayerFields from './LayerFields.vue'
import { useCompiledShader } from './useCompiledShader'

const props = defineProps<{ def: MaterialDef }>()
/** The host applies the mutation to an entity or to a material file. */
const emit = defineEmits<{ change: [key: string, fn: (def: MaterialDef) => void] }>()
const { shader, error } = useCompiledShader(() => props.def.shader)

type OptionalPath = 'albedoTexture' | 'normalTexture' | 'ormTexture' | 'emissiveTexture' | 'shader' | 'texturePattern'
const set = <K extends keyof MaterialDef>(key: K, value: MaterialDef[K]) => emit('change', key, d => { d[key] = value })
const setPath = (key: OptionalPath, value: string) => emit('change', key, d => setOptional(d, key, value))
const setTiling = (axis: 'u' | 'v', value: number) => emit('change', `tiling.${axis}`, d => { d.tiling = { u: 1, v: 1, ...d.tiling, [axis]: value } })
const textures: { key: OptionalPath; label: string; tip?: string }[] = [
  { key: 'albedoTexture', label: 'Albedo', tip: 'An image or a procedural *.tex.json' }, { key: 'normalTexture', label: 'Normal' },
  { key: 'ormTexture', label: 'ORM', tip: 'Occlusion (R), roughness (G), metallic (B)' }, { key: 'emissiveTexture', label: 'Emissive' },
]
const patterns = [{ value: '', label: 'None' }, { value: 'grid', label: 'Tech Grid' }, { value: 'checker', label: 'Checker' }, { value: 'carbon', label: 'Carbon Fiber' }]

const param = (name: string, fallback: ShaderParamValue) => props.def.shaderParams?.[name] ?? fallback
const setParam = (name: string, value: ShaderParamValue) => emit('change', `param.${name}`, d => { (d.shaderParams ??= {})[name] = value })
function vector(u: ShaderUniform): number[] {
  const size = Number(u.type.slice(3)), v = param(u.name, u.default)
  return Array.from({ length: size }, (_, i) => { const n = Array.isArray(v) ? v[i] : 0; return typeof n === 'number' && Number.isFinite(n) ? n : 0 })
}
const setVector = (u: ShaderUniform, i: number, n: number) => { const v = vector(u); v[i] = n; setParam(u.name, v) }
const reject = (m: string) => toast(m, 'warn')
</script>

<template>
  <ColorField label="Albedo Color" :model-value="def.color" @update:model-value="set('color', $event)" />
  <ColorField label="Emissive Color" :model-value="def.emissive" @update:model-value="set('emissive', $event)" />
  <SliderField label="Emissive Intensity" :max="10" :step="0.1" soft-max :model-value="def.emissiveIntensity ?? 1" @update:model-value="set('emissiveIntensity', $event)" />
  <SliderField label="Metallic" :model-value="def.metallic" @update:model-value="set('metallic', $event)" />
  <SliderField label="Roughness" :min="0.04" :model-value="def.roughness" @update:model-value="set('roughness', $event)" />
  <SliderField label="Clear Coat" :model-value="def.clearCoat ?? 0" @update:model-value="set('clearCoat', $event)" />
  <SliderField v-if="def.clearCoat" label="Clear Coat Roughness" :model-value="def.clearCoatRoughness ?? 0" @update:model-value="set('clearCoatRoughness', $event)" />
  <SliderField label="Alpha" :model-value="def.alpha" @update:model-value="set('alpha', $event)" />
  <CheckField label="Double Sided" :model-value="def.doubleSided ?? false" @update:model-value="set('doubleSided', $event)" />
  <CheckField label="Unlit" :model-value="def.unlit ?? false" @update:model-value="set('unlit', $event)" />

  <LayerFields v-if="def.layers?.length" :def="def" @change="(key, fn) => emit('change', key, fn)" />
  <template v-else>
  <div class="border-t border-line pt-2 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">Textures</div>
  <AssetField v-for="t in textures" :key="t.key" :label="t.label" :tooltip="t.tip" :types="t.key === 'albedoTexture' ? ['texture', 'proctexture'] : ['texture']" :model-value="def[t.key] ?? ''" @update:model-value="setPath(t.key, $event)" @reject="reject" />
  <SelectField label="Pattern" tooltip="Built-in procedural texture, used when there is no albedo texture" :options="patterns" :model-value="def.texturePattern ?? ''" @update:model-value="setPath('texturePattern', $event)" />
  <FieldRow label="Tiling">
    <NumberField class="w-20" label="U" :model-value="def.tiling?.u ?? 1" @update:model-value="setTiling('u', $event)" />
    <NumberField class="w-20" label="V" :model-value="def.tiling?.v ?? 1" @update:model-value="setTiling('v', $event)" />
  </FieldRow>

  <div class="border-t border-line pt-2 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">Surface Shader</div>
  <AssetField label="Shader" :types="['shader']" placeholder="Standard PBR" :model-value="def.shader ?? ''" @update:model-value="setPath('shader', $event)" @reject="reject" />
  <div v-if="error" class="rounded border border-red-500/40 bg-red-950/40 px-2 py-1 text-[11px] text-red-200">{{ error }}</div>
  <template v-if="shader">
    <template v-for="u in shader.uniforms" :key="u.name">
      <ColorField v-if="u.type === 'color'" :label="u.label || u.name" :model-value="String(param(u.name, u.default))" @update:model-value="setParam(u.name, $event)" />
      <CheckField v-else-if="u.type === 'bool'" :label="u.label || u.name" :model-value="Boolean(param(u.name, u.default))" @update:model-value="setParam(u.name, $event)" />
      <SliderField v-else-if="(u.type === 'float' || u.type === 'int') && u.min !== undefined && u.max !== undefined" :label="u.label || u.name" :min="u.min" :max="u.max" :step="u.type === 'int' ? 1 : (u.max - u.min) / 200" :model-value="Number(param(u.name, u.default)) || 0" @update:model-value="setParam(u.name, u.type === 'int' ? Math.round($event) : $event)" />
      <FieldRow v-else-if="u.type === 'float' || u.type === 'int'" :label="u.label || u.name">
        <NumberField class="w-24" :title="u.label || u.name" :integer="u.type === 'int'" :step="u.type === 'int' ? 1 : 0.1" :min="u.min" :max="u.max" :model-value="Number(param(u.name, u.default)) || 0" @update:model-value="setParam(u.name, $event)" />
      </FieldRow>
      <div v-else>
        <div class="mb-1 text-[11px] text-neutral-400">{{ u.label || u.name }}</div>
        <div class="flex gap-1.5"><NumberField v-for="(n, i) in vector(u)" :key="i" class="flex-1" :label="'XYZW'[i]" :model-value="n" @update:model-value="setVector(u, i, $event)" /></div>
      </div>
    </template>
    <AssetField v-for="t in shader.textures" :key="t.name" :label="t.label || t.name" :types="['texture']" :model-value="String(param(t.name, ''))" @update:model-value="setParam(t.name, $event)" @reject="reject" />
  </template>
  </template>
</template>
