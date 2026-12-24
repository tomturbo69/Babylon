<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { backend, errorMessage, type AiConfig, type AiMessage, type BackendError } from '@/lib/backend'
import { project, refresh } from '@/stores/project'
import { sceneState } from '@/stores/scene'
import { log, reportError, toast } from '@/stores/ui'
import { bufferOf, documents, isDirty, openFile } from '@/stores/documents'
import { codePathOf, layoutState } from '@/layout'
import { applyError, parseSegments, sceneSummary, SYSTEM_PROMPT, type Segment } from '@/project/assistant'
import { lineDiff, type DiffLine } from '@/project/diff'
import { formatBytes, nameOf } from '@/project/files'

interface Entry { role: 'user' | 'assistant'; text: string; segments: Segment[]; sent?: string; failed?: boolean }
const entries = ref<Entry[]>([])
const input = ref('')
const loading = ref(false)
const scroller = ref<HTMLElement>()
const config = ref<AiConfig | null>(null)
const setup = reactive({ open: false, model: '', key: '', saving: false })
const share = reactive({ active: true, scene: true, scripts: false })
const SHARE_KEY = 'studio.assistant.share'
try { Object.assign(share, JSON.parse(localStorage.getItem(SHARE_KEY) ?? '{}')) } catch { /* defaults */ }
watch(share, value => localStorage.setItem(SHARE_KEY, JSON.stringify(value)))
watch(() => project.info?.root, () => { entries.value = []; conversation++ })
let conversation = 0

const MAX_CONTEXT = 600_000
/** The code tab used last; it stays the active file while focus is in this panel. */
const lastCode = ref<string | null>(null)
watch(() => layoutState.activePanel, id => { lastCode.value = codePathOf(id) ?? lastCode.value }, { immediate: true })
const activePath = computed(() => {
  const doc = documents.get(lastCode.value ?? '')
  return doc && !doc.external ? doc.path : null
})
const sources = computed(() => project.files.filter(f => (f.assetType === 'script' || f.assetType === 'shader') && f.path.startsWith('Assets/')))
const sharedFiles = computed(() => [...new Set([...(share.active && activePath.value ? [activePath.value] : []), ...(share.scripts ? sources.value.map(f => f.path) : [])])])
const notice = computed(() => {
  const parts: string[] = []
  if (share.scripts) parts.push(`${sources.value.length} scripts and shaders (${formatBytes(sources.value.reduce((n, f) => n + f.size, 0))})`)
  if (share.active && activePath.value && !(share.scripts && sources.value.some(f => f.path === activePath.value))) parts.push(nameOf(activePath.value))
  if (share.scene && sceneState.doc) parts.push(`object list of "${sceneState.doc.name}"`)
  return parts.length ? parts.join(', ') : 'only your messages'
})

onMounted(async () => {
  try { config.value = await backend.aiConfig(); setup.model = config.value.model; setup.open = !config.value.hasKey } catch (e) { reportError('Could not read the assistant settings', e) }
})
async function saveSetup(removeKey = false): Promise<void> {
  setup.saving = true
  try {
    config.value = await backend.aiConfigure(setup.model.trim(), removeKey ? '' : setup.key.trim() || null)
    setup.open = !config.value.hasKey
    toast(removeKey ? 'API key removed' : 'Assistant settings saved')
  } catch (e) { reportError('Could not save the assistant settings', e) } finally { setup.key = ''; setup.saving = false }
}

const readFile = async (path: string) => bufferOf(path)?.state.doc.toString() ?? (await backend.readText(path)).content
async function context(): Promise<string> {
  const parts: string[] = []
  if (share.scene && sceneState.doc) parts.push(`SCENE "${sceneState.doc.name}":\n${sceneSummary(sceneState.doc)}`)
  for (const path of sharedFiles.value) parts.push(`--- FILE: ${path}${path === activePath.value ? ' (open in the editor)' : ''} ---\n${await readFile(path)}`)
  const text = parts.join('\n\n')
  if (text.length > MAX_CONTEXT) throw new Error(`the shared project content is too large (${formatBytes(text.length)}). Turn off "All scripts" or share less.`)
  return text
}
async function toEnd(): Promise<void> { await nextTick(); scroller.value?.scrollTo({ top: scroller.value.scrollHeight }) }

async function send(text = input.value): Promise<void> {
  const prompt = text.trim()
  if (!prompt || loading.value) return
  if (!config.value?.hasKey) { setup.open = true; return }
  const id = conversation
  loading.value = true
  const sent = notice.value
  try {
    const shared = await context()
    // Earlier turns go without their project content; the current files are attached to the newest message only.
    const history: AiMessage[] = entries.value.filter(e => !e.failed).map(e => ({ role: e.role, text: e.text }))
    entries.value.push({ role: 'user', text: prompt, segments: [{ type: 'text', text: prompt }], sent })
    if (text === input.value) input.value = ''
    void toEnd()
    const reply = await backend.aiChat(SYSTEM_PROMPT, [...history, { role: 'user', text: shared ? `${shared}\n\nREQUEST:\n${prompt}` : prompt }])
    if (id === conversation) entries.value.push({ role: 'assistant', text: reply, segments: parseSegments(reply) })
  } catch (e) {
    if (id !== conversation) return
    const last = entries.value.at(-1)
    if (last?.role === 'user') last.failed = true
    entries.value.push({ role: 'assistant', text: '', segments: [{ type: 'text', text: `The request failed: ${errorMessage(e)}` }], failed: true })
    if (!input.value) input.value = prompt
  } finally { loading.value = false; void toEnd() }
}
function clear(): void { conversation++; entries.value = [] }

// ---------------------------------------------------------------- applying files
const review = ref<{ path: string; code: string; lines: DiffLine[]; exists: boolean; hash?: string; busy: boolean } | null>(null)
const exists = (path: string) => project.files.some(f => f.path === path)
const added = computed(() => review.value?.lines.filter(l => l.kind === 'add').length ?? 0)
const removed = computed(() => review.value?.lines.filter(l => l.kind === 'del').length ?? 0)
async function startReview(path: string, code: string): Promise<void> {
  const error = applyError(path)
  if (error) { toast(error, 'warn'); return }
  if (isDirty(path)) { toast(`Save or undo your changes in ${nameOf(path)} first.`, 'warn'); return }
  try {
    const current = exists(path) ? await backend.readText(path) : null
    const content = code.endsWith('\n') ? code : code + '\n'
    review.value = { path, code: content, exists: !!current, hash: current?.hash, lines: current ? lineDiff(current.content, content) : content.split('\n').map(text => ({ kind: 'add', text })), busy: false }
  } catch (e) { reportError(`Could not read ${path}`, e) }
}
async function apply(): Promise<void> {
  const r = review.value
  if (!r || r.busy) return
  if (isDirty(r.path) || (!r.exists && exists(r.path))) { review.value = null; toast(`${nameOf(r.path)} changed meanwhile. Review it again.`, 'warn'); return }
  r.busy = true
  try {
    await backend.writeText(r.path, r.code, r.hash)
    await refresh()
    review.value = null
    log('action', `Assistant ${r.exists ? 'changed' : 'created'} ${r.path}`, { path: r.path })
    await openFile(r.path)
  } catch (e) {
    review.value = null
    if ((e as BackendError | null)?.code === 'conflict') toast(`${nameOf(r.path)} changed on disk. Review it again.`, 'warn')
    else reportError(`Could not write ${r.path}`, e)
  }
}
async function copy(code: string): Promise<void> { try { await navigator.clipboard.writeText(code); toast('Copied') } catch (e) { reportError('Copy failed', e) } }
const MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2']
const QUICK = [
  { label: 'Explain file', prompt: 'Explain the open file and suggest improvements.', needsFile: true },
  { label: 'Orbiting light', prompt: 'Create Assets/Scripts/OrbitLight.ts, which moves its light smoothly around a center point, with radius and speed as inspector fields.' },
  { label: 'Dissolve shader', prompt: 'Create Assets/Shaders/Dissolve.pbr.glsl, a dissolve effect with a glowing edge and an amount from 0 to 1.' },
]
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-panel text-xs text-neutral-200">
    <header class="flex h-8 shrink-0 items-center gap-2 border-b border-line px-2.5">
      <span class="font-semibold text-purple-300"><i class="fa-solid fa-robot mr-1.5" />Claude Assistant</span>
      <span class="truncate font-mono text-[10px] text-neutral-400">{{ config?.model }}</span>
      <button class="ml-auto text-neutral-400 hover:text-white" title="Clear the conversation" @click="clear"><i class="fa-solid fa-broom" /></button>
      <button class="text-neutral-400 hover:text-white" title="Model and API key" @click="setup.open = !setup.open"><i class="fa-solid fa-gear" /></button>
    </header>

    <form v-if="setup.open" class="flex shrink-0 flex-col gap-2 border-b border-line bg-bg/60 p-2.5" @submit.prevent="saveSetup()">
      <label>Model<input v-model="setup.model" type="text" required spellcheck="false" list="claude-models" class="mt-1 w-full rounded border border-line bg-input px-2 py-1 font-mono text-[11px] outline-none focus:border-purple-400" /></label>
      <label>Anthropic API key<input v-model="setup.key" type="password" autocomplete="off" :placeholder="config?.hasKey ? 'Saved. Enter a new key to replace it.' : 'Paste your key'" class="mt-1 w-full rounded border border-line bg-input px-2 py-1 font-mono text-[11px] outline-none focus:border-purple-400" /></label>
      <datalist id="claude-models"><option v-for="m in MODELS" :key="m" :value="m" /></datalist>
      <p class="text-[10px] text-neutral-400">The key is kept in your operating system's credential store. Requests are billed to your Anthropic account.</p>
      <div class="flex gap-1.5"><button type="submit" :disabled="setup.saving" class="rounded bg-purple-600 px-3 py-1 text-white hover:bg-purple-500 disabled:opacity-50">Save</button><button v-if="config?.hasKey" type="button" class="rounded border border-line bg-bg px-3 py-1 hover:bg-hover" @click="saveSetup(true)">Remove Key</button></div>
    </form>

    <div class="shrink-0 border-b border-line bg-purple-950/30 px-2.5 py-1.5 text-[11px]">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span class="text-purple-200">Share:</span>
        <label class="flex items-center gap-1"><input v-model="share.active" type="checkbox" />Active file</label>
        <label class="flex items-center gap-1"><input v-model="share.scene" type="checkbox" />Scene</label>
        <label class="flex items-center gap-1"><input v-model="share.scripts" type="checkbox" />All scripts</label>
      </div>
      <p class="mt-1 text-[10px] text-purple-200/80"><i class="fa-solid fa-cloud-arrow-up mr-1" />Sent to Anthropic with your next message: {{ notice }}. Earlier messages in this chat are sent too.</p>
    </div>

    <div ref="scroller" class="min-h-0 flex-1 select-text space-y-2.5 overflow-y-auto p-2.5" aria-live="polite">
      <div v-if="!entries.length" class="space-y-3 py-6 text-center text-neutral-400">
        <p>Ask for scripts, surface shaders or materials. You review every file before it is written.</p>
        <div class="flex flex-wrap justify-center gap-1"><button v-for="q in QUICK" :key="q.label" :disabled="loading || (q.needsFile && !(activePath && share.active))" class="rounded border border-line bg-bg px-2 py-0.5 text-[11px] hover:border-purple-400 disabled:opacity-40" @click="send(q.prompt)">{{ q.label }}</button></div>
      </div>
      <article v-for="(entry, i) in entries" :key="i" class="rounded-md border p-2" :class="entry.role === 'user' ? 'ml-4 border-sky-500/40 bg-accent/40' : entry.failed ? 'border-red-800 bg-red-950/30' : 'border-line bg-bg/80'">
        <h3 class="mb-1 text-[10px] font-semibold" :class="entry.role === 'user' ? 'text-sky-300' : 'text-purple-300'">{{ entry.role === 'user' ? 'You' : 'Claude' }}<span v-if="entry.sent" class="ml-2 font-normal text-neutral-400">shared: {{ entry.sent }}</span></h3>
        <template v-for="(segment, j) in entry.segments" :key="j">
          <p v-if="segment.type === 'text'" class="whitespace-pre-wrap break-words leading-relaxed">{{ segment.text }}</p>
          <div v-else class="my-1.5 overflow-hidden rounded border border-line bg-[#1b1e24]">
            <div class="flex items-center gap-1.5 bg-header px-2 py-1 text-[10px]"><span class="flex-1 truncate font-mono text-amber-300">{{ segment.path || segment.lang || 'code' }}</span>
              <button v-if="segment.path" :disabled="!!applyError(segment.path)" :title="applyError(segment.path) ?? ''" class="rounded bg-emerald-700 px-1.5 py-0.5 text-white hover:bg-emerald-600 disabled:opacity-40" @click="startReview(segment.path, segment.code)">{{ exists(segment.path) ? 'Review Changes' : 'Review New File' }}</button>
              <button class="rounded bg-bg px-1.5 py-0.5 hover:bg-hover" @click="copy(segment.code)">Copy</button></div>
            <pre class="max-h-56 overflow-auto p-2 font-mono text-[11px]">{{ segment.code }}</pre>
          </div>
        </template>
      </article>
      <p v-if="loading" class="text-purple-300"><i class="fa-solid fa-circle-notch fa-spin mr-1.5" />Waiting for Claude...</p>
    </div>

    <form class="flex shrink-0 gap-1.5 border-t border-line bg-header/60 p-2" @submit.prevent="send()">
      <textarea v-model="input" rows="2" aria-label="Message" placeholder="Describe what to write or change" class="min-w-0 flex-1 resize-none rounded border border-line bg-input px-2 py-1.5 outline-none focus:border-purple-400" @keydown.enter.exact.prevent="send()" />
      <button type="submit" aria-label="Send" :disabled="loading || !input.trim()" class="rounded bg-purple-600 px-3 text-white hover:bg-purple-500 disabled:opacity-40"><i class="fa-solid fa-paper-plane" /></button>
    </form>

    <Teleport to="body">
      <div v-if="review" class="fixed inset-0 z-[900] flex items-center justify-center bg-black/70 p-8 text-xs text-neutral-200" @click.self="review = null">
        <div role="dialog" aria-modal="true" class="flex max-h-full w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-line bg-panel shadow-2xl">
          <div class="flex items-center gap-3 bg-header px-4 py-2.5"><b>{{ review.exists ? 'Change' : 'Create' }} {{ review.path }}</b><span class="text-emerald-400">+{{ added }}</span><span class="text-red-400">-{{ removed }}</span></div>
          <div class="min-h-0 flex-1 select-text overflow-auto bg-[#1b1e24] py-1 font-mono text-[11px] leading-5">
            <div v-for="(line, i) in review.lines" :key="i" class="min-w-max whitespace-pre px-3" :class="{ add: 'bg-emerald-900/50 text-emerald-200', del: 'bg-red-900/50 text-red-200', same: 'text-neutral-400', skip: 'bg-header/50 italic text-neutral-500' }[line.kind]">{{ { add: '+ ', del: '- ', same: '  ', skip: '  ' }[line.kind] }}{{ line.text }}</div>
            <p v-if="!added && !removed" class="p-3 text-neutral-400">The file already has this content.</p>
          </div>
          <div class="flex justify-end gap-2 border-t border-line px-4 py-2.5"><button class="rounded border border-line bg-bg px-3 py-1 hover:bg-hover" @click="review = null">Cancel</button><button class="rounded bg-emerald-600 px-3 py-1 text-white hover:bg-emerald-500 disabled:opacity-40" :disabled="review.busy || (!added && !removed)" @click="apply">{{ review.exists ? 'Apply Changes' : 'Create File' }}</button></div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
