import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@fortawesome/fontawesome-free/css/all.min.css'
import 'dockview-vue/dist/styles/dockview.css'
import './style.css'
import { createApp } from 'vue'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { log, reportError } from '@/stores/ui'
import { toolOfLabel } from '@/windows/panels'
import { playerOfLabel } from '@/net/share'

// A tool window shows one panel and loads nothing else of the editor; that of a further player shows the game.
const tool = isTauri() ? toolOfLabel(getCurrentWindow().label) : null
const player = isTauri() ? playerOfLabel(getCurrentWindow().label) : null
const root = player !== null ? (await import('@/net/PlayerWindow.vue')).default : tool === null ? (await import('./App.vue')).default : (await import('@/windows/ToolWindow.vue')).default
const app = createApp(root, player !== null ? { player } : tool === null ? {} : { id: tool })
app.config.errorHandler = (e, _instance, info) => reportError(`Editor error (${info})`, e)
app.config.warnHandler = (message, _instance, trace) => console.warn(message, trace)
window.addEventListener('unhandledrejection', e => { reportError('Unexpected error', e.reason); e.preventDefault() })
window.addEventListener('error', e => {
  // Benign: observers re-measure on the next frame.
  if (/ResizeObserver loop/.test(e.message)) return
  log('error', e.message, { path: e.filename, line: e.lineno, column: e.colno })
})
app.mount('#app')
