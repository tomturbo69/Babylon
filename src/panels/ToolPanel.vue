<script setup lang="ts">
/** A tool panel docked in the editor. */
import { computed, defineAsyncComponent } from 'vue'
import type { IDockviewPanelProps } from 'dockview-vue'
import { toolIdOf } from '@/layout'
import { reportError } from '@/stores/ui'
import { editorTools, openTool, runToolAction, snapshot } from '@/windows/registry'
import { toolPanels } from '@/windows/panels'
import { closePanel } from '@/layout'

const props = defineProps<{ params: IDockviewPanelProps }>()
const id = toolIdOf(props.params.api.id) ?? ''
const load = toolPanels[id]
const Panel = load ? defineAsyncComponent(load) : null
const tool = computed(() => editorTools.get(id))
const state = computed(() => snapshot(tool.value?.state()))
const run = (action: string, args?: unknown): void => { void runToolAction(id, action, snapshot(args)).catch(e => reportError(tool.value?.title ?? id, e)) }
const detach = (): void => { void openTool(id, true).then(() => closePanel(props.params.api.id)).catch(e => reportError(tool.value?.title ?? id, e)) }
</script>

<template>
  <div class="flex h-full flex-col bg-panel">
    <div v-if="!Panel || !tool" class="grid flex-1 place-items-center p-6 text-center text-neutral-400">This tool is not available.</div>
    <template v-else>
      <component :is="Panel" class="min-h-0 flex-1" :state="state" :run="run" />
      <button type="button" class="border-t border-line px-3 py-1.5 text-left text-[11px] text-neutral-400 hover:bg-hover hover:text-white" @click="detach"><i class="fa-solid fa-up-right-from-square mr-1.5" />Open in its own window</button>
    </template>
  </div>
</template>
