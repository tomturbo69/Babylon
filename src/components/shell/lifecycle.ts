/** Opening, switching and closing projects, and guarding unsaved work while doing so. */
import { ref } from 'vue'
import { open } from '@tauri-apps/plugin-dialog'
import { discardMaterialAssets, flushMaterialAssets, unsavedMaterials } from '@/inspector/materialAsset'
import type { FileEntry } from '@/lib/backend'
import { closeAllDocuments, documents, isDirty, openFile, saveAll } from '@/stores/documents'
import { closeProject, createProject, openProject, project } from '@/stores/project'
import { closeScene, newScene, openScene, saveScene, sceneState } from '@/stores/scene'
import { log, openPanel, reportError, saveChangesDialog } from '@/stores/ui'

/** Set while a project is being opened or created. */
export const busy = ref('')
/** The welcome screen shows the new-project form. */
export const creating = ref(false)

let guarding: Promise<boolean> | null = null
/** Offers to save unsaved work. Resolves true when it is safe to continue. */
export function guardUnsaved(): Promise<boolean> {
  return (guarding ??= guard().finally(() => { guarding = null }))
}
async function guard(): Promise<boolean> {
  const materials = await flushMaterialAssets()
  const names = [...[...documents.values()].filter(d => d.dirty).map(d => d.name), ...materials.map(path => path.slice(path.lastIndexOf('/') + 1))]
  if (sceneState.dirty) names.unshift(`${sceneState.doc?.name ?? 'Scene'} (scene)`)
  if (!names.length) return true
  const shown = names.slice(0, 6).join('\n') + (names.length > 6 ? `\nand ${names.length - 6} more` : '')
  const choice = await saveChangesDialog({ title: 'Save changes?', message: `These have unsaved changes:\n\n${shown}` })
  if (choice === 'cancel') return false
  if (choice === 'discard') return true
  return await saveAll() && !(await flushMaterialAssets()).length && (!sceneState.dirty || await saveScene())
}

async function closeCurrent(): Promise<boolean> {
  if (!project.info) return true
  if (!await guardUnsaved()) return false
  closeScene()
  closeAllDocuments()
  discardMaterialAssets()
  await closeProject()
  return true
}
export async function leaveProject(): Promise<void> { await closeCurrent() }
export async function startNewProject(): Promise<void> { if (await closeCurrent()) creating.value = true }

/** Leaves the open project (offering to save), then loads another. */
export async function enter(message: string, load: () => Promise<void>): Promise<void> {
  if (busy.value) return
  busy.value = message
  try {
    if (!await closeCurrent()) return
    await load()
    creating.value = false
    const settings = project.info?.settings
    if (!settings) return
    log('info', `Opened ${settings.name}`)
    const start = settings.startScene
    if (start && project.files.some(f => f.path === start)) await openScene(start)
    else await newScene()
  } catch (e) { reportError(message.replace(/…$/, ''), e) } finally { busy.value = '' }
}
export const enterProject = (root: string): Promise<void> => enter('Opening project…', () => openProject(root))
export const enterNewProject = (parent: string, name: string): Promise<void> => enter('Creating project…', () => createProject(parent, name))

const pickFolder = async (title: string, defaultPath?: string): Promise<string | null> => await open({ title, directory: true, multiple: false, defaultPath }) as string | null
/** The folder new projects were last created in. */
export const PARENT_KEY = 'studio.projectsFolder'
export const pickParentFolder = (current = localStorage.getItem(PARENT_KEY)): Promise<string | null> => pickFolder('Choose where to create the project folder', current || undefined)

export async function pickAndOpenProject(): Promise<void> {
  const root = await pickFolder('Open project folder')
  if (root) await enterProject(root)
}

/** Default action for an asset picked by name. */
export async function openAsset(file: FileEntry): Promise<void> {
  if (file.assetType === 'scene') { if (await openScene(file.path)) openPanel('viewport'); return }
  if (['texture', 'model', 'audio', 'environment', 'other'].includes(file.assetType)) {
    project.currentFolder = file.path.slice(0, file.path.lastIndexOf('/'))
    project.selectedPath = file.path
    openPanel('project')
    return
  }
  await openFile(file.path)
}
export const hasUnsaved = (): boolean => sceneState.dirty || isDirty() || unsavedMaterials().length > 0
