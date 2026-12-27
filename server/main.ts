// The dedicated server: runs a built game without a screen, or only brings players together. `node server.mjs --help`
import { networkInterfaces } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Relay } from '@studio/runtime/net/relay'
import type { Running } from './game'
import { openGate } from './gate'
import { createLog } from './log'
import { DEFAULT_PORT, HELP, readOptions, type ServerOptions } from './options'

const log = createLog()
let running: Running | null = null, leaving = false

async function stop(why: string): Promise<void> {
  if (leaving) return
  leaving = true
  log('info', `${why} Stopping.`)
  // Whatever hangs, the program ends.
  setTimeout(() => process.exit(0), 4000).unref()
  try { await running?.stop() } catch (e) { log('error', String(e)) }
  process.exit(0)
}

async function relayOnly(o: ServerOptions): Promise<Running> {
  const relay = new Relay(o.max ? { members: o.max } : {}), { rate, burst } = relay.limits
  const gate = await openGate(relay, {
    port: o.port ?? DEFAULT_PORT, bind: o.bind, tls: o.tls, greeting: 'Players of a game meet here. Join from within the game.', rate, burst, most: 10_000,
    joined: (room, id) => log('info', `Player ${id} has entered room ${room}. Rooms: ${relay.stats.rooms}`), left: (room, id) => log('info', `Player ${id} has left room ${room}. Rooms: ${relay.stats.rooms}`),
  })
  return { gate, name: 'Meeting point', about: ['Players open rooms of their own; no game runs here'], stop: () => gate.close() }
}

/** Where others reach this computer. */
function addresses(bind: string): string[] {
  if (bind !== '0.0.0.0' && bind !== '::') return [bind]
  return Object.values(networkInterfaces()).flatMap(list => list ?? []).filter(a => !a.internal && a.family === 'IPv4').map(a => a.address)
}

async function main(): Promise<void> {
  if (Number(process.versions.node.split('.')[0]) < 20) throw new Error(`Node.js 20 or newer is needed; this is ${process.versions.node}.`)
  const o = readOptions(process.argv.slice(2), process.env)
  if (o.help) { process.stdout.write(HELP); process.exit(0) }

  // A mistake in a script, or a promise that nobody waits for, must not throw out all players.
  process.on('uncaughtException', e => log('error', `Unexpected: ${e instanceof Error ? e.stack ?? e.message : String(e)}`))
  process.on('unhandledRejection', e => log('error', `Unexpected: ${e instanceof Error ? e.stack ?? e.message : String(e)}`))
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) process.on(signal, () => void stop(`Received ${signal}.`))
  // Windows cannot send signals to programs; process managers send this message instead.
  process.on('message', m => { if (m === 'shutdown') void stop('Asked to stop.') })

  running = o.relayOnly ? await relayOnly(o) : await (await import('./game')).runGame(o, resolve(o.game ?? fileURLToPath(new URL('game', import.meta.url))), log, () => void stop('The game wants to end.'))
  const { gate: { port }, name, about } = running, scheme = o.tls ? 'wss' : 'ws'
  log('info', [`${name} is ready. Listening on ${o.bind}:${port}`, ...about, ...addresses(o.bind).map(a => `Players join ${scheme}://${a.includes(':') ? `[${a}]` : a}:${port}`), ...(o.bind === '0.0.0.0' || o.bind === '::' ? ['Everyone who can reach this computer can connect. --bind 127.0.0.1 changes that.'] : [])].join('\n'))
}

main().catch(e => { log('error', `The server could not start: ${e instanceof Error ? e.message : String(e)}`); process.exit(1) })
