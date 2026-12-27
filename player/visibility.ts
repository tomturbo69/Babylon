/** Milliseconds between two steps of a hidden game, and between two looks whether one that rests has gone online. */
const BEAT = 33, LOOK = 500

/** Calls `beat` until the function it returns is called. */
export type Clock = (beat: () => void) => () => void

/**
 * Browsers call the timers of a hidden page once a second at most, later once a minute, and do not ask it for frames at all. Workers are
 * spared, so one of them gives the time. It waits for an answer, so that a slow game does not fall further and further behind.
 */
const SOURCE = `let free = true; onmessage = () => { free = true }; setInterval(() => { if (free) { free = false; postMessage(0) } }, ${BEAT})`
let source = ''
export const workerClock: Clock = beat => {
  let worker: Worker | null = null, timer: ReturnType<typeof setInterval> | undefined
  // A host that forbids such workers only makes the hidden game slow.
  const fallBack = () => { worker?.terminate(); worker = null; timer ??= setInterval(beat, BEAT) }
  try {
    source ||= URL.createObjectURL(new Blob([SOURCE], { type: 'text/javascript' }))
    worker = new Worker(source)
    worker.onmessage = () => { try { beat() } finally { worker?.postMessage(0) } }
    worker.onerror = fallBack
  } catch { fallBack() }
  return () => { worker?.terminate(); worker = null; clearInterval(timer) }
}

/**
 * Pauses the game while its tab or window is hidden, without resuming one that a script had paused itself. A network game goes on, because
 * others depend on it: `step` then has to advance it by one frame. `running`: whether that is happening, so nobody else should.
 */
export function pauseWhileHidden(
  world: { paused: boolean; readonly net: { readonly online: boolean } }, step: () => void,
  page: Pick<Document, 'hidden' | 'addEventListener'> = document, clock: Clock = workerClock,
): { readonly running: boolean } {
  let pausedHere = false, stop: (() => void) | null = null, look: ReturnType<typeof setInterval> | undefined
  const update = () => {
    const runs = page.hidden && world.net.online, rests = page.hidden && !runs
    if (rests && !world.paused) world.paused = pausedHere = true
    else if (!rests && pausedHere) world.paused = pausedHere = false
    if (runs) stop ??= clock(beat); else { stop?.(); stop = null }
    // It may still be connecting.
    if (rests) look ??= setInterval(update, LOOK); else { clearInterval(look); look = undefined }
  }
  const beat = () => {
    // The last call may still have been under way when the page was shown again.
    if (stop && !page.hidden) update()
    if (!stop) return
    try { step() } finally { update() }
  }
  update()
  page.addEventListener('visibilitychange', update)
  return { get running() { return stop !== null } }
}
