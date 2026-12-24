<script setup lang="ts">
import { computed } from 'vue'
import type { EntityDef, MaterialDef } from '@studio/runtime/types'
import { defaultMaterial } from '@studio/runtime/defaults'
import { backend } from '@/lib/backend'
import { project } from '@/stores/project'
import { promptDialog, reportError, toast } from '@/stores/ui'
import AssetField from '@/components/inputs/AssetField.vue'
import Section from '@/components/inputs/Section.vue'
import MaterialAssetEditor from './MaterialAssetEditor.vue'
import MaterialFields from './MaterialFields.vue'
import { clone, editComponent, setComponent } from './edits'
import { flushMaterialAssets } from './materialAsset'

const props = defineProps<{ entity: EntityDef }>()
const material = computed(() => props.entity.components.material!)
const path = computed(() => typeof material.value === 'string' ? material.value : '')
const inline = computed(() => typeof material.value === 'string' ? null : material.value)

async function readAsset(p: string): Promise<MaterialDef> {
  if ((await flushMaterialAssets()).includes(p)) throw new Error(`the latest changes to ${p} could not be saved`)
  return { ...defaultMaterial(), ...(JSON.parse((await backend.readText(p)).content) as Partial<MaterialDef>) }
}
async function choose(p: string) {
  const id = props.entity.id
  if (p) return setComponent(id, 'material', p, 'Assign material')
  await makeUnique()
}
async function makeUnique() {
  const id = props.entity.id
  try { setComponent(id, 'material', await readAsset(path.value), 'Make material unique') } catch (e) { reportError('Reading the material', e) }
}
async function saveAs() {
  const id = props.entity.id, folder = 'Assets/Materials'
  const target = (name: string) => `${folder}/${name.trim().replace(/(\.mat)?(\.json)?$/i, '')}.mat.json`
  const name = await promptDialog({
    title: 'Save material as asset', message: `Creates a shared file in ${folder}.`, value: props.entity.name,
    validate: v => !v.trim() ? 'Enter a name' : /[<>:"/\\|?*]/.test(v) ? 'The name contains characters that are not allowed' : project.files.some(f => f.path.toLowerCase() === target(v).toLowerCase()) ? 'A material with this name already exists' : null,
  })
  if (!name) return
  try {
    const def = inline.value ? clone(inline.value) : await readAsset(path.value)
    if (!project.files.some(f => f.path === folder)) await backend.createDir(folder)
    await backend.writeText(target(name), JSON.stringify(def, null, 2) + '\n')
    setComponent(id, 'material', target(name), 'Save material as asset')
    toast(`Saved ${target(name)}`)
  } catch (e) { reportError('Saving the material', e) }
}
const change = (key: string, fn: (def: MaterialDef) => void) => editComponent(props.entity.id, 'material', key, m => { if (typeof m !== 'string') fn(m) })
</script>

<template>
  <Section title="PBR Material" icon="fa-solid fa-palette text-pink-400" removable @remove="setComponent(entity.id, 'material', undefined, 'Remove material')">
    <AssetField label="Asset" :types="['material']" placeholder="Inline (this object only)" :model-value="path" @update:model-value="choose" @reject="toast($event, 'warn')" />
    <div class="flex gap-3 text-[10px] text-sky-400">
      <button type="button" class="hover:text-sky-300" @click="saveAs">Save as asset…</button>
      <button v-if="path" type="button" class="hover:text-sky-300" @click="makeUnique">Make unique</button>
    </div>
    <MaterialAssetEditor v-if="path" :path="path" />
    <MaterialFields v-else-if="inline" :def="inline" @change="change" />
  </Section>
</template>
