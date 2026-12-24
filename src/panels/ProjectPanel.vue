<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { assetUrl, project, thumbUrl } from '@/stores/project'
import { edit, entity, sceneState } from '@/stores/scene'
import { showContextMenu, toast, type MenuEntry } from '@/stores/ui'
import { isTextTarget } from '@/stores/commands'
import type { FileEntry } from '@/lib/backend'
import AssetThumb from '@/project/AssetThumb.vue'
import { formatBytes, iconOf, nameError, nameOf, parentOf, splitName } from '@/project/files'
import { canMoveInto, createItem, deleteItems, duplicateItems, importAssets, moveInto, openItem, renameItem, revealItem } from '@/project/actions'
import { CREATE_KINDS, type CreateKind } from '@/project/templates'

const PATHS_TYPE = 'application/x-studio-paths'
const PREFS_KEY = 'studio.projectPanel'
const prefs = reactive({ view: 'grid' as 'grid' | 'list', thumb: 84 })
try { Object.assign(prefs, JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')) } catch { /* defaults */ }
watch(prefs, value => localStorage.setItem(PREFS_KEY, JSON.stringify(value)))

const query = ref('')
const selection = ref(new Set<string>())
const renaming = ref<{ path: string; value: string; error: string | null } | null>(null)
const preview = ref<FileEntry | null>(null)
const closePreview = (e: KeyboardEvent) => { if (e.key === 'Escape' && preview.value) { e.stopPropagation(); preview.value = null } }
const dropTarget = ref<string | null>(null)
const expanded = ref(new Set(['Assets']))
let anchor: string | null = null
let dragged: string[] = []

// ---------------------------------------------------------------- listing
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const byFolder = computed(() => {
  const map = new Map<string, FileEntry[]>()
  for (const file of project.files) {
    const parent = parentOf(file.path)
    const list = map.get(parent)
    if (list) list.push(file)
    else map.set(parent, [file])
  }
  for (const list of map.values()) list.sort((a, b) => Number(b.isDir) - Number(a.isDir) || collator.compare(a.name, b.name))
  return map
})
const byPath = computed(() => new Map(project.files.map(f => [f.path, f])))
const items = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return byFolder.value.get(project.currentFolder) ?? []
  const words = q.split(/\s+/)
  return project.files.filter(f => f.path !== 'Assets' && words.every(w => f.path.toLowerCase().includes(w))).sort((a, b) => collator.compare(a.name, b.name))
})
const folders = computed(() => {
  const rows: { entry: FileEntry; depth: number; hasChildren: boolean }[] = []
  const walk = (parent: string, depth: number) => {
    for (const entry of byFolder.value.get(parent) ?? []) {
      if (!entry.isDir) continue
      rows.push({ entry, depth, hasChildren: !!byFolder.value.get(entry.path)?.some(c => c.isDir) })
      if (expanded.value.has(entry.path)) walk(entry.path, depth + 1)
    }
  }
  walk('', 0)
  return rows
})
const crumbs = computed(() => project.currentFolder.split('/').map((name, i, all) => ({ name, path: all.slice(0, i + 1).join('/') })))

function openFolder(path: string): void { project.currentFolder = path; query.value = '' }
function toggleFolder(path: string): void {
  const next = new Set(expanded.value)
  if (!next.delete(path)) next.add(path)
  expanded.value = next
}
watch(() => project.currentFolder, folder => {
  const next = new Set(expanded.value)
  for (let p = parentOf(folder); p; p = parentOf(p)) next.add(p)
  expanded.value = next
  if (scroller.value) scroller.value.scrollTop = 0
})
watch(() => project.selectedPath, path => {
  if (!path) selection.value = new Set()
  else if (!selection.value.has(path)) { selection.value = new Set([path]); anchor = path }
})
watch(byPath, map => { selection.value = new Set([...selection.value].filter(p => map.has(p))) })

// ---------------------------------------------------------------- virtual scrolling
const scroller = ref<HTMLElement>()
const box = reactive({ width: 600, height: 300, top: 0 })
const PAD = 8
const cell = computed(() => (prefs.view === 'grid' ? { w: prefs.thumb + 10, h: prefs.thumb + 24 } : { w: 0, h: 26 }))
const columns = computed(() => (prefs.view === 'grid' ? Math.max(1, Math.floor((box.width - PAD * 2) / cell.value.w)) : 1))
const totalHeight = computed(() => Math.ceil(items.value.length / columns.value) * cell.value.h + PAD * 2)
const visible = computed(() => {
  const from = Math.max(0, Math.floor((box.top - PAD) / cell.value.h) - 2) * columns.value
  const to = (Math.ceil((box.top + box.height) / cell.value.h) + 2) * columns.value
  return items.value.slice(from, to).map((entry, i) => {
    const index = from + i
    return { entry, style: { top: `${PAD + Math.floor(index / columns.value) * cell.value.h}px`, left: prefs.view === 'grid' ? `${PAD + (index % columns.value) * cell.value.w}px` : `${PAD}px`, width: prefs.view === 'grid' ? `${prefs.thumb}px` : `calc(100% - ${PAD * 2}px)`, height: `${cell.value.h - (prefs.view === 'grid' ? 6 : 1)}px` } }
  })
})
let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(([entry]) => { if (entry && entry.contentRect.width) { box.width = entry.contentRect.width; box.height = entry.contentRect.height } })
  observer.observe(scroller.value!)
  window.addEventListener('keydown', closePreview, true)
})
onBeforeUnmount(() => { observer?.disconnect(); window.removeEventListener('keydown', closePreview, true) })
async function reveal(path: string): Promise<void> {
  await nextTick()
  const index = items.value.findIndex(f => f.path === path)
  const el = scroller.value
  if (index < 0 || !el) return
  const top = Math.floor(index / columns.value) * cell.value.h
  if (top < el.scrollTop) el.scrollTop = top
  else if (top + cell.value.h + PAD > el.scrollTop + el.clientHeight) el.scrollTop = top + cell.value.h + PAD * 2 - el.clientHeight
}

// ---------------------------------------------------------------- selection
function setSelection(paths: string[], primary: string | null): void {
  selection.value = new Set(paths)
  project.selectedPath = primary
}
function click(e: MouseEvent, entry: FileEntry): void {
  if (e.shiftKey && anchor) extendTo(entry.path)
  else if (e.ctrlKey || e.metaKey) {
    const next = new Set(selection.value)
    if (!next.delete(entry.path)) next.add(entry.path)
    anchor = entry.path
    setSelection([...next], next.has(entry.path) ? entry.path : [...next].at(-1) ?? null)
  } else { anchor = entry.path; setSelection([entry.path], entry.path) }
}
function extendTo(path: string): void {
  const list = items.value.map(f => f.path)
  const a = Math.max(0, list.indexOf(anchor ?? '')), b = list.indexOf(path)
  setSelection(list.slice(Math.min(a, b), Math.max(a, b) + 1), path)
}
async function activate(entry: FileEntry): Promise<void> {
  if (entry.isDir) openFolder(entry.path)
  else if (await openItem(entry)) preview.value = entry
}

// ---------------------------------------------------------------- rename and create
async function startRename(path: string): Promise<void> {
  if (path === 'Assets') return
  await reveal(path)
  renaming.value = { path, value: nameOf(path), error: null }
  await nextTick()
  const field = scroller.value?.querySelector<HTMLInputElement>('input[data-rename]')
  field?.focus()
  field?.setSelectionRange(0, splitName(nameOf(path), byPath.value.get(path)?.isDir).stem.length)
}
async function commitRename(): Promise<void> {
  const state = renaming.value
  if (!state) return
  const entry = byPath.value.get(state.path)
  const error = state.value.trim() === nameOf(state.path) ? null : nameError(state.value.trim())
  if (error) { state.error = error; toast(error, 'warn'); return }
  renaming.value = null
  scroller.value?.focus()
  if (entry) await renameItem(entry, state.value)
}
function cancelRename(): void { renaming.value = null; scroller.value?.focus() }
function blurRename(): void {
  // Leaving the field with an invalid name abandons the rename.
  if (renaming.value && nameError(renaming.value.value.trim())) renaming.value = null
  else void commitRename()
}
async function create(kind: CreateKind, dir = project.currentFolder): Promise<void> {
  openFolder(dir)
  const path = await createItem(kind, dir)
  if (path) await startRename(path)
}

// ---------------------------------------------------------------- keyboard
async function onKey(e: KeyboardEvent): Promise<void> {
  if (isTextTarget(e.target) || renaming.value) return
  const list = items.value
  const index = list.findIndex(f => f.path === project.selectedPath)
  const current = list[index]
  const move = (to: number) => {
    const entry = list[Math.max(0, Math.min(list.length - 1, to))]
    if (!entry) return
    if (e.shiftKey && anchor) extendTo(entry.path)
    else { anchor = entry.path; setSelection([entry.path], entry.path) }
    void reveal(entry.path)
  }
  const page = Math.max(1, Math.floor(box.height / cell.value.h)) * columns.value
  const ctrl = e.ctrlKey || e.metaKey
  let run: (() => unknown) | null = null
  if (e.key === 'ArrowRight' && prefs.view === 'grid') run = () => move(index + 1)
  else if (e.key === 'ArrowLeft' && prefs.view === 'grid') run = () => move(index - 1)
  else if (e.key === 'ArrowDown') run = () => move(index < 0 ? 0 : index + columns.value)
  else if (e.key === 'ArrowUp') run = () => move(index - columns.value)
  else if (e.key === 'Home') run = () => move(0)
  else if (e.key === 'End') run = () => move(list.length - 1)
  else if (e.key === 'PageDown') run = () => move(index + page)
  else if (e.key === 'PageUp') run = () => move(index - page)
  else if (e.key === 'Enter' && current) run = () => activate(current)
  else if (e.key === 'F2' && current) run = () => startRename(current.path)
  else if (e.key === 'Delete') run = () => deleteItems([...selection.value])
  else if (e.key === 'Backspace') run = () => { if (parentOf(project.currentFolder)) openFolder(parentOf(project.currentFolder)) }
  else if (ctrl && e.key.toLowerCase() === 'd') run = () => duplicateItems([...selection.value])
  else if (ctrl && e.key.toLowerCase() === 'a') run = () => setSelection(list.map(f => f.path), project.selectedPath ?? list[0]?.path ?? null)
  else if (e.key === 'Escape') run = () => setSelection([], null)
  if (!run) return
  e.preventDefault(); e.stopPropagation()
  await run()
}

// ---------------------------------------------------------------- context menu
function createEntries(dir: string): MenuEntry[] {
  return [
    ...CREATE_KINDS.map(k => ({ label: `New ${k.label}`, icon: k.icon, run: () => void create(k.kind, dir) })),
    { separator: true }, { label: 'Import Files...', icon: 'fa-solid fa-file-import', run: () => void importAssets(dir) },
    { label: 'Show in File Explorer', icon: 'fa-solid fa-folder-open', run: () => void revealItem(dir) },
  ]
}
function attachScript(path: string): void {
  const target = entity(sceneState.selection[0] ?? '')
  if (!target) return
  if (target.components.scripts?.some(s => s.src === path)) { toast(`${nameOf(path)} is already attached.`); return }
  edit('Attach script', [target.id], () => { (target.components.scripts ??= []).push({ src: path }) })
}
function itemMenu(e: MouseEvent, entry: FileEntry): void {
  if (!selection.value.has(entry.path)) { anchor = entry.path; setSelection([entry.path], entry.path) }
  const paths = [...selection.value]
  const many = paths.length > 1
  const fixed = entry.path === 'Assets'
  const target = entity(sceneState.selection[0] ?? '')
  const menu: MenuEntry[] = [{ label: entry.assetType === 'prefab' || entry.assetType === 'model' ? 'Add to Scene' : 'Open', icon: 'fa-solid fa-arrow-up-right-from-square', key: 'Enter', disabled: many, run: () => void activate(entry) }]
  if (entry.assetType === 'script') menu.push({ label: target ? `Attach to ${target.name}` : 'Attach to Selected Object', icon: 'fa-solid fa-link', disabled: many || !target, run: () => attachScript(entry.path) })
  menu.push(
    { separator: true },
    { label: 'Rename', icon: 'fa-solid fa-pen', key: 'F2', disabled: many || fixed, run: () => void startRename(entry.path) },
    { label: 'Duplicate', icon: 'fa-regular fa-copy', key: 'Ctrl+D', disabled: fixed, run: () => void duplicateItems(paths) },
    { label: 'Copy Path', icon: 'fa-solid fa-clipboard', run: () => void navigator.clipboard.writeText(paths.join('\n')) },
    { label: 'Show in File Explorer', icon: 'fa-solid fa-folder-open', disabled: many, run: () => void revealItem(entry.path) },
    { separator: true },
    { label: 'Delete', icon: 'fa-solid fa-trash', key: 'Delete', danger: true, disabled: fixed, run: () => void deleteItems(paths) },
  )
  showContextMenu(e, menu)
}
function folderMenu(e: MouseEvent, entry: FileEntry): void {
  const fixed = entry.path === 'Assets'
  showContextMenu(e, [...createEntries(entry.path), { separator: true },
    { label: 'Rename', icon: 'fa-solid fa-pen', disabled: fixed, run: () => { openFolder(parentOf(entry.path)); void startRename(entry.path) } },
    { label: 'Delete', icon: 'fa-solid fa-trash', danger: true, disabled: fixed, run: () => void deleteItems([entry.path]) }])
}

// ---------------------------------------------------------------- drag and drop
function dragStart(e: DragEvent, entry: FileEntry): void {
  if (!selection.value.has(entry.path)) { anchor = entry.path; setSelection([entry.path], entry.path) }
  dragged = [...selection.value]
  e.dataTransfer!.effectAllowed = 'copyMove'
  e.dataTransfer!.setData('text/plain', entry.path)
  e.dataTransfer!.setData(PATHS_TYPE, JSON.stringify(dragged))
}
function dragOver(e: DragEvent, dir: string): void {
  if (!e.dataTransfer?.types.includes(PATHS_TYPE) || !canMoveInto(dragged, dir)) return
  e.preventDefault(); e.stopPropagation()
  e.dataTransfer.dropEffect = 'move'
  dropTarget.value = dir
}
async function drop(e: DragEvent, dir: string): Promise<void> {
  if (!e.dataTransfer?.types.includes(PATHS_TYPE)) return
  e.preventDefault(); e.stopPropagation()
  dropTarget.value = null
  const paths = dragged
  dragged = []
  await moveInto(paths, dir)
}
function dragEnd(): void { dropTarget.value = null; dragged = [] }

const selectedEntry = computed(() => byPath.value.get(project.selectedPath ?? ''))
function clearIfEmpty(e: MouseEvent): void { if (e.target === e.currentTarget) setSelection([], null) }
</script>

<template>
  <div class="flex h-full min-h-0 bg-panel text-xs text-neutral-200" @dragend="dragEnd">
    <nav class="w-44 shrink-0 overflow-auto border-r border-line bg-bg/60 p-1.5" aria-label="Folders">
      <div v-for="{ entry, depth, hasChildren } in folders" :key="entry.path"
        class="flex cursor-pointer items-center gap-1 rounded py-1 pr-2"
        :class="[project.currentFolder === entry.path ? 'bg-accent text-white' : 'text-neutral-300 hover:bg-hover', dropTarget === entry.path ? 'ring-1 ring-sky-400' : '']"
        :style="{ paddingLeft: `${depth * 12 + 2}px` }" :title="entry.path"
        @click="openFolder(entry.path)" @dblclick="toggleFolder(entry.path)" @contextmenu="folderMenu($event, entry)"
        @dragover="dragOver($event, entry.path)" @dragleave="dropTarget = null" @drop="drop($event, entry.path)">
        <button class="w-3.5 shrink-0 text-[9px]" :class="hasChildren ? '' : 'invisible'" :aria-label="expanded.has(entry.path) ? 'Collapse' : 'Expand'" @click.stop="toggleFolder(entry.path)"><i class="fa-solid" :class="expanded.has(entry.path) ? 'fa-chevron-down' : 'fa-chevron-right'" /></button>
        <i class="fa-solid text-amber-400" :class="project.currentFolder === entry.path ? 'fa-folder-open' : 'fa-folder'" /><span class="truncate">{{ entry.name }}</span>
      </div>
    </nav>

    <div class="flex min-w-0 flex-1 flex-col">
      <header class="flex h-8 shrink-0 items-center gap-2 border-b border-line px-2">
        <div class="flex min-w-0 flex-1 items-center gap-1 overflow-hidden whitespace-nowrap text-neutral-400">
          <template v-for="(crumb, i) in crumbs" :key="crumb.path">
            <span v-if="i" class="text-neutral-600">/</span>
            <button class="rounded px-0.5 hover:text-white" :class="[i === crumbs.length - 1 ? 'font-medium text-neutral-100' : '', dropTarget === crumb.path ? 'ring-1 ring-sky-400' : '']" @click="openFolder(crumb.path)" @dragover="dragOver($event, crumb.path)" @dragleave="dropTarget = null" @drop="drop($event, crumb.path)">{{ crumb.name }}</button>
          </template>
        </div>
        <div class="relative">
          <input v-model="query" type="text" placeholder="Filter all assets" aria-label="Filter assets" class="w-36 rounded border border-line bg-input py-0.5 pl-2 pr-5 outline-none focus:border-sky-500" @keydown.esc.stop="query = ''" />
          <button v-if="query" aria-label="Clear filter" class="absolute right-1.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white" @click="query = ''"><i class="fa-solid fa-xmark" /></button>
        </div>
        <button class="rounded border border-line bg-bg px-2 py-0.5 hover:bg-hover" title="Create an asset" @click="showContextMenu($event, createEntries(project.currentFolder))"><i class="fa-solid fa-plus mr-1 text-sky-300" />New</button>
        <button class="rounded border border-line bg-bg px-2 py-0.5 hover:bg-hover" title="Import files into this folder" @click="importAssets(project.currentFolder)"><i class="fa-solid fa-file-import mr-1 text-emerald-300" />Import</button>
        <input v-if="prefs.view === 'grid'" v-model.number="prefs.thumb" type="range" min="64" max="160" step="4" class="w-16" title="Thumbnail size" aria-label="Thumbnail size" />
        <button class="w-6 rounded border border-line bg-bg py-0.5 hover:bg-hover" :title="prefs.view === 'grid' ? 'List view' : 'Grid view'" @click="prefs.view = prefs.view === 'grid' ? 'list' : 'grid'"><i class="fa-solid" :class="prefs.view === 'grid' ? 'fa-list' : 'fa-grip'" /></button>
      </header>

      <div ref="scroller" tabindex="0" role="listbox" aria-label="Assets" aria-multiselectable="true" class="relative min-h-0 flex-1 overflow-y-auto outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-sky-700"
        :class="dropTarget === project.currentFolder ? 'bg-sky-900/20' : ''"
        @scroll="box.top = ($event.target as HTMLElement).scrollTop" @keydown="onKey" @click="clearIfEmpty"
        @contextmenu="showContextMenu($event, createEntries(project.currentFolder))"
        @dragover="dragOver($event, project.currentFolder)" @dragleave="dropTarget = null" @drop="drop($event, project.currentFolder)">
        <div class="relative" :style="{ height: `${totalHeight}px` }" @click="clearIfEmpty">
          <div v-for="{ entry, style } in visible" :key="entry.path" role="option" :aria-selected="selection.has(entry.path)" :style="style" draggable="true" :title="`${entry.path}${entry.isDir ? '' : `\n${formatBytes(entry.size)}`}`"
            class="absolute cursor-pointer rounded"
            :class="[prefs.view === 'grid' ? 'flex flex-col items-center p-1' : 'flex items-center gap-2 px-2', selection.has(entry.path) ? (prefs.view === 'grid' ? 'bg-accent/50 ring-1 ring-sky-400' : 'bg-accent text-white') : 'hover:bg-hover', dropTarget === entry.path ? 'ring-1 ring-sky-300' : '']"
            @click="click($event, entry)" @dblclick="activate(entry)" @contextmenu="itemMenu($event, entry)" @dragstart="dragStart($event, entry)"
            @dragover="entry.isDir && dragOver($event, entry.path)" @drop="entry.isDir && drop($event, entry.path)">
            <div v-if="prefs.view === 'grid'" class="flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden rounded border border-line bg-bg"><AssetThumb :entry="entry" :size="prefs.thumb" /></div>
            <i v-else class="w-4 text-center" :class="iconOf(entry.assetType)" />
            <input v-if="renaming?.path === entry.path" v-model="renaming.value" data-rename type="text" class="min-w-0 rounded border bg-input px-1 text-[11px] text-white outline-none" :class="[renaming.error ? 'border-red-500' : 'border-sky-500', prefs.view === 'grid' ? 'mt-0.5 w-full text-center' : 'flex-1']" :title="renaming.error ?? ''" aria-label="New name"
              @click.stop @dblclick.stop @dragstart.prevent.stop @input="renaming.error = null" @keydown.enter.stop.prevent="commitRename" @keydown.esc.stop.prevent="cancelRename" @blur="blurRename" />
            <span v-else class="truncate text-[11px]" :class="prefs.view === 'grid' ? 'mt-0.5 w-full text-center' : 'flex-1'">{{ entry.name }}</span>
            <template v-if="prefs.view === 'list' && renaming?.path !== entry.path">
              <span v-if="query" class="truncate text-[10px] text-neutral-500">{{ parentOf(entry.path) }}</span>
              <span v-if="!entry.isDir" class="w-16 shrink-0 text-right text-[10px] text-neutral-400">{{ formatBytes(entry.size) }}</span>
            </template>
          </div>
          <p v-if="!items.length" class="pointer-events-none px-4 pt-10 text-center text-neutral-500">{{ query ? 'No assets match this filter.' : 'This folder is empty. Right-click to create or import assets.' }}</p>
        </div>
      </div>
      <footer class="flex h-5 shrink-0 items-center justify-between border-t border-line px-2 text-[10px] text-neutral-400">
        <span class="truncate">{{ selection.size > 1 ? `${selection.size} selected` : selectedEntry?.path ?? project.currentFolder }}</span><span>{{ items.length }} item{{ items.length === 1 ? '' : 's' }}</span>
      </footer>
    </div>

    <Teleport to="body">
      <div v-if="preview" class="fixed inset-0 z-[900] flex items-center justify-center bg-black/70 p-8" @click.self="preview = null">
        <div class="max-h-full max-w-3xl overflow-hidden rounded-lg border border-line bg-panel text-xs text-neutral-200 shadow-2xl">
          <div class="flex items-center gap-3 bg-header px-3 py-2"><span class="flex-1 truncate font-medium">{{ preview.name }}</span><span class="text-neutral-400">{{ formatBytes(preview.size) }}</span><button aria-label="Close preview" class="hover:text-white" @click="preview = null"><i class="fa-solid fa-xmark" /></button></div>
          <div class="flex min-h-32 min-w-80 items-center justify-center p-3"><audio v-if="preview.assetType === 'audio'" :src="assetUrl(preview.path)" controls autoplay /><img v-else :src="/\.tga$/i.test(preview.path) ? thumbUrl(preview, 512) : assetUrl(preview.path)" :alt="preview.name" class="max-h-[70vh] max-w-full object-contain" /></div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
