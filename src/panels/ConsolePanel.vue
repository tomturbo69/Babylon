<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { clearLogs, reportError, showContextMenu, ui, type LogEntry, type LogLevel } from '@/stores/ui'
import { openFile } from '@/stores/documents'
import { entity, select } from '@/stores/scene'
import { nameOf } from '@/project/files'

const LEVELS: { id: LogLevel; label: string; icon: string }[] = [
  { id: 'error', label: 'Errors', icon: 'fa-solid fa-circle-xmark text-red-400' },
  { id: 'warn', label: 'Warnings', icon: 'fa-solid fa-triangle-exclamation text-amber-400' },
  { id: 'info', label: 'Messages', icon: 'fa-solid fa-circle-info text-neutral-400' },
  { id: 'action', label: 'Editor actions', icon: 'fa-solid fa-bolt text-sky-400' },
]
const KEY = 'studio.console'
const prefs = reactive({ hidden: [] as LogLevel[], collapse: false })
try { Object.assign(prefs, JSON.parse(localStorage.getItem(KEY) ?? '{}')) } catch { /* defaults */ }
watch(prefs, value => localStorage.setItem(KEY, JSON.stringify(value)))

const query = ref('')
const scroller = ref<HTMLElement>()
const follow = ref(true)
const counts = computed(() => {
  const totals: Record<LogLevel, number> = { error: 0, warn: 0, info: 0, action: 0 }
  for (const entry of ui.logs) totals[entry.level] += entry.count
  return totals
})
const rows = computed<LogEntry[]>(() => {
  const q = query.value.trim().toLowerCase()
  const shown = ui.logs.filter(e => !prefs.hidden.includes(e.level) && (!q || e.message.toLowerCase().includes(q) || e.source?.path?.toLowerCase().includes(q)))
  if (!prefs.collapse) return shown
  const merged = new Map<string, LogEntry>()
  for (const entry of shown) {
    const key = `${entry.level}|${entry.source?.path}|${entry.source?.line}|${entry.message}`
    const first = merged.get(key)
    if (first) { first.count += entry.count; first.time = entry.time } else merged.set(key, { ...entry })
  }
  return [...merged.values()]
})
watch(rows, async () => {
  if (!follow.value) return
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
}, { immediate: true, flush: 'post' })
let lastTop = 0
/** Only scrolling up stops following: rows get their real height when first shown, so the end can move away by itself. */
function onScroll(): void {
  const el = scroller.value!
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 24) follow.value = true
  else if (el.scrollTop < lastTop) follow.value = false
  else if (follow.value) el.scrollTop = el.scrollHeight
  lastTop = el.scrollTop
}
function toggle(level: LogLevel): void {
  prefs.hidden = prefs.hidden.includes(level) ? prefs.hidden.filter(l => l !== level) : [...prefs.hidden, level]
}
const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour12: false })
const where = (e: LogEntry) => (e.source?.path ? `${nameOf(e.source.path)}${e.source.line ? `:${e.source.line}` : ''}` : e.source?.entityId ? entity(e.source.entityId)?.name : undefined)
async function goTo(e: LogEntry): Promise<void> {
  if (e.source?.path) {
    try { await openFile(e.source.path, e.source.line ? { line: e.source.line, column: e.source.column ?? 1 } : undefined) } catch (error) { reportError(`Could not open ${e.source.path}`, error) }
  } else if (e.source?.entityId && entity(e.source.entityId)) select([e.source.entityId])
}
const copy = (text: string) => void navigator.clipboard.writeText(text)
const asText = (e: LogEntry) => `[${time(e.time)}] ${e.level}: ${e.message}${where(e) ? ` (${where(e)})` : ''}`
function menu(event: MouseEvent, e: LogEntry): void {
  showContextMenu(event, [
    { label: 'Copy', icon: 'fa-regular fa-copy', run: () => copy(asText(e)) },
    { label: 'Copy All Shown', icon: 'fa-solid fa-copy', run: () => copy(rows.value.map(asText).join('\n')) },
    { separator: true }, { label: 'Clear', icon: 'fa-solid fa-trash', run: clearLogs },
  ])
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-panel text-xs text-neutral-200">
    <header class="flex h-8 shrink-0 items-center gap-1.5 border-b border-line px-2">
      <button class="rounded border border-line bg-bg px-2 py-0.5 hover:bg-hover" @click="clearLogs">Clear</button>
      <button class="rounded border border-line px-2 py-0.5" :class="prefs.collapse ? 'bg-accent text-white' : 'bg-bg hover:bg-hover'" :aria-pressed="prefs.collapse" title="Combine identical messages" @click="prefs.collapse = !prefs.collapse">Collapse</button>
      <input v-model="query" type="text" placeholder="Filter messages" aria-label="Filter messages" class="ml-1 min-w-0 max-w-64 flex-1 rounded border border-line bg-input px-2 py-0.5 outline-none focus:border-sky-500" />
      <div class="ml-auto flex gap-1">
        <button v-for="level in LEVELS" :key="level.id" class="rounded border border-line px-1.5 py-0.5" :class="prefs.hidden.includes(level.id) ? 'bg-bg opacity-45' : 'bg-hover'" :aria-pressed="!prefs.hidden.includes(level.id)" :title="`${prefs.hidden.includes(level.id) ? 'Show' : 'Hide'} ${level.label.toLowerCase()}`" @click="toggle(level.id)"><i :class="level.icon" class="mr-1" />{{ counts[level.id] }}</button>
      </div>
    </header>
    <div ref="scroller" role="log" class="min-h-0 flex-1 select-text overflow-y-auto bg-bg/70 font-mono text-[11px]" @scroll.passive="onScroll">
      <div v-for="entry in rows" :key="entry.id" class="flex items-start gap-2 border-b border-line/40 px-2 py-1 [content-visibility:auto] hover:bg-hover/40" @contextmenu="menu($event, entry)" @dblclick="goTo(entry)">
        <span class="shrink-0 text-neutral-500">{{ time(entry.time) }}</span>
        <i class="mt-0.5 shrink-0" :class="LEVELS.find(l => l.id === entry.level)?.icon" />
        <span class="min-w-0 flex-1 whitespace-pre-wrap break-words" :class="entry.level === 'error' ? 'text-red-300' : entry.level === 'warn' ? 'text-amber-200' : ''">{{ entry.message }}</span>
        <span v-if="entry.count > 1" class="shrink-0 rounded-full bg-hover px-1.5 text-[10px]" :title="`Repeated ${entry.count} times`">{{ entry.count }}</span>
        <button v-if="where(entry)" class="shrink-0 text-sky-400 hover:underline" :title="entry.source?.path" @click="goTo(entry)">{{ where(entry) }}</button>
      </div>
      <p v-if="!rows.length" class="py-8 text-center font-sans text-neutral-500">{{ ui.logs.length ? 'No messages match the filter.' : 'The console is empty.' }}</p>
    </div>
  </div>
</template>
