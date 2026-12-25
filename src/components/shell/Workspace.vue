<script setup lang="ts">
import { defineAsyncComponent, onBeforeUnmount } from 'vue'
import { DockviewVue, type DockviewReadyEvent, type DockviewTheme, type VueComponent } from 'dockview-vue'
import { attachDock, closeCodePanel, codePathOf } from '@/layout'
import { closeDocument, onDocumentEvent } from '@/stores/documents'
import type { PanelId } from '@/stores/ui'
import DockActions from './DockActions.vue'
import DockTab from './DockTab.vue'

/** Dockview's component type is stricter than what defineComponent and defineAsyncComponent return. */
const panel = (component: unknown): VueComponent => component as VueComponent
const components: Record<PanelId | 'code' | 'tool', VueComponent> = {
  viewport: panel(defineAsyncComponent(() => import('@/panels/ViewportPanel.vue'))),
  hierarchy: panel(defineAsyncComponent(() => import('@/panels/HierarchyPanel.vue'))),
  inspector: panel(defineAsyncComponent(() => import('@/panels/InspectorPanel.vue'))),
  project: panel(defineAsyncComponent(() => import('@/panels/ProjectPanel.vue'))),
  console: panel(defineAsyncComponent(() => import('@/panels/ConsolePanel.vue'))),
  problems: panel(defineAsyncComponent(() => import('@/panels/ProblemsPanel.vue'))),
  search: panel(defineAsyncComponent(() => import('@/panels/SearchPanel.vue'))),
  assistant: panel(defineAsyncComponent(() => import('@/panels/AssistantPanel.vue'))),
  build: panel(defineAsyncComponent(() => import('@/panels/BuildPanel.vue'))),
  settings: panel(defineAsyncComponent(() => import('@/panels/SettingsPanel.vue'))),
  tool: panel(defineAsyncComponent(() => import('@/panels/ToolPanel.vue'))),
  code: panel(defineAsyncComponent(() => import('@/panels/CodePanel.vue'))),
}
const theme: DockviewTheme = { name: 'studio', className: 'dockview-theme-studio', colorScheme: 'dark', dndTabIndicator: 'line' }

let disposers: (() => void)[] = []
function onReady({ api }: DockviewReadyEvent): void {
  const removed = api.onDidRemovePanel(panel => { const path = codePathOf(panel.id); if (path !== null) void closeDocument(path, { force: true }) })
  disposers = [
    () => removed.dispose(),
    attachDock(api),
    onDocumentEvent(e => { if (e.type === 'closed') closeCodePanel(e.path) }),
  ]
}
onBeforeUnmount(() => { for (const dispose of disposers) dispose() })
</script>

<template>
  <DockviewVue class="h-full w-full" :theme="theme" :components="components" :default-tab-component="panel(DockTab)" :right-header-actions-component="panel(DockActions)" default-renderer="always" @ready="onReady" />
</template>
