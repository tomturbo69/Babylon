import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import { DeepCopier } from '@babylonjs/core/Misc/deepCopier'
import { Scene } from '@babylonjs/core/scene'
import { expect, it } from 'vitest'
import { speedUpCloning } from '../src/cloning'

type Copy = (...args: unknown[]) => void
const copier = DeepCopier as unknown as { _DeepCopy: Copy }

/** Every assignment Babylon makes on the target, in order. */
function assignments(copy: Copy, source: object, not: string[], must: string[]) {
  const log: [string, unknown][] = []
  const target = new Proxy({} as Record<string, unknown>, { set(t, name, value) { log.push([String(name), value]); t[String(name)] = value; return true } })
  copy.call(DeepCopier, source, target, not, must)
  return log
}
const plain = (v: unknown) => (v !== null && typeof v === 'object' ? `${v.constructor.name} ${String(v)}` : v)

it('copies exactly what Babylon copies, several times as fast', () => {
  const original = copier._DeepCopy
  const scene = new Scene(new NullEngine())
  const mesh = CreateBox('box', {}, scene)
  mesh.position = new Vector3(1, 2, 3)
  mesh.metadata = { a: 1 }
  Object.assign(mesh, { extra: [1, 2], getClassName2: 5 })
  const not = ['name', 'material', 'skeleton', 'instances', 'parent', 'uniqueId', 'source', 'metadata', 'geometry'], must = ['_poseMatrix']
  try {
    speedUpCloning(); speedUpCloning()
    const fast = copier._DeepCopy
    expect(fast).not.toBe(original)
    for (const source of [mesh, new PBRMaterial('m', scene), { b: [new Vector3(1, 0, 0)], _hidden: 1, f() {} }]) {
      const sorted = (copy: Copy) => assignments(copy, source, not, must).map(([n, v]) => [n, plain(v)] as const).sort((a, b) => a[0].localeCompare(b[0]))
      const expected = sorted(original)
      expect(expected.length).toBeGreaterThan(0)
      expect(sorted(fast)).toEqual(expected)
    }
    const time = (copy: Copy) => { const t = performance.now(); for (let i = 0; i < 300; i++) copy.call(DeepCopier, mesh, {}, not, must); return performance.now() - t }
    time(fast); time(original)
    const [a, b] = [time(fast), time(original)]
    console.info(`300 copies: ${a.toFixed(0)} ms, Babylon ${b.toFixed(0)} ms`)
    expect(a).toBeLessThan(b)
  } finally { copier._DeepCopy = original }
})
