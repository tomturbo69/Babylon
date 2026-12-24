import { DracoDecoder } from '@babylonjs/core/Meshes/Compression/dracoDecoder'
import { MeshoptCompression } from '@babylonjs/core/Meshes/Compression/meshoptCompression'
import dracoWasmUrl from 'three/examples/jsm/libs/draco/gltf/draco_decoder.wasm?url'
import dracoWrapperUrl from 'three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js?url'
import * as runtime from './index'

export interface StudioHost { babylon: Record<string, unknown>; runtime: Record<string, unknown> }

/** Makes the engine available to compiled scripts, whose imports read from this global. Call once before creating a World. */
export function installHostGlobals(babylon: object): void {
  const host: StudioHost = { babylon: babylon as Record<string, unknown>, runtime: runtime as unknown as Record<string, unknown> }
  Object.defineProperty(globalThis, '__STUDIO__', { value: host, configurable: true, writable: true })
  configureDecoders()
}
/** @internal */
export const studioHost = (): StudioHost | undefined => (globalThis as { __STUDIO__?: StudioHost }).__STUDIO__

/** Points compressed-glTF decoding at bundled files; Babylon's defaults download from a CDN. */
function configureDecoders(): void {
  const absolute = (url: string) => (typeof document === 'undefined' ? url : new URL(url, document.baseURI).href)
  DracoDecoder.DefaultConfiguration = { wasmUrl: absolute(dracoWrapperUrl), wasmBinaryUrl: absolute(dracoWasmUrl) }
  // Babylon loads this decoder as a classic script by URL; supply the bundled ES module through its singleton instead.
  const decoder = {
    async decodeGltfBufferAsync(source: Uint8Array, count: number, stride: number, mode: string, filter?: string): Promise<Uint8Array> {
      const { MeshoptDecoder } = await import('meshoptimizer/decoder')
      await MeshoptDecoder.ready
      const target = new Uint8Array(count * stride)
      MeshoptDecoder.decodeGltfBuffer(target, count, stride, source, mode, filter)
      return target
    },
    dispose() {},
  }
  Object.defineProperty(MeshoptCompression, 'Default', { configurable: true, get: () => decoder })
}

/** Provided by the desktop player only. */
interface DesktopHost { quit(): void; toggleFullscreen(): void }
const desktopHost = (): DesktopHost | undefined => (globalThis as { studioHost?: DesktopHost }).studioHost

/** Ends the game: closes the window in a desktop build. A web page cannot close itself, so there it only announces `studio:quit`. */
export function quitGame(): void {
  const host = desktopHost()
  if (host) host.quit()
  else if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('studio:quit'))
}

/** Switches fullscreen on or off. In a browser, call it in response to a key or click. */
export function toggleFullscreen(): void {
  const host = desktopHost()
  if (host) { host.toggleFullscreen(); return }
  if (typeof document === 'undefined') return
  // Browsers refuse without a user gesture; the game simply stays windowed.
  const done = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
  done.catch(() => {})
}
