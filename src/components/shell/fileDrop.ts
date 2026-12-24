/** Files dragged in from the OS. The webview gives contents, not paths, so bytes go to Rust. */
import { ref } from 'vue'
import { backend } from '@/lib/backend'
import { project } from '@/stores/project'
import { log, reportError, toast } from '@/stores/ui'
import { importTemplate, offerProjectImport, readTemplate, type TemplateExport } from './templateImport'

export const draggingFiles = ref(false)
const MAX_BYTES = 1024 ** 3
interface Dropped { file: File; /** folder below the destination, '' or 'a/b' */ folder: string }

const isFileDrag = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files')
const isEntryDir = (e: FileSystemEntry): e is FileSystemDirectoryEntry => e.isDirectory

async function collect(entry: FileSystemEntry, folder: string, out: Dropped[]): Promise<void> {
  if (!isEntryDir(entry)) {
    out.push({ folder, file: await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)) })
    return
  }
  const reader = entry.createReader()
  const below = folder ? `${folder}/${entry.name}` : entry.name
  // readEntries returns batches until it returns an empty one.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (!batch.length) return
    for (const child of batch) await collect(child, below, out)
  }
}

async function importDropped(entries: FileSystemEntry[], loose: File[], destination: string): Promise<void> {
  const dropped: Dropped[] = loose.map(file => ({ file, folder: '' }))
  for (const entry of entries) await collect(entry, '', dropped)
  // Exports of the original editor are converted, not copied. Files inside dropped folders are taken as they are.
  const files: Dropped[] = []
  const templates: TemplateExport[] = []
  for (const item of dropped) {
    const template = item.folder ? null : await readTemplate(item.file)
    if (template) templates.push(template); else files.push(item)
  }
  if (project.info) await copyFiles(files, destination)
  else if (files.length) toast('Open or create a project before dropping assets.', 'warn')
  for (const template of templates) if (template.kind === 'scene') await importTemplate(template)
  // Last, because it leaves the open project.
  const projects = templates.filter(t => t.kind === 'project')
  if (projects.length > 1) toast('Drop one project export at a time.', 'warn')
  else if (projects[0]) await offerProjectImport(projects[0])
}

async function copyFiles(files: Dropped[], destination: string): Promise<void> {
  const made = new Set(project.files.filter(f => f.isDir).map(f => f.path))
  let last = ''
  let count = 0
  for (const { file, folder } of files) {
    const dir = folder ? `${destination}/${folder}` : destination
    try {
      if (file.size > MAX_BYTES) throw new Error('files over 1 GB cannot be dropped; copy it into the project folder instead')
      if (!made.has(dir)) { await backend.createDir(dir); made.add(dir) }
      last = await backend.importBytes(file.name, dir, new Uint8Array(await file.arrayBuffer()))
      count++
      log('action', `Imported ${last}`)
    } catch (e) { reportError(`Importing ${file.name}`, e) }
  }
  if (!count) return
  toast(count === 1 ? `Imported ${last}` : `Imported ${count} files into ${destination}`)
  project.selectedPath = last
}

/** Any element may set data-drop-folder="Assets/..." to receive files into that folder. */
export function installFileDrop(): () => void {
  const over = (e: DragEvent): void => {
    if (!isFileDrag(e)) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer!.dropEffect = 'copy'
    draggingFiles.value = true
  }
  const leave = (e: DragEvent): void => { if (!e.relatedTarget) draggingFiles.value = false }
  const drop = (e: DragEvent): void => {
    draggingFiles.value = false
    if (!isFileDrag(e)) return
    e.preventDefault() // never navigate to a dropped file
    e.stopPropagation()
    const folder = (e.target as Element | null)?.closest<HTMLElement>('[data-drop-folder]')?.dataset.dropFolder || project.currentFolder || 'Assets'
    // Entries must be taken synchronously; the DataTransfer is emptied after this handler.
    const entries: FileSystemEntry[] = []
    const loose: File[] = []
    for (const item of e.dataTransfer!.items) {
      const entry = item.webkitGetAsEntry()
      const file = entry ? null : item.getAsFile()
      if (entry) entries.push(entry); else if (file) loose.push(file)
    }
    importDropped(entries, loose, folder).catch(err => reportError('Importing files', err))
  }
  window.addEventListener('dragenter', over, true)
  window.addEventListener('dragover', over, true)
  window.addEventListener('dragleave', leave, true)
  window.addEventListener('drop', drop, true)
  return () => {
    window.removeEventListener('dragenter', over, true)
    window.removeEventListener('dragover', over, true)
    window.removeEventListener('dragleave', leave, true)
    window.removeEventListener('drop', drop, true)
  }
}
