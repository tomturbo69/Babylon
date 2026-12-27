// Builds everything the exporter needs into dist-player/: both players, the dedicated server, lean-names.json and the script typings.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import serverConfig from '../server/vite.config.ts'
import { playerConfig } from './vite.config.ts'
import { writeTypes } from './types.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const inline = { configFile: false, logLevel: 'warn' }
await Promise.all([...['lean', 'full'].map(playerConfig), serverConfig].map(config => build({ ...config, ...inline })))

const source = readFileSync(`${root}/packages/runtime/src/babylon-lean.ts`, 'utf8')
const names = [...source.slice(source.indexOf('export const leanBabylon')).matchAll(/^ {2}(.+),$/gm)].flatMap(m => m[1].split(/,\s*/)).sort()
if (names.length < 50 || names.some(n => !/^\w+$/.test(n))) throw new Error('Could not read the names in babylon-lean.ts')
writeFileSync(`${root}/dist-player/lean-names.json`, JSON.stringify(names))
writeTypes(root, `${root}/dist-player/types`)
console.log(`Player built: lean, full, server, ${names.length} lean names, typings`)
