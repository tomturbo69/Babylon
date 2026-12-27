<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { EntityDef } from '@studio/runtime/types'
import {
  childIndex, duplicateEntities, edit, entity, removeEntities, reparent, saveAsPrefab, sceneState, select, subtree, topLevel,
} from '@/stores/scene'
import { registerCommand } from '@/stores/commands'
import { showContextMenu, type MenuEntry } from '@/stores/ui'
import { createCamera, createEmpty, createGrass, createLight, createPrimitive, LIGHTS, PRIMITIVES } from '@/viewport/create'
import { dropAsset } from '@/viewport/drop'
import { focusSelection } from '@/viewport/view'

const ROW = 22
const ENTITY_MIME = 'application/x-studio-entities'
interface Row { def: EntityDef; depth: number; children: boolean }
type Zone = 'before' | 'into' | 'after'

const query = ref('')
const collapsed = reactive(new Set<string>())
const list = ref<HTMLDivElement>()
const scrollTop = ref(0)
const height = ref(400)
const renaming = ref<string | null>(null)
const draft = ref('')
const drop = ref<{ id: string | null; zone: Zone } | null>(null)
let anchor: string | null = null
let dragged: string[] = []

const rows = computed<Row[]>(() => {
  const q = query.value.trim().toLowerCase()
  if (q) return (sceneState.doc?.entities ?? []).filter(e => e.name.toLowerCase().includes(q) || e.tags?.some(t => t.toLowerCase() === q)).map(def => ({ def, depth: 0, children: false }))
  const out: Row[] = []
  const visit = (parent: string, depth: number) => {
    for (const def of childIndex.value.get(parent) ?? []) {
      const children = childIndex.value.has(def.id)
      out.push({ def, depth, children })
      if (children && !collapsed.has(def.id)) visit(def.id, depth + 1)
    }
  }
  visit('', 0)
  return out
})
const first = computed(() => Math.max(0, Math.floor(scrollTop.value / ROW) - 5))
const visible = computed(() => rows.value.slice(first.value, first.value + Math.ceil(height.value / ROW) + 10))
const chosen = computed(() => new Set(sceneState.selection))
const locked = computed(() => sceneState.playState !== 'stopped')
const rowId = (id: string) => `scene-row-${id}`
/** The row that keyboard commands act on; only while it is in the DOM, as rows outside the view are not. */
const activeRow = computed(() => { const id = sceneState.selection[0]; return id && visible.value.some(r => r.def.id === id) ? rowId(id) : undefined })

function iconOf({ components: c }: EntityDef): string {
  if (c.camera) return 'fa-solid fa-video text-emerald-400'
  if (c.light) return c.light.kind === 'directional' ? 'fa-solid fa-sun text-yellow-300' : 'fa-solid fa-lightbulb text-amber-400'
  if (c.streets) return 'fa-solid fa-road text-slate-300'
  if (c.mesh?.kind === 'building') return 'fa-solid fa-building text-orange-200'
  if (c.mesh?.kind === 'prop') return c.mesh.prop === 'lamp' ? 'fa-solid fa-lightbulb text-amber-200' : 'fa-solid fa-trash-can text-lime-300'
  if (c.mesh?.kind === 'car') return 'fa-solid fa-car text-sky-300'
  if (c.mesh) return c.mesh.kind === 'model' ? 'fa-solid fa-shapes text-sky-300' : 'fa-solid fa-cube text-sky-300'
  if (c.network) return 'fa-solid fa-tower-broadcast text-indigo-400'
  if (c.audio) return 'fa-solid fa-volume-high text-purple-300'
  return 'fa-regular fa-square text-neutral-400'
}

let observer: ResizeObserver | null = null
onMounted(() => {
  observer = new ResizeObserver(() => { height.value = list.value?.clientHeight ?? 0 })
  observer.observe(list.value!)
})
const unregister = registerCommand({
  id: 'gameObject.moveUnder', title: 'Move Under…', category: 'GameObject', when: () => !!sceneState.doc && !locked.value && sceneState.selection.length > 0,
  run: () => chooseParent([...sceneState.selection], besideRow()),
})
onBeforeUnmount(() => { observer?.disconnect(); unregister() })

/** Expands ancestors and scrolls the row into view. */
function reveal(id: string): void {
  for (let p = entity(id)?.parent; p; p = entity(p)?.parent) collapsed.delete(p)
  void nextTick(() => {
    const at = rows.value.findIndex(r => r.def.id === id)
    const el = list.value
    if (at < 0 || !el) return
    if (at * ROW < el.scrollTop) el.scrollTop = at * ROW
    else if ((at + 1) * ROW > el.scrollTop + el.clientHeight) el.scrollTop = (at + 1) * ROW - el.clientHeight
  })
}
watch(() => sceneState.selection[0], id => { if (id) reveal(id) })

function onRowClick(e: MouseEvent, id: string): void {
  if (e.shiftKey && anchor) {
    const ids = rows.value.map(r => r.def.id)
    const a = ids.indexOf(anchor), b = ids.indexOf(id)
    if (a >= 0) { select(ids.slice(Math.min(a, b), Math.max(a, b) + 1)); return }
  }
  anchor = id
  if (e.ctrlKey || e.metaKey) select(chosen.value.has(id) ? sceneState.selection.filter(x => x !== id) : [...sceneState.selection, id])
  else select([id])
}
function toggle(id: string): void { if (!collapsed.delete(id)) collapsed.add(id) }
function onKey(e: KeyboardEvent): void {
  if (renaming.value || e.ctrlKey || e.metaKey || e.altKey) return
  const id = sceneState.selection[0]
  const at = rows.value.findIndex(r => r.def.id === id)
  const row = rows.value[at]
  const go = (r: Row | undefined) => { if (r) { anchor = r.def.id; select([r.def.id]) } }
  if (e.key === 'ArrowDown') go(rows.value[at + 1])
  else if (e.key === 'ArrowUp') go(rows.value[at < 0 ? rows.value.length - 1 : at - 1])
  else if (e.key === 'ArrowRight' && row?.children) { if (collapsed.has(row.def.id)) collapsed.delete(row.def.id); else go(rows.value[at + 1]) }
  else if (e.key === 'ArrowLeft' && row) {
    if (row.children && !collapsed.has(row.def.id)) collapsed.add(row.def.id)
    else if (row.def.parent) go(rows.value.find(r => r.def.id === row.def.parent))
  } else if (e.key === 'F2' && id) startRename(id)
  else return
  e.preventDefault()
}

function startRename(id: string): void {
  const def = entity(id)
  if (!def || locked.value) return
  draft.value = def.name
  renaming.value = id
  reveal(id)
  void nextTick(() => list.value?.querySelector<HTMLInputElement>('input[data-rename]')?.select())
}
/** `refocus`: finished from the keyboard. When a click elsewhere ended it, the focus belongs to what was clicked. */
function finishRename(save: boolean, refocus: boolean): void {
  const id = renaming.value
  if (!id) return
  renaming.value = null
  const name = draft.value.trim()
  if (save && name) edit(`Rename to ${name}`, [id], () => { const e = entity(id); if (e) e.name = name })
  if (refocus) list.value?.focus()
}
function toggleEnabled(def: EntityDef): void {
  const ids = chosen.value.has(def.id) ? [...sceneState.selection] : [def.id]
  const on = !def.enabled
  edit(on ? 'Show' : 'Hide', ids, () => { for (const id of ids) entity(id)!.enabled = on })
}

const createEntries = (parent: string | null): MenuEntry[] => [
  { label: 'Empty', icon: 'fa-regular fa-square text-neutral-400', run: () => createEmpty(parent) },
  { separator: true },
  ...PRIMITIVES.map(p => ({ label: p.label, icon: p.icon, run: () => createPrimitive(p.shape, parent) })),
  { separator: true },
  { label: 'Grass Patch', icon: 'fa-solid fa-seedling text-green-400', run: () => createGrass(parent) },
  ...LIGHTS.map(l => ({ label: l.label, icon: l.icon, run: () => createLight(l.kind, parent) })),
  { label: 'Camera', icon: 'fa-solid fa-video text-emerald-400', run: () => createCamera(parent) },
]
function onAdd(e: MouseEvent): void { if (sceneState.doc && !locked.value) showContextMenu(e, createEntries(null)) }
type Point = Pick<MouseEvent, 'clientX' | 'clientY'>
const menuAt = ({ clientX, clientY }: Point, entries: MenuEntry[]) => showContextMenu(new MouseEvent('contextmenu', { clientX, clientY }), entries)
/** Where a menu opened from the keyboard goes: below the active row. */
function besideRow(): Point {
  const row = activeRow.value && document.getElementById(activeRow.value)
  const r = (row || list.value!).getBoundingClientRect()
  return row ? { clientX: r.left + 40, clientY: r.bottom } : { clientX: r.left + 8, clientY: r.top + 8 }
}
/** The keyboard and one-click counterpart of dragging rows onto another row. */
function chooseParent(ids: string[], at: Point): void {
  const banned = new Set(subtree(ids)), entries: MenuEntry[] = []
  const moved = topLevel(ids)
  const isParent = (id: string | null) => moved.every(x => (entity(x)?.parent ?? null) === id)
  const move = (id: string | null) => { if (id) collapsed.delete(id); reparent(moved, id); void nextTick(() => { if (moved[0]) reveal(moved[0]) }) }
  const visit = (parent: string, depth: number) => {
    for (const def of childIndex.value.get(parent) ?? []) {
      if (banned.has(def.id)) continue
      entries.push({ label: '\u2003'.repeat(depth) + def.name, icon: iconOf(def), disabled: isParent(def.id), run: () => move(def.id) })
      visit(def.id, depth + 1)
    }
  }
  visit('', 0)
  menuAt(at, [{ heading: 'Move under' }, { label: '(Top level)', icon: 'fa-solid fa-arrow-turn-up', disabled: isParent(null), run: () => move(null) }, { separator: true }, ...entries])
}
function onMenu(e: MouseEvent, id: string | null): void {
  if (!sceneState.doc) return
  // The menu key and Shift+F10 arrive here too, with the list itself as target; they mean the selection.
  let at: Point = e
  if (!id && e.button !== 2 && sceneState.selection[0]) { id = sceneState.selection[0]; at = besideRow() }
  if (id && !chosen.value.has(id)) select([id])
  if (!id) { select([]); onAdd(e); if (locked.value) e.preventDefault(); return }
  const ids = [...sceneState.selection]
  const off = locked.value
  e.preventDefault()
  e.stopPropagation()
  menuAt(at, [
    { label: 'Focus', icon: 'fa-solid fa-crosshairs', key: 'F', run: focusSelection },
    { label: 'Rename', icon: 'fa-solid fa-pen', key: 'F2', disabled: off || ids.length !== 1, run: () => startRename(id) },
    { label: 'Duplicate', icon: 'fa-regular fa-copy', key: 'Ctrl+D', disabled: off, run: () => duplicateEntities(ids) },
    { label: 'Create child…', icon: 'fa-solid fa-plus', disabled: off, run: () => setTimeout(() => menuAt(at, createEntries(id))) },
    { label: 'Move under…', icon: 'fa-solid fa-sitemap', disabled: off, run: () => setTimeout(() => chooseParent(ids, at)) },
    { label: 'Move to top level', icon: 'fa-solid fa-arrow-turn-up', disabled: off || !ids.some(x => entity(x)?.parent), run: () => reparent(ids, null) },
    { label: 'Save as prefab', icon: 'fa-solid fa-box-archive', disabled: ids.length !== 1, run: () => void saveAsPrefab(id) },
    { separator: true },
    { label: 'Delete', icon: 'fa-solid fa-trash', key: 'Delete', danger: true, disabled: off, run: () => removeEntities(ids) },
  ])
}

function onDragStart(e: DragEvent, id: string): void {
  if (locked.value || renaming.value) { e.preventDefault(); return }
  if (!chosen.value.has(id)) select([id])
  dragged = topLevel(sceneState.selection)
  e.dataTransfer!.setData(ENTITY_MIME, '1')
  e.dataTransfer!.effectAllowed = 'move'
}
function zoneOf(e: DragEvent, id: string | null, entityDrag: boolean): Zone {
  if (!id || !entityDrag) return 'into'
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const y = (e.clientY - r.top) / r.height
  return query.value.trim() ? 'into' : y < 0.27 ? 'before' : y > 0.73 ? 'after' : 'into'
}
function onDragOver(e: DragEvent, id: string | null): void {
  const types = e.dataTransfer?.types ?? []
  const entityDrag = types.includes(ENTITY_MIME)
  if (locked.value || (!entityDrag && (!types.includes('text/plain') || types.includes('Files')))) return
  e.preventDefault()
  e.stopPropagation()
  drop.value = { id, zone: zoneOf(e, id, entityDrag) }
}
function onDrop(e: DragEvent, id: string | null): void {
  const target = drop.value
  drop.value = null
  if (!target) return
  e.preventDefault()
  e.stopPropagation()
  if (!e.dataTransfer?.types.includes(ENTITY_MIME)) {
    const path = e.dataTransfer?.getData('text/plain')
    if (path) void dropAsset(path, id)
    return
  }
  if (!id) { reparent(dragged, null); return }
  if (target.zone === 'into') { collapsed.delete(id); reparent(dragged, id); return }
  const def = entity(id)!
  const siblings = childIndex.value.get(def.parent ?? '') ?? []
  // "After" means before the next sibling that is not itself being moved.
  const next = target.zone === 'before' ? def : siblings.slice(siblings.indexOf(def) + 1).find(s => !dragged.includes(s.id))
  if (next && dragged.includes(next.id)) return
  reparent(dragged, def.parent, next?.id)
}
const dropClass = (id: string) => drop.value?.id !== id ? '' : drop.value.zone === 'into' ? 'ring-1 ring-inset ring-sky-400' : drop.value.zone === 'before' ? 'shadow-[inset_0_2px_0_#38bdf8]' : 'shadow-[inset_0_-2px_0_#38bdf8]'
</script>

<template>
  <div class="flex h-full flex-col bg-panel text-neutral-300">
    <div class="flex shrink-0 items-center gap-1 border-b border-line p-1.5">
      <div class="relative min-w-0 flex-1">
        <i class="fa-solid fa-magnifying-glass absolute left-2 top-1/2 -translate-y-1/2 text-[10px] text-neutral-500" />
        <input v-model="query" type="search" placeholder="Search scene" aria-label="Search scene" class="w-full rounded border border-line bg-input py-1 pl-6 pr-2 text-[11px] outline-none focus:border-sky-500" @keydown.esc="query = ''">
      </div>
      <button type="button" title="Create object" aria-label="Create object" :disabled="!sceneState.doc || locked" class="h-6 w-6 rounded text-neutral-200 hover:bg-hover disabled:opacity-40" @click="onAdd"><i class="fa-solid fa-plus text-[11px]" /></button>
    </div>
    <div
      ref="list" role="tree" aria-label="Scene objects" aria-multiselectable="true" :aria-activedescendant="activeRow" tabindex="0" class="min-h-0 flex-1 overflow-y-auto outline-none"
      :class="{ 'ring-1 ring-inset ring-sky-400': drop && drop.id === null }"
      @scroll="scrollTop = list!.scrollTop" @keydown="onKey" @click.self="select([])" @contextmenu="onMenu($event, null)"
      @dragover="onDragOver($event, null)" @dragleave="drop = null" @drop="onDrop($event, null)"
    >
      <div v-if="rows.length" class="relative" :style="{ height: `${rows.length * ROW}px` }" @click.self="select([])">
        <div
          v-for="(row, i) in visible" :id="rowId(row.def.id)" :key="row.def.id" role="treeitem" draggable="true"
          :aria-selected="chosen.has(row.def.id)" :aria-level="row.depth + 1" :aria-expanded="row.children ? !collapsed.has(row.def.id) : undefined"
          class="group absolute inset-x-0 flex cursor-default items-center gap-1.5 pr-1 text-[12px]"
          :class="[chosen.has(row.def.id) ? 'bg-accent text-white' : 'hover:bg-hover', dropClass(row.def.id)]"
          :style="{ top: `${(first + i) * ROW}px`, height: `${ROW}px`, paddingLeft: `${row.depth * 14 + 4}px` }"
          @click="onRowClick($event, row.def.id)" @dblclick="focusSelection()" @contextmenu="onMenu($event, row.def.id)"
          @dragstart="onDragStart($event, row.def.id)" @dragend="drop = null" @dragover="onDragOver($event, row.def.id)" @drop="onDrop($event, row.def.id)"
        >
          <button v-if="row.children" type="button" tabindex="-1" class="w-3 text-[9px] text-neutral-400 hover:text-white" :aria-label="collapsed.has(row.def.id) ? 'Expand' : 'Collapse'" @click.stop="toggle(row.def.id)" @dblclick.stop>
            <i class="fa-solid" :class="collapsed.has(row.def.id) ? 'fa-chevron-right' : 'fa-chevron-down'" />
          </button>
          <span v-else class="w-3" />
          <i :class="iconOf(row.def)" class="w-3.5 shrink-0 text-center text-[11px]" />
          <input
            v-if="renaming === row.def.id" v-model="draft" data-rename aria-label="Name" class="min-w-0 flex-1 rounded-sm border border-sky-500 bg-input px-1 text-white outline-none"
            @click.stop @dblclick.stop @keydown.stop @keydown.enter="finishRename(true, true)" @keydown.esc="finishRename(false, true)" @blur="finishRename(true, false)"
          >
          <span v-else class="min-w-0 flex-1 truncate" :class="{ 'opacity-45': !row.def.enabled }">{{ row.def.name }}</span>
          <i v-if="row.def.components.scripts?.length" class="fa-solid fa-code shrink-0 text-[9px] text-amber-300" :title="`${row.def.components.scripts.length} script(s)`" />
          <button
            type="button" tabindex="-1" :disabled="locked" :title="row.def.enabled ? 'Hide' : 'Show'" class="w-4 shrink-0 text-[10px] text-neutral-400 hover:text-white group-hover:opacity-100"
            :class="row.def.enabled ? 'opacity-0' : 'opacity-100'" @click.stop="toggleEnabled(row.def)" @dblclick.stop
          ><i class="fa-solid" :class="row.def.enabled ? 'fa-eye' : 'fa-eye-slash'" /></button>
        </div>
      </div>
      <p v-else class="px-3 py-6 text-center text-neutral-500">{{ !sceneState.doc ? 'No scene open.' : query ? 'No objects match.' : 'This scene is empty. Use + to add an object.' }}</p>
    </div>
  </div>
</template>
