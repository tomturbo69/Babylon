import { VertexBuffer } from '@babylonjs/core/Buffers/buffer'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'

type Whole = Int8Array | Uint8Array | Int16Array | Uint16Array
const WHOLE: Record<number, { of: new (data: ArrayBufferLike, start: number, length: number) => Whole; most: number }> = {
  [VertexBuffer.BYTE]: { of: Int8Array, most: 127 }, [VertexBuffer.UNSIGNED_BYTE]: { of: Uint8Array, most: 255 },
  [VertexBuffer.SHORT]: { of: Int16Array, most: 32767 }, [VertexBuffer.UNSIGNED_SHORT]: { of: Uint16Array, most: 65535 },
}

/**
 * The same as `mesh.getVerticesData(kind)`, only to be read. Compressed models keep small whole numbers, which Babylon converts one by one through a
 * function call each; this takes about a tenth of the time.
 */
export function readVertices(mesh: AbstractMesh, kind: string): ArrayLike<number> | null {
  const buffer = mesh.getVertexBuffer?.(kind), whole = buffer && WHOLE[buffer.type], data = whole && buffer.getData()
  if (!data || Array.isArray(data)) return mesh.getVerticesData(kind)
  const view = ArrayBuffer.isView(data), start = (view ? data.byteOffset : 0) + buffer.byteOffset, wide = whole.of === Int8Array || whole.of === Uint8Array ? 1 : 2
  const size = buffer.getSize(), stride = buffer.byteStride / wide, total = mesh.getTotalVertices()
  if (start % wide || !Number.isInteger(stride) || !total) return mesh.getVerticesData(kind)
  const from = new whole.of(view ? data.buffer : data, start, (total - 1) * stride + size), to = new Float32Array(total * size), { most } = whole
  for (let v = 0, at = 0, o = 0; v < total; v++, at += stride)
    for (let i = 0; i < size; i++) to[o++] = buffer.normalized ? Math.max(from[at + i]! / most, -1) : from[at + i]!
  return to
}
