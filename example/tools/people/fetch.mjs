// node fetch.mjs <rocketbox folder>   The Rocketbox avatars that thai_looks.py names: <folder>/<Name>/<Name>.fbx and its textures (about 60 MB each).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const out = process.argv[2], repo = 'microsoft/Microsoft-Rocketbox', looks = readFileSync(new URL('thai_looks.py', import.meta.url), 'utf8')
const names = new Set(looks.match(/\b(?:Business|Female|Male|Military|Police|Sports)_(?:Male|Female|Adult|Party)_\d\d\b/g))
const { tree } = await (await fetch(`https://api.github.com/repos/${repo}/git/trees/master?recursive=1`)).json()
for (const { path } of tree) {
  const m = /^Assets\/Avatars\/\w+\/(\w+)\/(?:Export|Textures)\/([\w.]+)$/.exec(path)
  if (!m || !names.has(m[1]) || !(m[2] === m[1] + '.fbx' || /(_color|_color_acu|(body|head)_normal)\.tga$/.test(m[2]))) continue
  const file = `${out}/${m[1]}/${m[2].replace('_acu', '')}`; if (existsSync(file)) continue
  const r = await fetch(`https://raw.githubusercontent.com/${repo}/master/${path}`); if (!r.ok) throw Error(`${r.status} ${path}`)
  mkdirSync(`${out}/${m[1]}`, { recursive: true }); writeFileSync(file, Buffer.from(await r.arrayBuffer())); console.log(file)
}
