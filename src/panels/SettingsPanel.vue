<script setup lang="ts">
/** Project settings. Each valid change is saved to project.studio.json when the field is committed. */
import { computed, ref, watch } from 'vue'
import type { ProjectSettings } from '@studio/runtime/types'
import { filesOfType, project, saveSettings } from '@/stores/project'
import AssetField from '@/components/inputs/AssetField.vue'
import { reportError, toast } from '@/stores/ui'

const clone = (s: ProjectSettings): ProjectSettings => JSON.parse(JSON.stringify(s)) as ProjectSettings
const draft = ref<ProjectSettings | null>(null)
const status = ref('')
watch(() => project.info?.settings, s => { draft.value = s ? clone(s) : null }, { immediate: true, deep: true })

const scenes = computed(() => filesOfType('scene').map(f => f.path))
const errors = computed(() => {
  const d = draft.value
  const out: Record<string, string> = {}
  if (!d) return out
  const range = (key: string, value: unknown, min: number, max: number, whole = false): void => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (whole && !Number.isInteger(value))) out[key] = `Enter a${whole ? ' whole' : ''} number from ${min} to ${max}`
  }
  if (!d.name.trim()) out.name = 'Enter a name'
  if (!/^\d+\.\d+\.\d+$/.test(d.version)) out.version = 'Use the form 1.2.3'
  range('width', d.window.width, 200, 16384, true)
  range('height', d.window.height, 150, 16384, true)
  range('maxPixelRatio', d.rendering.maxPixelRatio, 0.25, 4)
  if (d.build.maxTextureSize !== 0) range('maxTextureSize', d.build.maxTextureSize, 64, 16384, true)
  range('fixedTimeStep', d.physics.fixedTimeStep, 0.002, 0.1)
  for (const axis of ['x', 'y', 'z'] as const) range('gravity', d.physics.gravity[axis], -1000, 1000)
  return out
})

function setIcon(path: string): void { if (draft.value) { draft.value.build.icon = path; status.value = ''; commit() } }

let queue = Promise.resolve()
function commit(): void {
  const d = draft.value
  if (!d || !project.info || Object.keys(errors.value).length) return
  const root = project.info.root
  const next = clone(d)
  queue = queue.then(async () => {
    if (!project.info || project.info.root !== root) return
    const before = project.info.settings
    if (JSON.stringify(before) === JSON.stringify(next)) return
    project.info.settings = next
    try { await saveSettings(); status.value = 'Saved' } catch (e) {
      if (project.info?.root === root) project.info.settings = before
      status.value = 'Not saved'
      reportError('Saving project settings', e)
    }
  })
}
</script>

<template>
  <form v-if="draft" class="h-full overflow-y-auto bg-panel p-4" @submit.prevent @change="status = ''; commit()">
    <div class="mx-auto max-w-xl space-y-6">
      <div class="flex items-baseline justify-between"><h2 class="text-sm font-semibold text-white">Project settings</h2><span class="text-neutral-500" role="status">{{ Object.keys(errors).length ? 'Fix the marked fields to save' : status }}</span></div>

      <fieldset class="space-y-2"><legend class="mb-2 font-semibold text-neutral-200">Game</legend>
        <label class="row"><span>Name</span><span><input v-model="draft.name" class="field" :aria-invalid="!!errors.name" /><small v-if="errors.name">{{ errors.name }}</small></span></label>
        <label class="row"><span>Version</span><span><input v-model="draft.version" class="field" :aria-invalid="!!errors.version" /><small v-if="errors.version">{{ errors.version }}</small></span></label>
        <label class="row"><span>Start scene</span><select v-model="draft.startScene" class="field"><option v-if="!scenes.includes(draft.startScene)" :value="draft.startScene">{{ draft.startScene ? `${draft.startScene} (missing)` : 'Choose a scene' }}</option><option v-for="s in scenes" :key="s" :value="s">{{ s }}</option></select></label>
      </fieldset>

      <fieldset class="space-y-2"><legend class="mb-2 font-semibold text-neutral-200">Window</legend>
        <label class="row"><span>Title</span><input v-model="draft.window.title" class="field" /></label>
        <label class="row"><span>Width</span><span><input v-model.number="draft.window.width" type="number" class="field" :aria-invalid="!!errors.width" /><small v-if="errors.width">{{ errors.width }}</small></span></label>
        <label class="row"><span>Height</span><span><input v-model.number="draft.window.height" type="number" class="field" :aria-invalid="!!errors.height" /><small v-if="errors.height">{{ errors.height }}</small></span></label>
        <label class="row"><span>Fullscreen</span><input v-model="draft.window.fullscreen" type="checkbox" /></label>
        <label class="row"><span>Resizable</span><input v-model="draft.window.resizable" type="checkbox" /></label>
      </fieldset>

      <fieldset class="space-y-2"><legend class="mb-2 font-semibold text-neutral-200">Rendering</legend>
        <label class="row"><span>Antialiasing</span><input v-model="draft.rendering.antialias" type="checkbox" /></label>
        <label class="row"><span title="Caps resolution on high-density displays. Lower is faster.">Max pixel ratio</span><span><input v-model.number="draft.rendering.maxPixelRatio" type="number" step="0.25" class="field" :aria-invalid="!!errors.maxPixelRatio" /><small v-if="errors.maxPixelRatio">{{ errors.maxPixelRatio }}</small></span></label>
      </fieldset>

      <fieldset class="space-y-2"><legend class="mb-2 font-semibold text-neutral-200">Physics</legend>
        <div class="row"><span>Gravity (m/s²)</span><span><span class="grid grid-cols-3 gap-1.5"><input v-for="axis in (['x', 'y', 'z'] as const)" :key="axis" v-model.number="draft.physics.gravity[axis]" type="number" step="0.1" class="field" :aria-label="`Gravity ${axis}`" :aria-invalid="!!errors.gravity" /></span><small v-if="errors.gravity">{{ errors.gravity }}</small></span></div>
        <label class="row"><span>Fixed step (s)</span><span><input v-model.number="draft.physics.fixedTimeStep" type="number" step="any" class="field" :aria-invalid="!!errors.fixedTimeStep" /><small v-if="errors.fixedTimeStep">{{ errors.fixedTimeStep }}</small></span></label>
      </fieldset>

      <fieldset class="space-y-2"><legend class="mb-2 font-semibold text-neutral-200">Build</legend>
        <label class="row"><span title="Off: only assets reachable from the start scene are shipped.">Include all assets</span><input v-model="draft.build.includeAllAssets" type="checkbox" /></label>
        <label class="row"><span title="Larger textures, including those inside models, are scaled down in builds. GIFs, KTX2 images and environment maps keep their size. 0 keeps the original size.">Max texture size</span><span><input v-model.number="draft.build.maxTextureSize" type="number" step="1" class="field" :aria-invalid="!!errors.maxTextureSize" /><small v-if="errors.maxTextureSize">{{ errors.maxTextureSize }}</small></span></label>
        <div class="row"><span title="A square image, ideally a PNG of 256 px or more. Used for the Windows executable and the web page.">Game icon</span><AssetField name="Game icon" :model-value="draft.build.icon ?? ''" :types="['texture']" @update:model-value="setIcon" @reject="toast($event, 'warn')" /></div>
      </fieldset>
    </div>
  </form>
</template>

<style scoped>
.row { display: grid; grid-template-columns: 10rem 1fr; align-items: center; gap: 0.75rem; color: #a3a3a3; }
.row input[type="checkbox"] { justify-self: start; }
small { display: block; margin-top: 0.125rem; color: #fca5a5; }
</style>
