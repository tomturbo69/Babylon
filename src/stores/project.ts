/** The open project: file index, selection, asset URLs and the fan-out of file change events. */
import { markRaw, reactive } from 'vue'
import type { ScriptInfo } from '@studio/runtime/types'
import { backend, type AssetType, type FileChange, type FileEntry, type ProjectInfo } from '@/lib/backend'

export const project = reactive({
  info: null as ProjectInfo | null,
  /** Replaced as a whole on every refresh; entries are not reactive. */
  files: markRaw([]) as FileEntry[],
  currentFolder: 'Assets',
  selectedPath: null as string | null,
  /** Bumped on every change on disk. Used as the <rev> part of asset URLs. */
  rev: Date.now(),
})

type ChangeListener = (changes: FileChange[]) => void
const listeners = new Set<ChangeListener>()
const scriptInfoCache = new Map<string, Promise<ScriptInfo>>()
let subscription: Promise<unknown> | null = null
let refreshTicket = 0

const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

function setFiles(files: FileEntry[]): void {
  project.files = markRaw(files)
  const folders = new Set(files.filter(f => f.isDir).map(f => f.path))
  let folder = project.currentFolder
  while (folder && !folders.has(folder)) folder = parentOf(folder)
  project.currentFolder = folder || 'Assets'
  if (project.selectedPath && !files.some(f => f.path === project.selectedPath)) project.selectedPath = null
}

function adopt(info: ProjectInfo): void {
  refreshTicket++
  scriptInfoCache.clear()
  project.rev = Math.max(project.rev + 1, Date.now())
  project.currentFolder = 'Assets'
  project.selectedPath = null
  project.info = info
  setFiles(info.files)
}

async function onBackendChange(changes: FileChange[]): Promise<void> {
  if (!project.info) return
  if (changes.some(c => c.isDir)) scriptInfoCache.clear()
  else for (const change of changes) scriptInfoCache.delete(change.path)
  project.rev++
  try {
    await refresh()
  } finally {
    for (const listener of [...listeners]) {
      try { listener(changes) } catch (e) { console.error('File change listener failed', e) }
    }
  }
}

function subscribe(): Promise<unknown> {
  subscription ??= backend.onFilesChanged(changes => { onBackendChange(changes).catch(e => console.error('Refreshing the project failed', e)) })
  return subscription
}

export async function openProject(root: string): Promise<void> {
  await subscribe()
  adopt(await backend.projectOpen(root))
}
export async function createProject(parent: string, name: string): Promise<void> {
  await subscribe()
  adopt(await backend.projectCreate(parent, name))
}
/** `json` is the text of a project exported by the original HTML editor. */
export async function importLegacy(json: string, parent: string): Promise<void> {
  await subscribe()
  adopt(await backend.projectImportLegacyText(json, parent))
}
export async function closeProject(): Promise<void> {
  await backend.projectClose()
  refreshTicket++
  scriptInfoCache.clear()
  project.info = null
  setFiles([])
}

/** Re-reads the file index. Out-of-order results are dropped. */
export async function refresh(): Promise<void> {
  if (!project.info) return
  const ticket = ++refreshTicket
  const files = await backend.list()
  if (ticket === refreshTicket && project.info) setFiles(files)
}

/** The watcher reports changes a moment late. Before a game starts, make sure it gets what is on disk now: a script is loaded only once per URL. */
export async function catchUp(): Promise<void> {
  if (!project.info) return
  const stamp = (files: FileEntry[]) => files.map(f => `${f.path}|${f.modified}|${f.size}`).sort().join('\n')
  const before = stamp(project.files)
  await refresh()
  if (stamp(project.files) !== before) project.rev++
}

/** Persists `project.info.settings`. */
export async function saveSettings(): Promise<void> {
  if (project.info) await backend.projectSaveSettings(JSON.parse(JSON.stringify(project.info.settings)))
}

export const filesOfType = (type: AssetType): FileEntry[] => project.files.filter(f => f.assetType === type)

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/')
/** URL of the compiled asset. */
export const assetUrl = (path: string): string => `${project.info?.assetOrigin ?? ''}asset/${project.rev}/${encodePath(path)}`
export const thumbUrl = (entry: Pick<FileEntry, 'path' | 'modified'>, size: number): string => `${project.info?.assetOrigin ?? ''}thumb/${size}/${encodePath(entry.path)}?v=${entry.modified}`

/** Called after `files` and `rev` are up to date. Returns the unsubscribe function. */
export function onFilesChanged(cb: ChangeListener): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

export function scriptInfo(path: string): Promise<ScriptInfo> {
  let info = scriptInfoCache.get(path)
  if (!info) {
    info = backend.scriptInfo(path)
    scriptInfoCache.set(path, info)
    info.catch(() => { if (scriptInfoCache.get(path) === info) scriptInfoCache.delete(path) })
  }
  return info
}
