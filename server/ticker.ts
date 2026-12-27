/** Steps per second of the game. */
export const RATE = 60
/** Steps that are made up for at once, and milliseconds after which they are given up. */
const CATCH_UP = 8, GIVE_UP = 250

/**
 * Calls `step` 60 times per second on average, however inexact the timers of the system are: every step has its fixed place in time.
 * `late` hears about time that was given up because the steps take too long.
 */
export function startTicker(step: () => void, late: (ms: number) => void = () => {}): () => void {
  let start = performance.now(), count = 0, timer: ReturnType<typeof setTimeout>, over = false
  const due = () => start + count * 1000 / RATE
  const run = () => {
    const now = performance.now(), behind = now - due()
    if (behind > GIVE_UP) { start = now; count = 0; late(behind) }
    for (let n = 0; n < CATCH_UP && due() <= now && !over; n++) { count++; step() }
    if (!over) timer = setTimeout(run, Math.max(0, due() - performance.now()))
  }
  timer = setTimeout(run)
  return () => { over = true; clearTimeout(timer) }
}
