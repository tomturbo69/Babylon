/** What happens when a project asset is dropped on the viewport or on an entity in the hierarchy. */
import { defaultMaterial } from '@studio/runtime/defaults'
import type { MaterialDef, Vec3 } from '@studio/runtime/types'
import { backend, type AssetType } from '@/lib/backend'
import { project } from '@/stores/project'
import { entity, instantiatePrefab, openScene, reparent, sceneState, select } from '@/stores/scene'
import { reportError, toast } from '@/stores/ui'
import { create, createModel, editComponents } from './create'

const fileType = (path: string): AssetType | undefined => project.files.find(f => f.path === path)?.assetType

/** The entity's material as an editable inline copy, whether it was inline or an asset. */
async function inlineMaterial(id: string): Promise<MaterialDef> {
  const material = entity(id)?.components.material
  if (typeof material !== 'string') return { ...defaultMaterial(), ...(material ? JSON.parse(JSON.stringify(material)) : {}) }
  return { ...defaultMaterial(), ...JSON.parse((await backend.readText(material)).content) }
}

/**
 * `target` is the entity under the pointer; surface assets fall back to the selection.
 * `position` is a world position for new objects; in the hierarchy there is none and `target` becomes their parent.
 */
export async function dropAsset(path: string, target: string | null, position?: Vec3): Promise<void> {
  if (!sceneState.doc) return
  if (sceneState.playState !== 'stopped') { toast('Stop Play mode to change the scene', 'warn'); return }
  const type = fileType(path)
  const name = path.split('/').pop()!
  const place = (id: string | null) => { if (id && target && !position) { reparent([id], target); select([id]) } }
  try {
    switch (type) {
      case 'scene': await openScene(path); return
      case 'prefab': place(await instantiatePrefab(path, position)); return
      case 'model': place(createModel(path, position)); return
      case 'audio':
        place(create(name.replace(/\.\w+$/, ''), { audio: { src: path, volume: 1, loop: false, autoplay: true, spatial: true } }, null, position))
        return
      case 'environment': toast('Set environment maps in the Inspector, with nothing selected', 'info'); return
    }
    const id = target ?? sceneState.selection[0]
    if (!id || !entity(id)) { toast(`Drop ${name} on an object`, 'warn'); return }
    if (type === 'script') {
      if (entity(id)!.components.scripts?.some(s => s.src === path)) { toast(`${name} is already attached`, 'warn'); return }
      editComponents(id, `Attach ${name}`, c => { (c.scripts ??= []).push({ src: path, enabled: true, props: {} }) })
    } else if (type === 'material' || type === 'texture' || type === 'proctexture' || type === 'shader') {
      if (!entity(id)!.components.mesh) { toast(`Drop ${name} on an object with a mesh`, 'warn'); return }
      if (type === 'material') editComponents(id, `Apply ${name}`, c => { c.material = path })
      else {
        const material = await inlineMaterial(id)
        if (type === 'shader') { material.shader = path; material.shaderParams = {} }
        else { material.albedoTexture = path; material.texturePattern = '' }
        editComponents(id, `Apply ${name}`, c => { c.material = material })
      }
    } else { toast(`${name} cannot be placed in a scene`, 'warn'); return }
    select([id])
  } catch (e) { reportError(`Using ${name}`, e) }
}
