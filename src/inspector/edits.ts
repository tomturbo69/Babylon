import type { EntityComponents, EntityDef, EnvironmentDef } from '@studio/runtime/types'
import { edit, editEnvironment, entity, sceneState } from '@/stores/scene'
import { gestureKey } from '@/components/inputs/gesture'

export function editEntities(label: string, ids: string[], key: string, fn: (e: EntityDef) => void) {
  edit(label, ids, () => { for (const id of ids) { const e = entity(id); if (e) fn(e) } }, gestureKey(`${key}:${ids.join(',')}`))
}
export function editComponent<K extends keyof EntityComponents>(id: string, name: K, key: string, fn: (c: NonNullable<EntityComponents[K]>) => void) {
  editEntities(`Edit ${name}`, [id], `${name}.${key}`, e => { const c = e.components[name]; if (c) fn(c as NonNullable<EntityComponents[K]>) })
}
export function setComponent<K extends keyof EntityComponents>(id: string, name: K, value: EntityComponents[K], label: string) {
  editEntities(label, [id], `component.${name}`, e => { if (value === undefined) delete e.components[name]; else e.components[name] = value })
}
export function editEnv(key: string, fn: (env: EnvironmentDef) => void) {
  editEnvironment('Edit environment', () => { if (sceneState.doc) fn(sceneState.doc.environment) }, gestureKey(`env.${key}`))
}
/** Assigns a value, or removes the optional key when the value is empty, so files stay minimal. */
export function setOptional<T extends object, K extends keyof T>(target: T, key: K, value: T[K]) {
  if (value === '' || value === undefined) delete target[key]; else target[key] = value
}
export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
