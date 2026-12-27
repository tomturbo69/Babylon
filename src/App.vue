<script setup lang="ts">
import { onBeforeUnmount, onMounted, watchEffect } from 'vue'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { handleKeydown } from '@/stores/commands'
import { project } from '@/stores/project'
import { sceneState } from '@/stores/scene'
import { reportError } from '@/stores/ui'
import { registerAppCommands } from '@/components/shell/appCommands'
import { draggingFiles, installFileDrop } from '@/components/shell/fileDrop'
import { guardUnsaved, hasUnsaved } from '@/components/shell/lifecycle'
import CommandPalette from '@/components/shell/CommandPalette.vue'
import ContextMenu from '@/components/shell/ContextMenu.vue'
import DialogHost from '@/components/shell/DialogHost.vue'
import HelpDialog from '@/components/shell/HelpDialog.vue'
import StatusBar from '@/components/shell/StatusBar.vue'
import ToastHost from '@/components/shell/ToastHost.vue'
import Toolbar from '@/components/shell/Toolbar.vue'
import WelcomeScreen from '@/components/shell/WelcomeScreen.vue'
import Workspace from '@/components/shell/Workspace.vue'
import { installStreets } from '@/streets/install'
import { installNetwork } from '@/net/install'
import { startToolWindows } from '@/windows/host'
import { startMcpBridge } from '@/mcp/bridge'
import McpDialog from '@/mcp/McpDialog.vue'

const disposers = [registerAppCommands(), installStreets(), installNetwork()]

watchEffect(() => {
  const name = project.info?.settings.name
  const title = name ? `${sceneState.dirty ? '● ' : ''}${sceneState.doc?.name ?? ''} - ${name} - BabylonUnity Studio` : 'BabylonUnity Studio'
  document.title = title
  if (isTauri()) getCurrentWindow().setTitle(title).catch(e => console.warn('Setting the window title failed', e))
})

const onKeydown = (e: KeyboardEvent): void => { handleKeydown(e) }
/** The webview's own menu offers Reload, which would drop unsaved work. Text fields keep theirs. */
const onContextMenu = (e: MouseEvent): void => { if (!(e.target as Element | null)?.closest('input, textarea, .cm-editor, .selectable')) e.preventDefault() }
const onBeforeUnload = (e: BeforeUnloadEvent): void => { if (!isTauri() && hasUnsaved()) e.preventDefault() }

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('contextmenu', onContextMenu)
  window.addEventListener('beforeunload', onBeforeUnload)
  disposers.push(installFileDrop())
  try { disposers.push(await startToolWindows()) } catch (e) { reportError('Preparing tool windows', e) }
  if (!isTauri()) return
  try { disposers.push(await startMcpBridge()) } catch (e) { reportError('Starting the MCP bridge', e) }
  try {
    disposers.push(await getCurrentWindow().onCloseRequested(async e => {
      try { if (!await guardUnsaved()) e.preventDefault() } catch (error) { e.preventDefault(); reportError('Saving before closing', error) }
    }))
  } catch (e) { reportError('Watching for window close', e) }
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('contextmenu', onContextMenu)
  window.removeEventListener('beforeunload', onBeforeUnload)
  for (const dispose of disposers) dispose()
})
</script>

<template>
  <div class="flex h-full flex-col">
    <Toolbar />
    <div class="min-h-0 flex-1">
      <Workspace v-if="project.info" :key="project.info.root" />
      <WelcomeScreen v-else />
    </div>
    <StatusBar v-if="project.info" />
    <div v-if="draggingFiles" class="pointer-events-none fixed inset-0 z-[1200] flex items-center justify-center border-4 border-dashed border-sky-400 bg-sky-900/40">
      <div class="rounded-xl border border-sky-400 bg-panel px-6 py-4 text-sm font-semibold text-white"><i class="fa-solid fa-file-import mr-2 text-sky-400" />{{ project.info ? 'Drop to import into the project' : 'Drop a template export to import it' }}</div>
    </div>
    <ToastHost />
    <ContextMenu />
    <CommandPalette />
    <HelpDialog />
    <McpDialog />
    <DialogHost />
  </div>
</template>
