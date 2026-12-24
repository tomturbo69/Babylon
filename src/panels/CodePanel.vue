<script setup lang="ts">
import { EditorView } from '@codemirror/view'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { format } from '@/code/format'
import { showProblems } from '@/code/lint'
import { lspState, restartLsp } from '@/code/lsp'
import { isScript, languageLabel } from '@/code/setup'
import { bufferOf, closeDocument, documents, ensureDocument, problems, resolveConflict, revealPosition, saveDocument } from '@/stores/documents'
import { errorMessage } from '@/lib/backend'
import { edit, selected } from '@/stores/scene'
import { log, openPanel, toast } from '@/stores/ui'
import '@/code/services'

const props = defineProps<{ params: { params: { path: string }; api: { close(): void; setTitle(title: string): void } } }>()
const path = props.params.params.path
const host = ref<HTMLElement>()
const doc = computed(() => documents.get(path))
const failure = ref('')
let view: EditorView | null = null
let gone = false

const counts = computed(() => {
  const list = problems.get(path) ?? []
  return { errors: list.filter(p => p.severity === 'error').length, warnings: list.filter(p => p.severity === 'warning').length }
})
const lspText = computed(() => ({ off: 'TypeScript off', starting: 'TypeScript starting…', ready: 'TypeScript', restarting: 'TypeScript restarting…', failed: 'TypeScript stopped' })[lspState.status])
const script = isScript(path)
const attached = computed(() => selected.value?.components.scripts?.some(s => s.src === path) ?? false)

function attach(): void {
  const target = selected.value
  if (!target || attached.value) return
  edit(`Attach ${doc.value?.name ?? 'script'}`, [target.id], () => { (target.components.scripts ??= []).push({ src: path }) })
  log('action', `Attached ${path} to ${target.name}`)
  toast(`Attached to ${target.name}`)
}

onMounted(async () => {
  try { await ensureDocument(path, /^([a-z]:)?\//i.test(path)) } catch (e) { failure.value = errorMessage(e); return }
  const buffer = bufferOf(path)
  if (gone || !buffer || !host.value) return
  view = new EditorView({ state: buffer.state, scrollTo: buffer.scroll ?? undefined, parent: host.value })
  buffer.view = view
  if (buffer.reveal) requestAnimationFrame(() => { if (buffer.reveal) revealPosition(path, buffer.reveal) })
  else view.focus()
  showProblems(path)
})
onBeforeUnmount(() => {
  gone = true
  const buffer = bufferOf(path)
  if (buffer && buffer.view === view && view) Object.assign(buffer, { state: view.state, scroll: view.scrollSnapshot(), view: null })
  view?.destroy()
})
watch(() => problems.get(path), () => showProblems(path))
// The document was closed, deleted or renamed elsewhere.
watch(doc, (now, before) => { if (before && !now && !gone) props.params.api.close() })
watch(() => [doc.value?.name, doc.value?.dirty], () => { if (doc.value) props.params.api.setTitle(`${doc.value.dirty ? '● ' : ''}${doc.value.name}`) }, { immediate: true })

function onKeydown(e: KeyboardEvent): void {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); void saveDocument(path) }
}
</script>

<template>
  <div class="flex h-full w-full flex-col bg-[#282c34] text-xs" @keydown="onKeydown">
    <div class="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-line bg-panel px-2.5">
      <div class="min-w-0 truncate font-mono text-[11px] text-neutral-300" :title="path">
        {{ path }}
        <span v-if="doc?.external" class="ml-1 text-neutral-500">read only</span>
        <span v-else-if="doc?.dirty" class="ml-1 text-amber-400">modified</span>
      </div>
      <div v-if="doc && !doc.external" class="flex shrink-0 items-center gap-1.5">
        <button v-if="script" type="button" :disabled="!selected || attached" class="rounded bg-emerald-700/80 px-2 py-0.5 text-[11px] text-white hover:bg-emerald-600 disabled:opacity-40" title="Attach this script to the selected object" @click="attach">
          <i class="fa-solid fa-link mr-1" />{{ attached ? 'Attached to' : 'Attach to' }} {{ selected?.name ?? 'selection' }}
        </button>
        <button type="button" class="rounded border border-line bg-bg px-2 py-0.5 text-[11px] text-neutral-200 hover:bg-hover" title="Format (Shift+Alt+F)" @click="format(path)"><i class="fa-solid fa-wand-magic-sparkles mr-1" />Format</button>
        <button type="button" :disabled="!doc.dirty && !doc.missing" class="rounded bg-sky-600 px-2 py-0.5 text-[11px] text-white hover:bg-sky-500 disabled:opacity-40" title="Save (Ctrl+S)" @click="saveDocument(path)"><i class="fa-solid fa-floppy-disk mr-1" />Save</button>
      </div>
    </div>

    <div v-if="doc?.conflict" role="alert" class="flex shrink-0 items-center gap-2 border-b border-amber-600 bg-amber-900/60 px-2.5 py-1.5 text-amber-100">
      <span class="grow">This file changed on disk while you were editing it.</span>
      <button type="button" class="rounded bg-bg px-2 py-0.5 hover:bg-hover" @click="resolveConflict(path, 'disk')">Use version on disk</button>
      <button type="button" class="rounded bg-amber-700 px-2 py-0.5 hover:bg-amber-600" @click="resolveConflict(path, 'mine')">Keep mine</button>
    </div>
    <div v-else-if="doc?.missing" role="alert" class="flex shrink-0 items-center gap-2 border-b border-red-600 bg-red-900/60 px-2.5 py-1.5 text-red-100">
      <span class="grow">This file was deleted. Your unsaved edits are still here.</span>
      <button type="button" class="rounded bg-bg px-2 py-0.5 hover:bg-hover" @click="saveDocument(path)">Save it again</button>
      <button type="button" class="rounded bg-red-700 px-2 py-0.5 hover:bg-red-600" @click="closeDocument(path, { force: true })">Discard</button>
    </div>
    <div v-if="failure" class="p-6 text-center text-neutral-400">Could not open this file: {{ failure }}</div>

    <div ref="host" class="min-h-0 grow select-text overflow-hidden" />

    <div v-if="doc" class="flex h-6 shrink-0 items-center gap-3 border-t border-line bg-header px-2.5 text-[10px] text-neutral-400">
      <button type="button" class="hover:text-white" title="Show problems" @click="openPanel('problems')">
        <i class="fa-solid fa-circle-xmark" :class="counts.errors ? 'text-red-400' : ''" /> {{ counts.errors }}
        <i class="fa-solid fa-triangle-exclamation ml-1.5" :class="counts.warnings ? 'text-amber-400' : ''" /> {{ counts.warnings }}
      </button>
      <span class="grow" />
      <span class="font-mono">Ln {{ doc.cursor.line }}, Col {{ doc.cursor.column }}</span>
      <span>{{ languageLabel[doc.language] }}</span>
      <button v-if="script" type="button" :class="{ 'text-emerald-400': lspState.status === 'ready', 'text-red-400': lspState.status === 'failed' }" class="hover:text-white" :title="lspState.detail || 'Restart language server'" @click="restartLsp()">{{ lspText }}</button>
    </div>
  </div>
</template>
