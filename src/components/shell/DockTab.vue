<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import type { IDockviewPanelHeaderProps } from 'dockview-vue'
import { closePanel, codePathOf, PANELS, toolIdOf } from '@/layout'
import { documents } from '@/stores/documents'
import { sceneState } from '@/stores/scene'
import { showContextMenu, type PanelId } from '@/stores/ui'
import { editorTools } from '@/windows/registry'
import { closeCode } from './closeCode'

const props = defineProps<{ params: IDockviewPanelHeaderProps }>()
const id = props.params.api.id
const path = codePathOf(id)
/** The dirty dot is drawn below; a marker in the title itself would show it twice. */
const clean = (text: string): string => text.replace(/^● /, '')
const title = ref(clean(props.params.api.title ?? id))
const subscription = props.params.api.onDidTitleChange(e => { title.value = clean(e.title) })
onBeforeUnmount(() => subscription.dispose())

const icon = computed(() => {
  const tool = toolIdOf(id)
  if (tool) return editorTools.get(tool)?.icon
  if (!path) return PANELS[id as PanelId]?.icon
  if (/\.(ts|js)$/.test(path)) return 'fa-brands fa-js text-amber-400'
  if (path.endsWith('.glsl')) return 'fa-solid fa-palette text-pink-400'
  return 'fa-solid fa-file-code text-neutral-300'
})
const dirty = computed(() => (path ? documents.get(path)?.dirty ?? false : id === 'viewport' && sceneState.dirty))
const closable = id !== 'viewport'
const close = (): void => { if (path) void closeCode(path); else if (closable) closePanel(id) }

function menu(e: MouseEvent): void {
  const { api, containerApi } = props.params
  const others = api.group.panels.map(p => codePathOf(p.id)).filter((p): p is string => p !== null && p !== path)
  showContextMenu(e, [
    { label: 'Close', disabled: !closable, run: close },
    { label: 'Close Other Files', disabled: !others.length, run: () => void (async () => { for (const p of others) if (!await closeCode(p)) break })() },
    { separator: true },
    api.isMaximized() ? { label: 'Restore', run: () => api.exitMaximized() } : { label: 'Maximize', disabled: api.location.type !== 'grid', run: () => api.maximize() },
    { label: 'Float', disabled: api.location.type !== 'grid' || containerApi.panels.length < 2, run: () => { const panel = containerApi.getPanel(id); if (panel) containerApi.addFloatingGroup(panel, { width: 480, height: 360 }) } },
  ])
}
</script>

<template>
  <div class="group flex h-full items-center gap-1.5 px-2.5 font-medium" :title="path ?? undefined" @mousedown.middle.prevent @auxclick.middle.prevent="close" @contextmenu="menu">
    <i :class="icon" aria-hidden="true" />
    <span class="max-w-44 truncate">{{ title }}</span>
    <span v-if="id === 'viewport' && sceneState.playState === 'playing'" class="size-2 animate-pulse rounded-full bg-emerald-400" title="Playing" />
    <span v-if="dirty" class="size-1.5 rounded-full bg-amber-400" role="img" aria-label="Unsaved changes" title="Unsaved changes" />
    <button v-if="closable" type="button" class="flex size-4 items-center justify-center rounded text-neutral-500 opacity-0 hover:bg-hover hover:text-white focus-visible:opacity-100 group-hover:opacity-100" :aria-label="`Close ${title}`" @pointerdown.stop @click.stop="close"><i class="fa-solid fa-xmark text-[10px]" /></button>
  </div>
</template>
