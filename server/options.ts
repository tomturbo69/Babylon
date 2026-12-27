import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

export interface ServerOptions {
  /** Undefined: that of the project settings. */ port?: number
  bind: string
  room?: string
  password?: string
  /** Players at most, the server itself not counted. */ max?: number
  topology?: 'server' | 'peer'
  meta?: Record<string, unknown>
  relayOnly: boolean
  tls?: { cert: Buffer; key: Buffer }
  /** Folder with manifest.json, by default the one beside the program. */ game?: string
  help: boolean
}

export const DEFAULT_PORT = 7777
export const HELP = `Usage: node server.mjs [options]

  --port <number>       Port to listen on. Default: that of the project settings (${DEFAULT_PORT}). 0 takes any free one.
  --bind <address>      Address to listen on. Default: 0.0.0.0, which everyone who can reach this computer can connect to.
                        127.0.0.1 allows only programs on this computer.
  --room <name>         Name of the room. Default: a random code. Players need no name while there is only one room.
  --password <text>     Players must enter this. Better set as GAME_PASSWORD, because others on this computer can see command lines.
  --max <number>        Most players at the same time. Default: that of the project settings.
  --topology <kind>     "server": the server decides about everything. "peer": players decide about what is theirs.
  --meta <json>         Shown to players who look for a room, for example '{"name":"Friday night"}'.
  --relay-only          Only a meeting point where players open rooms of their own. Runs no game.
  --tls-cert <file>     Certificate and key as PEM files, for wss:// addresses. Web pages with https can connect to nothing else.
  --tls-key <file>
  --game <folder>       Folder with the data of the game. Default: "game" beside this program.
  --help                Shows this text.

Every option can also be set in the environment: GAME_PORT, GAME_BIND, GAME_ROOM, GAME_RELAY_ONLY=1 and so on. PORT works as well.
`

const FLAGS = {
  port: { type: 'string' }, bind: { type: 'string' }, room: { type: 'string' }, password: { type: 'string' }, max: { type: 'string' }, topology: { type: 'string' }, meta: { type: 'string' },
  'relay-only': { type: 'boolean' }, 'tls-cert': { type: 'string' }, 'tls-key': { type: 'string' }, game: { type: 'string' }, help: { type: 'boolean', short: 'h' },
} as const

/** Reads flags first, then the environment. Throws a plain sentence about what is wrong. */
export function readOptions(args: readonly string[], env: Record<string, string | undefined>): ServerOptions {
  const { values } = parseArgs({ args: [...args], options: FLAGS, strict: true, allowPositionals: false })
  const get = (name: Exclude<keyof typeof FLAGS, 'help' | 'relay-only'>) => values[name] ?? (env[`GAME_${name.toUpperCase().replace('-', '_')}`] || undefined)
  const whole = (name: 'port' | 'max', text: string | undefined, least: number, most: number) => {
    if (text === undefined) return undefined
    if (!/^\d+$/.test(text) || Number(text) < least || Number(text) > most) throw new Error(`--${name} must be a whole number from ${least} to ${most}, not "${text}".`)
    return Number(text)
  }
  const topology = get('topology'), meta = get('meta'), cert = get('tls-cert'), key = get('tls-key')
  if (topology !== undefined && topology !== 'server' && topology !== 'peer') throw new Error(`--topology must be "server" or "peer", not "${topology}".`)
  if (!cert !== !key) throw new Error('--tls-cert and --tls-key belong together.')
  return {
    port: whole('port', get('port') ?? (env.PORT || undefined), 0, 65535), bind: get('bind') ?? '0.0.0.0', room: get('room'), password: get('password'), max: whole('max', get('max'), 1, 1000),
    topology, meta: meta === undefined ? undefined : object(meta), relayOnly: values['relay-only'] ?? /^(1|true|yes)$/i.test(env.GAME_RELAY_ONLY ?? ''),
    tls: cert && key ? { cert: pem(cert), key: pem(key) } : undefined, game: get('game'), help: values.help ?? false,
  }
}
function object(text: string): Record<string, unknown> {
  let value: unknown
  try { value = JSON.parse(text) } catch { /* told below */ }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('--meta must be a JSON object, for example {"name":"Friday night"}.')
  // The relay would leave it out without a word.
  if (JSON.stringify(value).length > 2048) throw new Error('--meta is too long: 2048 characters at most.')
  return value as Record<string, unknown>
}
function pem(file: string): Buffer { try { return readFileSync(file) } catch (e) { throw new Error(`${file} cannot be read: ${(e as Error).message}`) } }
