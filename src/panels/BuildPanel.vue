<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { open } from '@tauri-apps/plugin-dialog'
import { backend, type BuildOptions, type BuildResult, type Diagnostic } from '@/lib/backend'
import { project, saveSettings } from '@/stores/project'
import { log, openPanel, reportError, toast } from '@/stores/ui'
import { flushMaterialAssets } from '@/inspector/materialAsset'
import { openFile, saveAll } from '@/stores/documents'
import { saveScene, sceneState } from '@/stores/scene'
import { formatBytes, nameOf } from '@/project/files'

const key = computed(() => `studio.build:${project.info?.root ?? ''}`)
type Target = BuildOptions['target']
const targets = [
  { id: 'web', icon: 'fa-solid fa-globe', title: 'Web', text: 'A static folder for any web host' },
  { id: 'desktop', icon: 'fa-solid fa-desktop', title: 'Desktop', text: 'One executable for this operating system' },
  { id: 'server', icon: 'fa-solid fa-server', title: 'Server', text: 'Hosts multiplayer games, needs Node.js 20' },
] as const
const defaults = { target: 'web' as Target, webDir: '', desktopDir: '', serverDir: '', compress: true, minify: true }
const options = reactive({ ...defaults })
watch(key, k => {
  let saved = {}
  try { saved = JSON.parse(localStorage.getItem(k) ?? '{}') } catch { /* defaults */ }
  const root = project.info?.root ?? ''
  const sep = root.includes('\\') ? '\\' : '/'
  Object.assign(options, defaults, { webDir: `${root}${sep}Builds${sep}web`, desktopDir: `${root}${sep}Builds${sep}desktop`, serverDir: `${root}${sep}Builds${sep}server` }, saved)
}, { immediate: true })
watch(options, value => localStorage.setItem(key.value, JSON.stringify(value)))
const outDir = computed({ get: () => options[`${options.target}Dir`], set: v => { options[`${options.target}Dir`] = v } })

const running = ref(false)
const steps = ref<string[]>([])
const progress = ref(0)
const diagnostics = ref<Diagnostic[]>([])
const result = ref<(BuildResult & { target: Target }) | null>(null)
const previewUrl = ref('')
const settings = computed(() => project.info?.settings)

async function browse(): Promise<void> {
  try {
    const dir = await open({ directory: true, title: 'Choose the build folder', defaultPath: outDir.value })
    if (typeof dir === 'string') outDir.value = dir
  } catch (e) { reportError('Could not choose a folder', e) }
}
async function build(): Promise<void> {
  if (running.value || !project.info) return
  const target = options.target
  running.value = true
  steps.value = []; diagnostics.value = []; progress.value = 0; result.value = null
  try {
    await stopPreview()
    if ((await flushMaterialAssets()).length || !(await saveAll()) || (sceneState.dirty && !(await saveScene()))) { toast('Build cancelled: some changes could not be saved.', 'warn'); return }
    await saveSettings()
    const done = await backend.build({ target, outDir: outDir.value, compress: options.compress, minify: options.minify }, event => {
      if (event.type === 'step') { steps.value.push(event.message); progress.value = event.progress } else diagnostics.value.push(event.diagnostic)
    })
    diagnostics.value = done.diagnostics
    result.value = { ...done, target }
    if (done.ok) { progress.value = 1; log('action', `Built ${target} version in ${(done.durationMs / 1000).toFixed(1)} s: ${done.outDir}`) }
    else log('error', `Build failed with ${done.diagnostics.filter(d => d.severity === 'error').length} errors`)
  } catch (e) { reportError('Build failed', e) } finally { running.value = false }
}
async function run(): Promise<void> {
  const built = result.value
  if (!built) return
  try {
    if (built.target === 'web') { previewUrl.value = await backend.previewStart(built.outDir); await backend.openExternal(previewUrl.value) }
    else await backend.openExternal(built.entry)
  } catch (e) { reportError('Could not start the game', e) }
}
async function stopPreview(): Promise<void> {
  if (!previewUrl.value) return
  previewUrl.value = ''
  await backend.previewStop()
}
const showFolder = async () => { try { await backend.openExternal(result.value!.outDir) } catch (e) { reportError('Could not open the folder', e) } }
const goTo = async (d: Diagnostic) => { try { await openFile(d.path, { line: d.line, column: d.column }) } catch (e) { reportError(`Could not open ${d.path}`, e) } }
async function persist(): Promise<void> { try { await saveSettings() } catch (e) { reportError('Could not save the project settings', e) } }
onBeforeUnmount(() => { stopPreview().catch(e => console.error(e)) })
</script>

<template>
  <div class="h-full overflow-y-auto bg-panel p-3 text-xs text-neutral-200">
    <div v-if="settings" class="mx-auto flex max-w-2xl flex-col gap-3">
      <div class="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Build target">
        <button v-for="t in targets" :key="t.id" role="radio" :aria-checked="options.target === t.id" :disabled="running" class="flex items-center gap-3 rounded-md border p-2.5 text-left" :class="options.target === t.id ? 'border-sky-500 bg-accent/40' : 'border-line bg-bg hover:bg-hover'" @click="options.target = t.id">
          <i :class="t.icon" class="text-lg text-sky-300" /><span><b class="block font-semibold">{{ t.title }}</b><span class="text-[11px] text-neutral-400">{{ t.text }}</span></span>
        </button>
      </div>

      <label class="block"><span class="mb-1 block text-neutral-400">Output folder</span>
        <span class="flex gap-1.5"><input v-model="outDir" type="text" spellcheck="false" :disabled="running" class="min-w-0 flex-1 rounded border border-line bg-input px-2 py-1 font-mono text-[11px] outline-none focus:border-sky-500" /><button class="rounded border border-line bg-bg px-2 hover:bg-hover" :disabled="running" @click="browse">Browse...</button></span>
      </label>

      <div class="grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border border-line bg-bg/60 p-2.5">
        <label class="flex items-center gap-2"><input v-model="options.minify" type="checkbox" :disabled="running" />Minify scripts</label>
        <label class="flex items-center gap-2" :class="{ 'opacity-50': options.target === 'server' }"><input v-model="options.compress" type="checkbox" :disabled="running || options.target === 'server'" />Compress files (Brotli, gzip)</label>
        <label class="flex items-center gap-2" title="Off: only assets reachable from the start scene are shipped"><input v-model="settings.build.includeAllAssets" type="checkbox" :disabled="running" @change="persist" />Include unused assets</label>
        <label class="flex items-center justify-between gap-2">Largest texture
          <select v-model.number="settings.build.maxTextureSize" :disabled="running" class="rounded border border-line bg-input px-1 py-0.5" @change="persist"><option :value="0">Original</option><option v-for="s in [512, 1024, 2048, 4096]" :key="s" :value="s">{{ s }} px</option></select>
        </label>
        <p class="col-span-2 text-[11px] text-neutral-400">{{ settings.window.title }} {{ settings.version }}, starting with {{ settings.startScene ? nameOf(settings.startScene) : 'no scene' }}. <button class="text-sky-400 hover:underline" @click="openPanel('settings')">Project settings</button></p>
      </div>

      <button class="rounded bg-sky-600 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-50" :disabled="running || !outDir.trim() || !settings.startScene" @click="build"><i class="mr-2" :class="running ? 'fa-solid fa-circle-notch fa-spin' : 'fa-solid fa-hammer'" />{{ running ? 'Building...' : options.target === 'server' ? 'Build Server' : `Build for ${options.target === 'web' ? 'Web' : 'Desktop'}` }}</button>

      <div v-if="running || steps.length" aria-live="polite">
        <div class="h-1.5 overflow-hidden rounded bg-input" role="progressbar" :aria-valuenow="Math.round(progress * 100)" aria-valuemin="0" aria-valuemax="100"><div class="h-full bg-accent-bright transition-[width]" :style="{ width: `${progress * 100}%` }" /></div>
        <p class="mt-1 text-[11px] text-neutral-400">{{ steps.at(-1) }}</p>
      </div>

      <section v-if="result" class="rounded-md border p-2.5" :class="result.ok ? 'border-emerald-700 bg-emerald-950/30' : 'border-red-700 bg-red-950/30'">
        <template v-if="result.ok">
          <p class="font-semibold text-emerald-300"><i class="fa-solid fa-circle-check mr-1.5" />Build finished in {{ (result.durationMs / 1000).toFixed(1) }} s</p>
          <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[11px]"><dt class="text-neutral-400">Files</dt><dd>{{ result.files }}</dd><dt class="text-neutral-400">Size</dt><dd>{{ formatBytes(result.totalBytes) }}<template v-if="result.compressedBytes && result.compressedBytes !== result.totalBytes">, {{ formatBytes(result.compressedBytes) }} compressed</template></dd><dt class="text-neutral-400">Engine</dt><dd>{{ { lean: 'Lean (only what the engine uses)', full: 'Full Babylon.js (needed by a script)', server: 'Dedicated server, draws nothing' }[result.player] }}</dd><dt class="text-neutral-400">Folder</dt><dd class="select-text break-all font-mono">{{ result.outDir }}</dd></dl>
          <p v-if="result.target === 'server'" class="mt-2 text-[11px] text-neutral-300">Copy the folder to a computer with Node.js 20 or newer and start it with start.cmd (Windows) or start.sh. Everyone who can reach that computer can join. README.txt lists the options.</p>
          <div class="mt-2.5 flex gap-1.5">
            <button v-if="result.target !== 'server' || result.entry.endsWith('.cmd')" class="rounded bg-emerald-700 px-3 py-1 text-white hover:bg-emerald-600" @click="run"><i class="fa-solid fa-play mr-1.5" />{{ { web: 'Preview in Browser', desktop: 'Run Game', server: 'Start Server' }[result.target] }}</button>
            <button class="rounded border border-line bg-bg px-3 py-1 hover:bg-hover" @click="showFolder">Open Folder</button>
            <button v-if="previewUrl" class="rounded border border-line bg-bg px-3 py-1 hover:bg-hover" @click="stopPreview().catch(e => reportError('Could not stop the preview', e))">Stop Preview ({{ previewUrl }})</button>
          </div>
        </template>
        <p v-else class="font-semibold text-red-300"><i class="fa-solid fa-circle-xmark mr-1.5" />Build failed. Fix the errors below and build again.</p>
      </section>

      <ul v-if="diagnostics.length" class="rounded-md border border-line bg-bg/60">
        <li v-for="(d, i) in diagnostics" :key="i"><button class="flex w-full items-start gap-2 border-b border-line/50 px-2 py-1.5 text-left hover:bg-hover" @click="goTo(d)"><i class="mt-0.5" :class="d.severity === 'error' ? 'fa-solid fa-circle-xmark text-red-400' : 'fa-solid fa-triangle-exclamation text-amber-400'" /><span class="flex-1">{{ d.message }}</span><span class="text-sky-400">{{ nameOf(d.path) }}:{{ d.line }}</span></button></li>
      </ul>
    </div>
  </div>
</template>
