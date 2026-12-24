/** Operations on project files, with the prompts and safety checks the UI needs. */
import { open } from '@tauri-apps/plugin-dialog'
import { createEntity } from '@studio/runtime/defaults'
import { backend, type FileEntry } from '@/lib/backend'
import { project, refresh } from '@/stores/project'
import { confirmDialog, log, reportError, toast } from '@/stores/ui'
import { addEntity, instantiatePrefab, openScene, saveScene, sceneRenamed, sceneState } from '@/stores/scene'
import { flushMaterialAssets } from '@/inspector/materialAsset'
import { isDirty, openFile, saveAll } from '@/stores/documents'
import { joinPath, nameOf, parentOf, splitName } from './files'
import { CREATE_KINDS, initialContent, type CreateKind } from './templates'

const taken = (path: string) => project.files.some(f => f.path.toLowerCase() === path.toLowerCase())

export function uniquePath(dir: string, stem: string, suffix: string): string {
  let path = joinPath(dir, stem + suffix)
  for (let n = 2; taken(path); n++) path = joinPath(dir, `${stem}${n}${suffix}`)
  return path
}

/** Creates the item under a free default name and returns its path; the caller then starts inline rename. */
export async function createItem(kind: CreateKind, dir: string): Promise<string | null> {
  const spec = CREATE_KINDS.find(k => k.kind === kind)!
  const path = uniquePath(dir, spec.stem, spec.suffix)
  try {
    if (kind === 'folder') await backend.createDir(path)
    else await backend.writeText(path, initialContent(kind, splitName(nameOf(path)).stem))
    await refresh()
    project.selectedPath = path
    return path
  } catch (e) {
    reportError(`Could not create ${path}`, e)
    return null
  }
}

/** Renaming rewrites references on disk, so unsaved work must be on disk first. */
async function flushUnsaved(): Promise<boolean> {
  const materials = await flushMaterialAssets()
  if (materials.length) { toast(`${materials.map(nameOf).join(', ')} could not be saved. Nothing was renamed.`, 'error'); return false }
  const sceneDirty = sceneState.dirty
  if (!sceneDirty && !isDirty()) return true
  const ok = await confirmDialog({ title: 'Save changes first?', message: 'Moving or renaming updates references inside your files, so unsaved changes must be saved first.', confirmLabel: 'Save all and continue' })
  if (!ok) return false
  const saved = await saveAll()
  if (!saved || (sceneDirty && !(await saveScene()))) { toast('Some files could not be saved. Nothing was renamed.', 'error'); return false }
  return true
}

async function movePairs(pairs: [from: string, to: string][]): Promise<void> {
  if (!pairs.length) return
  if (sceneState.playState !== 'stopped') { toast('Stop Play mode before moving or renaming files.', 'warn'); return }
  const clash = pairs.find(([from, to]) => taken(to) && from.toLowerCase() !== to.toLowerCase())
  if (clash) { toast(`${nameOf(clash[1])} already exists there.`, 'warn'); return }
  const rewritten = new Set<string>()
  try {
    if (!(await flushUnsaved())) return
    for (const [from, to] of pairs) {
      const { updated } = await backend.rename(from, to)
      sceneRenamed(from, to)
      for (const path of updated) rewritten.add(path)
      log('info', `Moved ${from} to ${to}${updated.length ? ` and updated ${updated.length} file${updated.length > 1 ? 's' : ''}` : ''}`)
      if (project.currentFolder === from || project.currentFolder.startsWith(from + '/')) project.currentFolder = to + project.currentFolder.slice(from.length)
      project.selectedPath = to
    }
  } catch (e) {
    reportError('Could not move the file', e)
  } finally {
    // Not left to the file watcher: an edit made before it fires would conflict, and overwriting would bring the old paths back.
    if (sceneState.path && rewritten.has(sceneState.path)) await openScene(sceneState.path)
    await refresh()
  }
}

/** A just-created script or shader has its default name inside; renaming it before any edit should change that too. */
async function retitleUntouched(entry: FileEntry, newName: string): Promise<void> {
  const kind = entry.assetType
  if ((kind !== 'script' && kind !== 'shader') || isDirty(entry.path) || taken(joinPath(parentOf(entry.path), newName))) return
  try {
    const { content, hash } = await backend.readText(entry.path)
    if (content === initialContent(kind, splitName(entry.name).stem)) await backend.writeText(entry.path, initialContent(kind, splitName(newName).stem), hash)
  } catch { /* cosmetic only; the rename itself reports real problems */ }
}

export async function renameItem(entry: FileEntry, input: string): Promise<void> {
  let name = input.trim()
  // The suffix decides the asset type; losing it by accident would break the asset.
  const { suffix } = splitName(entry.name, entry.isDir)
  if (suffix && !name.toLowerCase().endsWith(suffix.toLowerCase()) && !splitName(name).suffix) name += suffix
  if (name === entry.name) return
  await retitleUntouched(entry, name)
  await movePairs([[entry.path, joinPath(parentOf(entry.path), name)]])
}

/** Drops paths that are inside another path of the list. */
const outermost = (paths: string[]) => paths.filter(p => !paths.some(q => q !== p && p.startsWith(q + '/')))

export function canMoveInto(paths: string[], dir: string): boolean {
  return paths.length > 0 && paths.some(p => parentOf(p) !== dir) && !paths.some(p => p === dir || dir.startsWith(p + '/'))
}
export async function moveInto(paths: string[], dir: string): Promise<void> {
  if (!canMoveInto(paths, dir)) return
  await movePairs(outermost(paths).filter(p => parentOf(p) !== dir).map(p => [p, joinPath(dir, nameOf(p))]))
}

export async function duplicateItems(paths: string[]): Promise<void> {
  try {
    for (const path of outermost(paths)) project.selectedPath = await backend.duplicate(path)
  } catch (e) { reportError('Could not duplicate the file', e) } finally { await refresh() }
}

async function referencesTo(path: string): Promise<string[]> {
  try {
    const hits = await backend.search(path, { caseSensitive: true, regex: false, wholeWord: false, maxResults: 200 })
    return [...new Set(hits.map(h => h.path))].filter(p => p !== path && !p.startsWith(path + '/'))
  } catch { return [] }
}

export async function deleteItems(paths: string[]): Promise<void> {
  const targets = outermost(paths)
  if (!targets.length) return
  if (targets.includes('Assets')) { toast('The Assets folder cannot be deleted.', 'warn'); return }
  const users = [...new Set((await Promise.all(targets.slice(0, 20).map(referencesTo))).flat())].filter(p => !targets.some(t => p === t || p.startsWith(t + '/')))
  const what = targets.length === 1 ? `"${targets[0]}"` : `${targets.length} items`
  const used = users.length ? ` Still used by ${users.slice(0, 4).map(nameOf).join(', ')}${users.length > 4 ? ` and ${users.length - 4} more` : ''}.` : ''
  if (!(await confirmDialog({ title: 'Move to recycle bin', message: `Move ${what} to the recycle bin?${used}`, confirmLabel: 'Move to recycle bin', danger: true }))) return
  try {
    for (const path of targets) { await backend.remove(path); log('info', `Moved ${path} to the recycle bin`) }
  } catch (e) { reportError('Could not delete the file', e) } finally { await refresh() }
}

export async function importAssets(dir: string): Promise<void> {
  try {
    const picked = await open({ multiple: true, title: `Import into ${dir}`, filters: [
      { name: 'Game assets', extensions: ['glb', 'gltf', 'bin', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'tga', 'gif', 'mp3', 'ogg', 'wav', 'env', 'hdr', 'ts', 'js', 'glsl', 'json'] },
      { name: 'All files', extensions: ['*'] },
    ] })
    const sources = picked === null ? [] : Array.isArray(picked) ? picked : [picked]
    if (!sources.length) return
    const added = await backend.importFiles(sources, dir)
    await refresh()
    project.selectedPath = added[0] ?? null
    toast(`Imported ${added.length} file${added.length === 1 ? '' : 's'}`)
  } catch (e) { reportError('Import failed', e) }
}

export async function revealItem(path: string): Promise<void> {
  try { await backend.reveal(path) } catch (e) { reportError('Could not show the file', e) }
}

/** Double-click / Enter. Returns true when the panel should show its own preview (images, sounds). */
export async function openItem(entry: FileEntry): Promise<boolean> {
  try {
    switch (entry.assetType) {
      case 'folder': project.currentFolder = entry.path; return false
      case 'scene':
        if (sceneState.path !== entry.path) await openScene(entry.path)
        return false
      case 'prefab': await instantiatePrefab(entry.path); return false
      case 'model': addEntity(createEntity({ name: splitName(entry.name).stem, components: { mesh: { kind: 'model', src: entry.path, castShadows: true, receiveShadows: true } } })); return false
      case 'texture': case 'audio': return true
      case 'environment': toast('Assign this file as the IBL texture in the scene environment.'); return false
      case 'other': await backend.reveal(entry.path); return false
      default: await openFile(entry.path); return false
    }
  } catch (e) {
    reportError(`Could not open ${entry.name}`, e)
    return false
  }
}
