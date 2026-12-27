import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { Relay } from '@studio/runtime/net/relay'
import WebSocket from 'ws'
import { FetchRequest, fileFetch } from './files'
import { openGate } from './gate'
import { createLog } from './log'
import { readOptions } from './options'
import { anything } from './standins'
import { startTicker } from './ticker'

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

describe('options', () => {
  it('come from flags, then from the environment', () => {
    expect(readOptions([], {})).toMatchObject({ bind: '0.0.0.0', relayOnly: false, port: undefined, max: undefined })
    expect(readOptions(['--port', '0', '--relay-only', '--meta', '{"a":1}'], { GAME_PORT: '5', GAME_BIND: '127.0.0.1', GAME_PASSWORD: 'x' })).toMatchObject({ port: 0, bind: '127.0.0.1', password: 'x', relayOnly: true, meta: { a: 1 } })
    expect(readOptions([], { PORT: '8080', GAME_RELAY_ONLY: '1', GAME_TOPOLOGY: 'peer' })).toMatchObject({ port: 8080, relayOnly: true, topology: 'peer' })
  })
  it('say what is wrong', () => {
    for (const [args, why] of [[['--port', '70000'], '--port'], [['--port', 'x'], '--port'], [['--max', '0'], '--max'], [['--meta', '[]'], '--meta'], [['--topology', 'ring'], '--topology'], [['--tls-cert', 'a'], 'belong together'], [['--tls-cert', 'none', '--tls-key', 'none'], 'cannot be read'], [['--wrong'], '--wrong']] as const) expect(() => readOptions(args, {}), args.join(' ')).toThrow(why)
  })
})

it('gives out files of the game and nothing else', async () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-files-')), game = join(root, 'game'), base = pathToFileURL(`${game}/`).href
  try {
    mkdirSync(join(game, 'Assets'), { recursive: true })
    writeFileSync(join(game, 'Assets/a b.json'), '{"a":1}')
    writeFileSync(join(root, 'secret.txt'), 'x')
    const web: string[] = [], get = fileFetch(game, base, async input => { web.push(String(input)); return new Response('web') })
    expect(await (await get(`${base}Assets/a%20b.json?v=1`)).json()).toEqual({ a: 1 })
    expect(await (await get('Assets/a%20b.json')).json()).toEqual({ a: 1 })
    expect((await get(`${base}../secret.txt`)).status).toBe(403)
    expect((await get(`${base}..%2fsecret.txt`)).ok).toBe(false)
    expect((await get(`${base}Assets/none.json`)).status).toBe(404)
    expect((await get(`${base}Assets`)).status).toBe(404)
    const picture = await get(`${base}Assets/none.png`)
    expect([picture.status, (await picture.arrayBuffer()).byteLength]).toEqual([200, 0])
    await get('https://example.com/x')
    expect(web).toEqual(['https://example.com/x'])

    const before = globalThis.fetch
    globalThis.fetch = get
    try {
      const load = (path: string) => new Promise<FetchRequest>(done => { const r = new FetchRequest(); r.responseType = 'arraybuffer'; r.open('GET', base + path); r.addEventListener('loadend', () => done(r)); r.send() })
      const there = await load('Assets/a%20b.json'), gone = await load('Assets/none.glb')
      expect([there.readyState, there.status, (there.response as ArrayBuffer).byteLength, there.getResponseHeader('content-type')]).toEqual([4, 200, 7, 'application/json'])
      expect(gone.status).toBe(404)
    } finally { globalThis.fetch = before }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('keeps its pace over time', async () => {
  let steps = 0, late = 0
  const start = performance.now(), stop = startTicker(() => { steps++; if (steps === 30) { const until = performance.now() + 100; while (performance.now() < until) { /* a slow step */ } } }, () => { late++ })
  await wait(1500)
  stop()
  const expected = (performance.now() - start) * 0.06, had = steps
  expect(Math.abs(steps - expected)).toBeLessThan(3)
  expect(late).toBe(0)
  await wait(50)
  expect(steps).toBe(had)
})

it('does not repeat itself in the log and lets nobody forge lines', () => {
  const lines: string[] = []
  let now = 0
  const log = createLog((_, line) => lines.push(line), () => now)
  for (let i = 0; i < 5; i++) log('error', 'broken')
  now = 11_000
  log('error', 'broken')
  log('info', 'a\x1b[2J\r\nb')
  expect(lines).toHaveLength(3)
  expect(lines[1]).toContain('(and 4 more times before)')
  expect(lines[2]).not.toMatch(/[\x1b\r]/)
  expect(lines[2]!.split('\n')[1]).toBe('    b')
  for (let i = 0; i < 500; i++) log('info', `n${i}`)
  expect(lines.length).toBeLessThan(60)
})

it('stands in for things of the browser without end', async () => {
  const a = anything({ known: 5 })
  a.gain.value = 0.5
  expect([a.known, a.gain.value, Number(a.x.y()), `${a.z}`, [...a.list], a.length]).toEqual([5, 0.5, 0, '', [], 0])
  expect(await a).toBe(a)
  new a.Panner(1).connect(a)
})

describe('gate', () => {
  const options = { port: 0, bind: '127.0.0.1', greeting: 'Hello', rate: 1e6, burst: 1000, most: 3 }
  const dial = (port: number) => { const ws = new WebSocket(`ws://127.0.0.1:${port}`), got: string[] = [], over = new Promise<string>(r => ws.on('close', (code, why) => r(`${code} ${why}`))); ws.on('message', d => got.push(String(d))); ws.on('error', () => {}); return { ws, got, over, open: new Promise(r => ws.on('open', r)) } }

  it('answers browsers and players, reports a port in use, and closes', async () => {
    const log: string[] = [], gate = await openGate(new Relay(), { ...options, joined: (r, id) => log.push(`+${r}${id}`), left: (r, id) => log.push(`-${r}${id}`) })
    expect(await (await fetch(`http://127.0.0.1:${gate.port}/`)).text()).toBe('Hello\n')
    await expect(openGate(new Relay(), { ...options, port: gate.port })).rejects.toThrow('already in use')
    const a = dial(gate.port)
    await a.open
    a.ws.send(JSON.stringify({ t: 'join', v: 1, app: 'x', room: 'R', create: true, max: 4 }))
    await wait(100)
    expect(JSON.parse(a.got[0]!)).toMatchObject({ t: 'welcome', id: 1, room: 'R' })
    a.ws.close()
    await a.over; await wait(50)
    expect(log).toEqual(['+R1', '-R1'])
    const b = dial(gate.port)
    await b.open
    await gate.close()
    expect(await b.over).toBe('1001 closed')
  })
  it('turns away floods, crowds and those who never enter a room', async () => {
    const gate = await openGate(new Relay(), { ...options, rate: 10, patience: 1 })
    try {
      const flood = dial(gate.port)
      await flood.open
      for (let i = 0; i < 3; i++) flood.ws.send('x'.repeat(900))
      expect((await flood.over).startsWith('4000')).toBe(true)
      const crowd = [dial(gate.port), dial(gate.port), dial(gate.port)]
      await Promise.all(crowd.map(c => c.open))
      // Players come in even if somebody occupies every place without entering a room.
      const real = dial(gate.port), enter = (o: object) => JSON.stringify({ t: 'join', v: 1, app: 'x', room: 'R', ...o })
      await real.open
      expect((await crowd[0]!.over).startsWith('1006')).toBe(true)
      real.ws.send(enter({ create: true }))
      const others = [dial(gate.port), dial(gate.port)]
      await Promise.all(others.map(o => o.open))
      for (const o of others) o.ws.send(enter({}))
      await wait(100)
      expect(real.ws.readyState).toBe(WebSocket.OPEN)
      // Only those in a room are left: now it really is full.
      expect(await dial(gate.port).over).toBe('1013 full')
      for (const o of others) { o.ws.close(); await o.over }
      const idle = dial(gate.port)
      expect(await idle.over).toBe('4000 timeout')
      expect(JSON.parse(idle.got[0]!)).toMatchObject({ t: 'error', code: 'timeout' })
    } finally { await gate.close() }
  })
})
