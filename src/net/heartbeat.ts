/**
 * Keeps a network game going while its window draws nothing. Browsers call for no frames in hidden windows and slow down their timers,
 * but others are playing on. A timer in a worker is left alone.
 */
export class Heartbeat {
  private readonly worker: Worker | null = null
  private readonly url: string = ''
  private last = performance.now()

  constructor(step: () => void, every = 33) {
    if (typeof Worker === 'undefined') return
    this.url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${every})`], { type: 'text/javascript' }))
    this.worker = new Worker(this.url)
    this.worker.onmessage = () => {
      const now = performance.now()
      // Frames are coming, only slowly; or several messages have waited behind a long step.
      if (now - this.last < (this.drawn ? 150 : every / 2)) return
      this.last = now
      this.drawn = false
      step()
    }
  }
  private drawn = true
  /** A frame was drawn the usual way. */
  beat(): void { this.last = performance.now(); this.drawn = true }
  dispose(): void { this.worker?.terminate(); if (this.url) URL.revokeObjectURL(this.url) }
}
