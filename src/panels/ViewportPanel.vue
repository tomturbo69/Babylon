<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onFilesChanged } from '@/stores/project'
import { sceneState, registerSceneSync, stop } from '@/stores/scene'
import { registerCommand } from '@/stores/commands'
import { reportError } from '@/stores/ui'
import { dropAsset } from '@/viewport/drop'
import { setViewControl, type ViewPreset } from '@/viewport/view'
import { activeTool } from '@/viewport/tools'
import { EditorViewport } from '@/viewport/viewport'

const host = ref<HTMLDivElement>()
const canvas = ref<HTMLCanvasElement>()
const dropping = ref(false)
const failed = ref('')
const running = computed(() => sceneState.playState !== 'stopped')
const views: { id: ViewPreset; label: string }[] = [
  { id: 'persp', label: 'Persp' }, { id: 'top', label: 'Top' }, { id: 'front', label: 'Front' }, { id: 'side', label: 'Side' },
]
const hint = computed(() => activeTool()?.hint?.() ?? 'Left drag: orbit · Middle drag: pan · Wheel: zoom · Hold right + WASD/QE: fly · F: focus')
const number = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

// Not reactive: Babylon objects must stay out of Vue.
let viewport: EditorViewport | null = null
const cleanups: (() => void)[] = []

onMounted(() => {
  try { viewport = new EditorViewport(canvas.value!) } catch (e) {
    failed.value = 'The 3D view needs WebGL 2, which could not be started. Update your graphics driver and restart the editor.'
    reportError('Starting the 3D view', e)
    return
  }
  const v = viewport
  v.onPlayFailure = stop
  setViewControl({ pivot: () => v.pivotPoint(), groundAt: p => v.toolView?.groundAt(p.x, p.z, p.y) ?? null, preset: p => v.preset(p), focusSelection: () => v.focusSelection() })
  const resize = new ResizeObserver(() => v.resize())
  resize.observe(host.value!)
  const visibility = new IntersectionObserver(entries => v.setVisible(entries.at(-1)!.isIntersecting))
  visibility.observe(host.value!)
  const idle = () => !!sceneState.doc && !running.value
  cleanups.push(
    registerCommand({ id: 'view.focus', title: 'Focus Selection', category: 'View', key: 'F', when: idle, run: () => v.focusSelection() }),
    ...views.map(({ id, label }) => registerCommand({ id: `view.${id}`, title: `${label === 'Persp' ? 'Perspective' : label} View`, category: 'View', when: idle, run: () => v.preset(id) })),
    registerSceneSync(v),
    onFilesChanged(changes => v.filesChanged(changes)),
    watch(() => [sceneState.selection, sceneState.tool, sceneState.space, { ...sceneState.snap }, sceneState.showGrid, sceneState.wireframe], () => v.refresh()),
    () => { resize.disconnect(); visibility.disconnect(); setViewControl(null) },
  )
})
onBeforeUnmount(() => {
  cleanups.splice(0).forEach(fn => fn())
  viewport?.dispose()
  viewport = null
})

// A press that does not turn into a camera drag is a click.
let press: { x: number; y: number } | null = null
function onPointerDown(e: PointerEvent): void {
  canvas.value?.focus()
  press = e.button === 0 && !running.value && !viewport?.gizmoBusy ? { x: e.clientX, y: e.clientY } : null
}
function onPointerUp(e: PointerEvent): void {
  if (press && e.button === 0 && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 4) viewport?.click(e.clientX, e.clientY, e.ctrlKey || e.metaKey || e.shiftKey)
  press = null
}
function onDragOver(e: DragEvent): void {
  if (!e.dataTransfer?.types.includes('text/plain') || e.dataTransfer.types.includes('Files')) return
  e.preventDefault()
  dropping.value = true
}
function onDrop(e: DragEvent): void {
  dropping.value = false
  const path = e.dataTransfer?.getData('text/plain')
  if (!path || !viewport) return
  e.preventDefault()
  void dropAsset(path, viewport.pick(e.clientX, e.clientY), viewport.dropPoint(e.clientX, e.clientY))
}
const setView = (id: ViewPreset) => viewport?.preset(id)
</script>

<template>
  <div
    ref="host" class="relative h-full w-full overflow-hidden bg-bg" :class="{ 'ring-2 ring-inset ring-emerald-500/70': running }"
    @dragover="onDragOver" @dragleave="dropping = false" @drop="onDrop"
  >
    <canvas
      ref="canvas" tabindex="0" aria-label="3D view" class="block h-full w-full touch-none outline-none"
      @pointerdown="onPointerDown" @pointerup="onPointerUp"
    />
    <div v-if="failed" class="absolute inset-0 grid place-items-center bg-bg p-8 text-center text-neutral-300">{{ failed }}</div>
    <template v-else>
      <div class="pointer-events-none absolute left-2 top-2 flex items-center gap-1.5 font-mono text-[10px] text-neutral-200">
        <div class="flex gap-2 rounded border border-white/10 bg-black/60 px-2 py-1 tabular-nums">
          <span class="font-semibold text-emerald-400">{{ Math.round(sceneState.stats.fps) }} FPS</span>
          <span title="Draw calls">{{ sceneState.stats.drawCalls }} draws</span>
          <span>{{ sceneState.stats.meshes }} meshes</span>
          <span>{{ number.format(sceneState.stats.triangles) }} tris</span>
        </div>
        <div v-if="running" class="rounded bg-emerald-600 px-2 py-1 font-sans font-semibold text-white">
          {{ sceneState.playState === 'starting' ? 'Starting…' : sceneState.playState === 'paused' ? 'Paused' : 'Playing' }}
        </div>
      </div>
      <div v-if="!running && sceneState.doc" class="absolute right-2 top-2 flex gap-0.5 rounded border border-white/10 bg-black/60 p-0.5 text-[10px]">
        <button v-for="v in views" :key="v.id" type="button" class="rounded px-1.5 py-0.5 text-neutral-200 hover:bg-white/15" @click="setView(v.id)">{{ v.label }}</button>
      </div>
      <div v-if="!running && sceneState.doc" class="pointer-events-none absolute bottom-2 left-2 rounded bg-black/50 px-2 py-1 text-[10px] text-neutral-300">
        {{ hint }}
      </div>
      <div v-if="!sceneState.doc" class="absolute inset-0 grid place-items-center text-neutral-400">Open a scene from the Project panel to start editing.</div>
      <div v-if="dropping" class="pointer-events-none absolute inset-0 border-2 border-sky-400 bg-sky-400/10" />
    </template>
  </div>
</template>
