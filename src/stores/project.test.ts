import { expect, it, vi } from 'vitest'

const disk = vi.hoisted(() => ({ files: [] as object[] }))
vi.mock('@/lib/backend', () => ({ backend: { list: async () => disk.files.map(f => ({ ...f })), onFilesChanged: async () => () => {}, projectOpen: async () => ({ root: 'C:/Game', settings: {}, files: disk.files, assetOrigin: 'project://localhost/' }) } }))

const { assetUrl, catchUp, openProject } = await import('./project')
const file = (modified: number, size = 10) => ({ path: 'Assets/A.ts', name: 'A.ts', isDir: false, size, modified, assetType: 'script' })

it('gives a file changed a moment ago a new address before the watcher reports it, and leaves the others alone', async () => {
  disk.files = [file(1)]
  await openProject('C:/Game')
  const first = assetUrl('Assets/A.ts')
  await catchUp()
  expect(assetUrl('Assets/A.ts')).toBe(first)
  disk.files = [file(2)]
  await catchUp()
  const second = assetUrl('Assets/A.ts')
  expect(second).not.toBe(first)
  await catchUp()
  expect(assetUrl('Assets/A.ts')).toBe(second)
})
