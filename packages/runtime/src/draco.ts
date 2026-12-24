import { DracoDecoder } from '@babylonjs/core/Meshes/Compression/dracoDecoder'

/**
 * Makes Draco failures visible. Babylon's worker loses decode errors in an unhandled promise rejection, so the page would wait
 * forever for damaged data. Its errors are rethrown where the page sees them, and a stall limit covers workers that stay silent.
 */
const STALL_LIMIT = 30_000
const FORWARD_ERRORS = "self.addEventListener('unhandledrejection',e=>{e.preventDefault();const m=String(e.reason&&e.reason.message||e.reason);setTimeout(()=>{throw new Error(m)})});"

const proto = DracoDecoder.prototype as unknown as {
  _getWorkerContent(): string
  decodeMeshToMeshDataAsync(...args: unknown[]): Promise<unknown>
}
const workerContent = proto._getWorkerContent
proto._getWorkerContent = function () { return FORWARD_ERRORS + workerContent.call(this) }

const waiting = new Set<(e: Error) => void>()
let timer: ReturnType<typeof setTimeout> | undefined
/** Restarted by every finished decode, so a large model that is making progress is never cut off. */
function watch(limit: number): void {
  clearTimeout(timer)
  if (!waiting.size) return
  timer = setTimeout(() => {
    // Frees the stuck workers; the next decode creates new ones.
    DracoDecoder.ResetDefault()
    for (const fail of [...waiting]) fail(new Error(`Draco decoding made no progress for ${limit / 1000} s`))
  }, limit)
}
/** @internal Exported for tests. */
export const dracoLimits = { stall: STALL_LIMIT }

const decode = proto.decodeMeshToMeshDataAsync
proto.decodeMeshToMeshDataAsync = function (...args) {
  return new Promise((resolve, reject) => {
    const settle = (finish: () => void) => { if (waiting.delete(fail)) { watch(dracoLimits.stall); finish() } }
    const fail = (e: unknown) => settle(() => {
      // Reported through the rejection, so it is not an uncaught page error as well.
      if (typeof Event !== 'undefined' && e instanceof Event) e.preventDefault()
      const message = ((e as { message?: string } | null)?.message ?? String(e)).replace(/^(Uncaught )?(Error: )?/, '')
      reject(new Error(`Draco data could not be decoded: ${message || 'the data is damaged'}`))
    })
    waiting.add(fail)
    watch(dracoLimits.stall)
    decode.apply(this, args).then(value => settle(() => resolve(value)), fail)
  })
}
