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
import App from './App.vue'
import { log, reportError } from '@/stores/ui'

const app = createApp(App)
app.config.errorHandler = (e, _instance, info) => reportError(`Editor error (${info})`, e)
app.config.warnHandler = (message, _instance, trace) => console.warn(message, trace)
window.addEventListener('unhandledrejection', e => { reportError('Unexpected error', e.reason); e.preventDefault() })
window.addEventListener('error', e => {
  // Benign: observers re-measure on the next frame.
  if (/ResizeObserver loop/.test(e.message)) return
  log('error', e.message, { path: e.filename, line: e.lineno, column: e.colno })
})
app.mount('#app')
