<script setup lang="ts">
import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { ScriptField, ScriptInfo, ScriptRef, Vec3 } from '@studio/runtime/types'
import { errorMessage } from '@/lib/backend'
import { openFile } from '@/stores/documents'
import { onFilesChanged, scriptInfo } from '@/stores/project'
import { toast } from '@/stores/ui'
import AssetField from '@/components/inputs/AssetField.vue'
import CheckField from '@/components/inputs/CheckField.vue'
import ColorField from '@/components/inputs/ColorField.vue'
import FieldRow from '@/components/inputs/FieldRow.vue'
import NumberField from '@/components/inputs/NumberField.vue'
import SliderField from '@/components/inputs/SliderField.vue'
import TextField from '@/components/inputs/TextField.vue'
import Vec3Field from '@/components/inputs/Vec3Field.vue'

const props = defineProps<{ script: ScriptRef; first: boolean; last: boolean }>()
const emit = defineEmits<{ change: [key: string, fn: (s: ScriptRef) => void]; remove: []; move: [by: -1 | 1] }>()
const info = shallowRef<ScriptInfo | null>(null)
const error = ref('')
let ticket = 0
async function load() {
  const mine = ++ticket
  try { const i = await scriptInfo(props.script.src); if (mine === ticket) { info.value = i; error.value = '' } }
  catch (e) { if (mine === ticket) { info.value = null; error.value = errorMessage(e) } }
}
watch(() => props.script.src, load, { immediate: true })
onScopeDispose(onFilesChanged(c => { if (c.some(x => x.path === props.script.src)) void load() }))

const value = (f: ScriptField) => props.script.props?.[f.name] ?? f.default
const changed = (f: ScriptField) => props.script.props?.[f.name] !== undefined
const set = (f: ScriptField, v: unknown) => emit('change', `prop.${f.name}`, s => { (s.props ??= {})[f.name] = v })
const reset = (f: ScriptField) => emit('change', `prop.${f.name}`, s => { if (s.props) { delete s.props[f.name]; if (!Object.keys(s.props).length) delete s.props } })
const num = (f: ScriptField) => { const n = Number(value(f)); return Number.isFinite(n) ? n : 0 }
const vec = (f: ScriptField): Vec3 => ({ x: 0, y: 0, z: 0, ...(value(f) as Partial<Vec3> | null) })
</script>

<template>
  <div class="rounded border border-line bg-input/60">
    <div class="flex items-center gap-1.5 px-2 py-1">
      <input type="checkbox" class="accent-accent-bright" title="Enabled" :checked="script.enabled !== false" @change="emit('change', 'enabled', s => { s.enabled = ($event.target as HTMLInputElement).checked })" />
      <button type="button" class="min-w-0 flex-1 truncate text-left font-mono text-[11px] text-amber-300 hover:underline" :title="`Open ${script.src}`" @click="openFile(script.src)">{{ script.src.split('/').pop() }}</button>
      <button v-if="!first" type="button" class="text-neutral-500 hover:text-white" title="Run earlier" @click="emit('move', -1)"><i class="fa-solid fa-arrow-up text-[9px]" /></button>
      <button v-if="!last" type="button" class="text-neutral-500 hover:text-white" title="Run later" @click="emit('move', 1)"><i class="fa-solid fa-arrow-down text-[9px]" /></button>
      <button type="button" class="text-neutral-500 hover:text-red-400" title="Detach script" @click="emit('remove')"><i class="fa-solid fa-xmark text-[10px]" /></button>
    </div>
    <div v-if="error" class="border-t border-line px-2 py-1 text-[11px] text-red-300">{{ error }}</div>
    <div v-else-if="info?.kind === 'module'" class="border-t border-line px-2 py-1 text-[11px] text-amber-300">This file has no default Behaviour class, so nothing will run.</div>
    <div v-else-if="info?.fields.length" class="space-y-1.5 border-t border-line p-2">
      <div v-for="f in info.fields" :key="f.name" class="flex items-start gap-1">
        <div class="min-w-0 flex-1">
          <SliderField v-if="f.type === 'number' && f.min !== undefined && f.max !== undefined" :label="f.label" :tooltip="f.tooltip" :min="f.min" :max="f.max" :step="f.step ?? (f.max - f.min) / 100" :model-value="num(f)" @update:model-value="set(f, $event)" />
          <FieldRow v-else-if="f.type === 'number'" :label="f.label" :tooltip="f.tooltip"><NumberField class="w-24" :title="f.label" :min="f.min" :max="f.max" :step="f.step ?? 0.1" :model-value="num(f)" @update:model-value="set(f, $event)" /></FieldRow>
          <CheckField v-else-if="f.type === 'boolean'" :label="f.label" :tooltip="f.tooltip" :model-value="Boolean(value(f))" @update:model-value="set(f, $event)" />
          <ColorField v-else-if="f.type === 'color'" :label="f.label" :tooltip="f.tooltip" :model-value="String(value(f) ?? '#ffffff')" @update:model-value="set(f, $event)" />
          <Vec3Field v-else-if="f.type === 'vec3'" :label="f.label" :title="f.tooltip" :model-value="vec(f)" @axis="(a, v) => set(f, { ...vec(f), [a]: v })" />
          <AssetField v-else-if="f.type === 'asset'" :label="f.label" :tooltip="f.tooltip" :types="[]" :model-value="String(value(f) ?? '')" @update:model-value="set(f, $event)" @reject="toast($event, 'warn')" />
          <TextField v-else :label="f.label" :tooltip="f.tooltip" :model-value="String(value(f) ?? '')" @update:model-value="set(f, $event)" />
        </div>
        <button type="button" class="mt-1 w-3 text-[9px] text-neutral-500 hover:text-white" :class="!changed(f) && 'invisible'" title="Reset to the script's default" @click="reset(f)"><i class="fa-solid fa-rotate-left" /></button>
      </div>
    </div>
  </div>
</template>
