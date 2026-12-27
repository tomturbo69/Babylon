<script setup lang="ts">
/** The window of a further player: the game and nothing else. */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { emitTo } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { runGame, type Game } from './game'
import { PLAYER_EVENTS, playerName, type BadConnection, type PlayerLog, type PlayerStart } from './share'

const props = defineProps<{ player: number }>()
const canvas = ref<HTMLCanvasElement>()
const phase = ref<'waiting' | 'loading' | 'joining' | 'playing' | 'over'>('waiting')
const reason = ref('')
const text = computed(() => ({ waiting: 'Waiting for the host…', loading: 'Loading…', joining: 'Joining…', playing: '', over: reason.value })[phase.value])
let game: Game | null = null, sequence = 0
/** What this window plays. Kept up to date while the game is still loading. */
let current: PlayerStart | null = null
const off: (() => void)[] = []

const report = (level: PlayerLog['level'], message: string, source?: PlayerLog['source']): void => {
  void emitTo('main', PLAYER_EVENTS.log, { player: props.player, level, message, ...(source ? { source } : {}) } satisfies PlayerLog)
  // The game goes on alone after this, which must not look like playing together.
  if (level === 'error' && phase.value !== 'playing' && message.startsWith('Not connected')) { reason.value = message; phase.value = 'over' }
}
async function start(message: PlayerStart): Promise<void> {
  const mine = ++sequence
  current = message
  game?.dispose(); game = null
  phase.value = 'loading'
  try {
    const next = await runGame(canvas.value!, message, report, () => mine !== sequence)
    if (!next) return
    if (mine !== sequence) { next.dispose(); return }
    game = next
    next.simulate(message.simulate); next.pause(message.paused)
    const { net } = next.world, joined = (): void => { phase.value = 'playing' }
    off.push(net.on('connected', joined), net.on('disconnected', (_, why) => { reason.value = why; phase.value = 'over' }))
    if (phase.value === 'loading') { if (net.online) joined(); else phase.value = 'joining' }
    // For automated checks.
    Object.assign(globalThis, { __WORLD__: next.world })
  } catch (e) {
    if (mine !== sequence) return
    reason.value = e instanceof Error ? e.message : String(e); phase.value = 'over'
    report('error', reason.value)
  }
}
const onError = (e: ErrorEvent): void => { if (!/ResizeObserver loop/.test(e.message)) report('error', e.message, { path: e.filename }) }
const onRejection = (e: PromiseRejectionEvent): void => { report('error', e.reason instanceof Error ? e.reason.message : String(e.reason)) }
/** The keys that stop the game in the main window do so here. The webview would load the page again for them. */
const onKey = (e: KeyboardEvent): void => {
  if (e.key !== 'F5' && !(e.ctrlKey && e.key.toLowerCase() === 'r')) return
  e.preventDefault()
  if (e.key === 'F5') void emitTo('main', PLAYER_EVENTS.stop)
}
const onMenu = (e: MouseEvent): void => e.preventDefault()
onMounted(async () => {
  window.addEventListener('error', onError); window.addEventListener('unhandledrejection', onRejection); window.addEventListener('keydown', onKey); window.addEventListener('contextmenu', onMenu)
  // Only what is sent to this window, not what others get.
  const here = getCurrentWindow()
  off.push(
    await here.listen<PlayerStart>(PLAYER_EVENTS.start, e => { void start(e.payload) }),
    await here.listen<BadConnection>(PLAYER_EVENTS.simulate, e => { if (current) current.simulate = e.payload; game?.simulate(e.payload) }),
    await here.listen<boolean>(PLAYER_EVENTS.pause, e => { if (current) current.paused = e.payload; game?.pause(e.payload) }),
  )
  await emitTo('main', PLAYER_EVENTS.hello, props.player)
})
onBeforeUnmount(() => {
  window.removeEventListener('error', onError); window.removeEventListener('unhandledrejection', onRejection); window.removeEventListener('keydown', onKey); window.removeEventListener('contextmenu', onMenu)
  sequence++
  for (const fn of off) fn()
  game?.dispose()
})
</script>

<template>
  <div class="relative h-full w-full overflow-hidden bg-bg">
    <canvas ref="canvas" tabindex="0" :aria-label="playerName(player)" class="block h-full w-full touch-none outline-none" @pointerdown="canvas?.focus()" />
    <div v-if="text" role="status" class="pointer-events-none absolute inset-x-0 top-0 bg-black/70 px-3 py-2 text-center text-[12px]" :class="phase === 'over' ? 'text-amber-300' : 'text-neutral-300'">{{ playerName(player) }}: {{ text }}</div>
  </div>
</template>
