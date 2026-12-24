/** The original HTML editor's two JSON exports: a whole project, or "Export Scene Only". */
import { backend } from '@/lib/backend'
import { importLegacy, project, refresh } from '@/stores/project'
import { openScene } from '@/stores/scene'
import { confirmDialog, log, openPanel, reportError, toast } from '@/stores/ui'
import { enter, pickParentFolder } from './lifecycle'

export interface TemplateExport { kind: 'project' | 'scene'; fileName: string; json: string }

/** Same rules as the original's importer. Native scenes and prefabs carry a formatVersion, so they are never matched. */
export function templateKind(json: string): TemplateExport['kind'] | null {
  let data: unknown
  try { data = JSON.parse(json) } catch { return null }
  if (typeof data !== 'object' || !data) return null
  const d = data as Record<string, unknown>
  if (d.format === 'babylon-unity-studio-project') return d.scene && Array.isArray(d.vfs) ? 'project' : null
  return Array.isArray(d.entities) && !('formatVersion' in d) ? 'scene' : null
}
export async function readTemplate(file: File): Promise<TemplateExport | null> {
  if (!/\.json$/i.test(file.name)) return null
  const json = await file.text()
  const kind = templateKind(json)
  return kind && { kind, fileName: file.name, json }
}

export async function importTemplate({ kind, fileName, json }: TemplateExport): Promise<void> {
  if (kind === 'project') {
    const parent = await pickParentFolder()
    if (parent) await enter('Importing project…', () => importLegacy(json, parent))
    return
  }
  if (!project.info) {
    toast(`${fileName} holds only a scene. Open or create a project first, then import it there.`, 'warn')
    return
  }
  try {
    const path = await backend.importLegacyScene(fileName.replace(/(\.scene)?\.json$/i, ''), json)
    await refresh()
    log('action', `Imported ${path}`)
    toast(`Imported ${path}`)
    if (await openScene(path)) openPanel('viewport')
  } catch (e) { reportError(`Importing ${fileName}`, e) }
}

export async function offerProjectImport(template: TemplateExport): Promise<void> {
  const message = `${template.fileName} is a project exported by the original editor. Import it as a new project? You choose the folder next.${project.info ? ' The open project will be closed.' : ''}`
  if (await confirmDialog({ title: 'Import template project', message, confirmLabel: 'Import…' })) await importTemplate(template)
}

/** A webview file input rather than the native dialog plugin: the kind of export is only known from its content. */
export async function pickAndImportTemplate(): Promise<void> {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json' })
  const file = await new Promise<File | null>(resolve => {
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.oncancel = () => resolve(null)
    input.click()
  })
  if (!file) return
  const template = await readTemplate(file)
  if (template) await importTemplate(template)
  else toast(`${file.name} is not a project or scene exported by the original editor.`, 'error')
}
