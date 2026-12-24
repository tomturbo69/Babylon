/** Editing of shared *.mat.json files: immediate in the UI, debounced and serialised to disk, merged on conflict. */
import { reactive, shallowReactive } from 'vue'
import type { MaterialDef } from '@studio/runtime/types'
import { defaultMaterial } from '@studio/runtime/defaults'
import { backend, type BackendError } from '@/lib/backend'
import { onFilesChanged, project } from '@/stores/project'
import { beforePlay } from '@/stores/scene'
import { reportError, toast } from '@/stores/ui'
import { clone } from './edits'

const DEBOUNCE_MS = 200
export interface MaterialAsset { path: string; def: MaterialDef | null; error: string; dirty: boolean; canRevert: boolean }
interface Entry { root: string | undefined; state: MaterialAsset; /** what disk held at `hash` */ base: MaterialDef; hash: string; original: MaterialDef; timer: ReturnType<typeof setTimeout> | null; saving: Promise<void> | null; users: number }
const entries = shallowReactive(new Map<string, Entry>())

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export function mergeMaterial(base: MaterialDef, mine: MaterialDef, theirs: MaterialDef): MaterialDef {
  const out = clone(theirs) as unknown as Record<string, unknown>
  const b = base as unknown as Record<string, unknown>, m = mine as unknown as Record<string, unknown>
  for (const k of new Set([...Object.keys(b), ...Object.keys(m)])) {
    if (same(b[k], m[k])) continue
    if (m[k] === undefined) delete out[k]; else out[k] = clone(m[k])
  }
  return out as unknown as MaterialDef
}
function parse(text: string): MaterialDef {
  const v: unknown = JSON.parse(text)
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('A material file must contain a JSON object')
  return { ...defaultMaterial(), ...v }
}
async function load(e: Entry) {
  try {
    const { content, hash } = await backend.readText(e.state.path)
    if (hash === e.hash && e.state.def) return
    if (e.state.dirty) return // the pending save detects the conflict and merges
    const def = parse(content)
    const first = !e.state.def
    e.hash = hash; e.base = clone(def); e.state.def = def; e.state.error = ''
    if (first) e.original = clone(def)
    e.state.canRevert = !same(e.original, def)
  } catch (err) {
    if (!e.state.dirty) { e.state.def = null; e.state.error = (err as Partial<BackendError>)?.message ?? String(err) }
  }
}
async function save(e: Entry) {
  for (let attempt = 0; e.state.dirty && e.state.def && attempt < 5; ) {
    if (e.root !== project.info?.root) return discard(e) // never write into another project
    const sent = clone(e.state.def)
    try {
      const { hash } = await backend.writeText(e.state.path, JSON.stringify(sent, null, 2) + '\n', e.hash)
      e.hash = hash; e.base = sent
      e.state.dirty = !same(e.state.def, sent) // edited while writing: go round again
      attempt = 0
    } catch (err) {
      if ((err as Partial<BackendError>)?.code !== 'conflict') { reportError(`Saving ${e.state.path}`, err); return }
      attempt++
      try {
        const disk = await backend.readText(e.state.path)
        const theirs = parse(disk.content)
        e.state.def = mergeMaterial(e.base, e.state.def, theirs)
        e.base = theirs; e.hash = disk.hash
      } catch (readError) { reportError(`Saving ${e.state.path}`, readError); return }
    }
  }
  if (e.state.dirty) reportError(`Saving ${e.state.path}`, new Error('another program keeps changing this file'))
  release(e)
}
function flush(e: Entry): Promise<void> {
  if (e.timer) { clearTimeout(e.timer); e.timer = null }
  e.saving ??= save(e).finally(() => { e.saving = null })
  return e.saving
}
function discard(e: Entry) { if (e.timer) clearTimeout(e.timer); e.timer = null; e.state.dirty = false; if (entries.get(e.state.path) === e) entries.delete(e.state.path) }
function release(e: Entry) { if (e.users <= 0 && !e.state.dirty && entries.get(e.state.path) === e) entries.delete(e.state.path) }

export function openMaterial(path: string): { asset: MaterialAsset; close: () => void } {
  let e = entries.get(path)
  if (e && e.root !== project.info?.root) { discard(e); e = undefined }
  if (!e) {
    const blank = defaultMaterial()
    e = { root: project.info?.root, state: reactive<MaterialAsset>({ path, def: null, error: '', dirty: false, canRevert: false }), base: blank, hash: '', original: blank, timer: null, saving: null, users: 0 }
    entries.set(path, e)
    void load(e)
  }
  const entry = e
  entry.users++
  let closed = false
  return { asset: entry.state, close: () => { if (closed) return; closed = true; entry.users--; if (entry.state.dirty) void flush(entry); else release(entry) } }
}
export function editMaterialAsset(path: string, fn: (def: MaterialDef) => void) {
  const e = entries.get(path)
  if (!e?.state.def) return
  fn(e.state.def)
  e.state.dirty = !same(e.state.def, e.base) || !!e.saving
  e.state.canRevert = !same(e.state.def, e.original)
  if (e.timer) clearTimeout(e.timer)
  e.timer = e.state.dirty ? setTimeout(() => { e.timer = null; void flush(e) }, DEBOUNCE_MS) : null
}
/** Restores the values the file had when it was first shown. */
export function revertMaterialAsset(path: string) {
  const e = entries.get(path)
  if (!e?.state.def) return
  const original = clone(e.original)
  editMaterialAsset(path, def => { for (const k of Object.keys(def)) delete (def as unknown as Record<string, unknown>)[k]; Object.assign(def, original) })
}
/** Shared materials with edits that are not on disk (yet). */
export const unsavedMaterials = (): string[] => [...entries.values()].filter(e => e.state.dirty && e.root === project.info?.root).map(e => e.state.path)
/** Writes every pending edit. Returns the files that could not be saved, which the user has been told about; [] means all is on disk. */
export async function flushMaterialAssets(): Promise<string[]> {
  await Promise.all([...entries.values()].filter(e => e.state.dirty).map(flush))
  return unsavedMaterials()
}
/** Drops pending edits; for closing a project after the user chose not to save. */
export function discardMaterialAssets(): void { for (const e of [...entries.values()]) discard(e) }

beforePlay(async () => {
  const failed = await flushMaterialAssets()
  if (failed.length) toast(`Play cancelled: ${failed.join(', ')} could not be saved.`, 'error')
  return !failed.length
})
onFilesChanged(changes => { for (const c of changes) { const e = entries.get(c.path); if (e) void load(e) } })
if (typeof window !== 'undefined') window.addEventListener('blur', () => void flushMaterialAssets())
