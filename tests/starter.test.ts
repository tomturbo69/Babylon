import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { EntityDef, MaterialDef, PrefabDoc, ProjectSettings, SceneDoc } from '@studio/runtime/types'

const root = fileURLToPath(new URL('../starter', import.meta.url))
const files = readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => relative(root, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
const json = <T>(path: string): T => JSON.parse(readFileSync(join(root, path), 'utf8')) as T
const text = (path: string) => readFileSync(join(root, path), 'utf8')
const HEX = /^#[0-9a-f]{6}$/i

/** Every "Assets/..." string anywhere in a JSON value. */
function references(value: unknown): string[] {
  if (typeof value === 'string') return value.startsWith('Assets/') ? [value] : []
  if (value && typeof value === 'object') return Object.values(value).flatMap(references)
  return []
}
/** Inspector field names, as the Rust analyser sees them for these simple sources. */
const fieldsOf = (src: string) => [...text(src).matchAll(/^ {2}([a-z]\w*) = /gm)].map(match => match[1])

function checkMaterial(material: MaterialDef) {
  expect(material.color).toMatch(HEX)
  expect(material.emissive).toMatch(HEX)
  for (const value of [material.metallic, material.roughness, material.alpha, material.clearCoat ?? 0]) {
    expect(value).toBeGreaterThanOrEqual(0)
    expect(value).toBeLessThanOrEqual(1)
  }
  if (material.shader) {
    const declared = [...text(material.shader).matchAll(/^\/\/ @uniform \w+ (\w+)/gm)].map(match => match[1])
    expect(declared).toEqual(expect.arrayContaining(Object.keys(material.shaderParams ?? {})))
  }
}

function checkEntities(entities: EntityDef[]) {
  const byId = new Map(entities.map(entity => [entity.id, entity]))
  expect(byId.size).toBe(entities.length)
  for (const entity of entities) {
    const chain = new Set<string>()
    for (let current: EntityDef | undefined = entity; current; current = current.parent === null ? undefined : byId.get(current.parent)) {
      expect(chain.has(current.id), `parent cycle at ${entity.id}`).toBe(false)
      chain.add(current.id)
      if (current.parent !== null) expect(byId.has(current.parent), `${current.id} -> missing parent ${current.parent}`).toBe(true)
    }
    for (const vector of Object.values(entity.transform)) expect([vector.x, vector.y, vector.z].every(Number.isFinite)).toBe(true)
    const { material, physics, mesh, scripts } = entity.components
    if (typeof material === 'object') checkMaterial(material)
    if (physics) expect(mesh, `${entity.id} has physics but no mesh`).toBeDefined()
    for (const script of scripts ?? []) expect(fieldsOf(script.src)).toEqual(expect.arrayContaining(Object.keys(script.props ?? {})))
  }
}

describe('starter project', () => {
  it('has settings that point at an existing scene', () => {
    const settings = json<ProjectSettings>('project.studio.json')
    expect(settings.formatVersion).toBe(1)
    expect(files).toContain(settings.startScene)
  })

  it.each(files.filter(file => file.endsWith('.json')))('%s only references files that exist', file => {
    for (const path of references(json(file))) expect(existsSync(join(root, path)), `${file} -> ${path}`).toBe(true)
  })

  it.each(files.filter(file => file.endsWith('.scene.json')))('%s is a valid scene', file => {
    const scene = json<SceneDoc>(file)
    expect(scene.formatVersion).toBe(1)
    expect(scene.environment.clearColor).toMatch(HEX)
    checkEntities(scene.entities)
    expect(scene.entities.filter(entity => entity.components.camera?.main)).toHaveLength(1)
    expect(scene.entities.filter(entity => entity.tags?.includes('player'))).toHaveLength(1)
  })

  it.each(files.filter(file => file.endsWith('.prefab.json')))('%s is a valid prefab', file => {
    const prefab = json<PrefabDoc>(file)
    expect(prefab.formatVersion).toBe(1)
    checkEntities(prefab.entities)
    expect(prefab.entities.filter(entity => entity.parent === null)).toEqual([prefab.entities[0]])
  })

  it.each(files.filter(file => file.endsWith('.mat.json')))('%s is a valid material', file => checkMaterial(json<MaterialDef>(file)))
})
