import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
vi.mock('./lifecycle', () => ({}))
import { templateKind } from './templateImport'

const text = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8')
it('tells the original exports from native files', () => {
  expect(templateKind(text('tests/fixtures/template-export.babylonproject.json'))).toBe('project')
  expect(templateKind(text('tests/fixtures/template-export.scene.json'))).toBe('scene')
  expect(templateKind(text('starter/Assets/Scenes/Main.scene.json'))).toBeNull()
  for (const other of ['', '{', 'null', '[]', '{"formatVersion":1,"entities":[]}', '{"format":"babylon-unity-studio-project"}']) expect(templateKind(other)).toBeNull()
})
