import type { NetLaunch } from './session'
import { hasTransport } from './transport'

/** What a program that runs the game can do and a web page cannot: let others in the local network connect to this computer. */
export interface NetProgram {
  /** Opens a server that players can meet on, or returns the one that is open already. `addresses`: where others reach it, best guess first. */
  openServer(port: number): Promise<{ url: string; addresses: string[] }>
  closeServer(): void
}

/**
 * Reads how to start from the address of the page, `?net=host|server|join&url=…&room=…&name=…&topology=server|peer&password=…&own=1`. The
 * desktop build turns its command line into the same.
 */
export function parseLaunch(query: string | URLSearchParams): NetLaunch | null {
  const q = new URLSearchParams(query), net = q.get('net'), get = (key: string) => q.get(key) || undefined
  if (net !== 'host' && net !== 'server' && net !== 'join') return null
  const topology = q.get('topology'), name = get('name')
  return { role: net === 'join' ? 'client' : net, url: get('url'), room: get('room'), password: get('password'), topology: topology === 'server' || topology === 'peer' ? topology : undefined, info: name ? { name } : undefined, own: q.get('own') === '1' || undefined }
}

/** Makes a full address of what people type: `192.168.0.5`, `play.example.com:7000`, `wss://…`. */
export function serverUrl(address: string, port: number): string {
  const a = address.trim()
  if (!a || /^(local|wss?):/i.test(a) || hasTransport(a)) return a
  const bare = a.replace(/^https?:\/\//i, '').replace(/\/+$/, ''), secure = /^https:/i.test(a)
  return `${secure ? 'wss' : 'ws'}://${bare}${secure || /:\d+$/.test(bare) || bare.includes('/') ? '' : `:${port}`}`
}
