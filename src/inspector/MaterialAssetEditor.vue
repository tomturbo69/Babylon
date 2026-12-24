<script setup lang="ts">
import { onScopeDispose, shallowRef, watch } from 'vue'
import type { MaterialDef } from '@studio/runtime/types'
import { editMaterialAsset, openMaterial, revertMaterialAsset, type MaterialAsset } from './materialAsset'
import MaterialFields from './MaterialFields.vue'

const props = defineProps<{ path: string }>()
const asset = shallowRef<MaterialAsset | null>(null)
let close: (() => void) | null = null
watch(() => props.path, path => { close?.(); const m = openMaterial(path); asset.value = m.asset; close = m.close }, { immediate: true })
onScopeDispose(() => close?.())
const change = (_key: string, fn: (def: MaterialDef) => void) => editMaterialAsset(props.path, fn)
</script>

<template>
  <div v-if="asset?.error" class="rounded border border-red-500/40 bg-red-950/40 px-2 py-1 text-[11px] text-red-200">Cannot read {{ path }}: {{ asset.error }}</div>
  <template v-else-if="asset?.def">
    <div class="flex items-center justify-between text-[10px] text-neutral-500">
      <span>Shared file: changes affect every object that uses it{{ asset.dirty ? ' (saving…)' : '' }}</span>
      <button v-if="asset.canRevert" type="button" class="shrink-0 pl-2 text-sky-400 hover:text-sky-300" title="Restore the values from when this file was first shown" @click="revertMaterialAsset(path)">Revert</button>
    </div>
    <MaterialFields :def="asset.def" @change="change" />
  </template>
</template>
