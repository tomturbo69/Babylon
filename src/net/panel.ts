/** The state of the Network panel, read from the running game. */
import { shallowRef, watch } from 'vue'
import type { NetRole, NetSession } from '@studio/runtime'
import { sceneState } from '@/stores/scene'
import type { EditorTool } from '@/windows/registry'
import { MOST_PLAYERS, party, simulate, type MainRole } from './party'
import type { BadConnection } from './share'

const MOST_ROWS = 200, MOST_SAMPLES = 60
export interface NetworkSample { in: number; out: number }
export interface NetworkInfo {
  role: NetRole; room: string; topology: 'server' | 'peer'
  /** Where others can join. */ addresses: string[]
  players: { id: number; name: string; /** Milliseconds; null = this player. */ ping: number | null; direct: boolean; isHost: boolean }[]
  stats: { in: number; out: number; messagesIn: number; messagesOut: number; /** Percent. */ loss: number }
  objects: { id: number; name: string; owner: string; authority: 'owner' | 'server'; mine: boolean }[]
  /** All of them, listed or not. */ objectCount: number
}
export interface NetworkPanelState { playing: boolean; net: NetworkInfo | null; history: NetworkSample[]; simulate: BadConnection; players: number; role: MainRole }

/** What the panel shows of a session. `address`: the relay of a test with several players. */
export function describeSession(net: NetSession, address = ''): NetworkInfo {
  const { stats } = net, name = (id: number): string => { const n = net.players.get(id)?.info.name; return typeof n === 'string' && n ? n : id === net.hostId ? 'Server' : `Player ${id}` }
  const list = net.addresses.length ? net.addresses : address ? [address] : []
  return {
    role: net.role, room: net.room, topology: net.topology, addresses: [...list],
    players: [...net.players.values()].map(p => ({ id: p.id, name: name(p.id), ping: p.isLocal ? null : Math.round(p.rtt * 1000), direct: net.isDirect(p.id), isHost: p.isHost })),
    stats: { in: Math.round(stats.in), out: Math.round(stats.out), messagesIn: Math.round(stats.messagesIn), messagesOut: Math.round(stats.messagesOut), loss: Math.round(stats.loss * 1000) / 10 },
    objects: [...net.objects.values()].slice(0, MOST_ROWS).map(o => ({ id: o.id, name: o.entity?.name ?? (o.kind.split('/').pop() || 'Object'), owner: name(o.owner || net.hostId), authority: o.options.authority, mine: o.isMine })),
    objectCount: net.objects.size,
  }
}

const info = shallowRef<NetworkInfo | null>(null)
const history = shallowRef<NetworkSample[]>([])
/** Follows the session of a running game. Returns a function that ends it. */
export function watchSession(net: NetSession, address: string): () => void {
  const connection = watch(simulate, () => { Object.assign(net.simulate, simulate) }, { immediate: true })
  history.value = []
  const read = (): void => {
    info.value = net.online ? describeSession(net, address) : null
    if (info.value) history.value = [...history.value.slice(1 - MOST_SAMPLES), { in: info.value.stats.in, out: info.value.stats.out }]
  }
  read()
  const timer = setInterval(read, 1000), off = [net.on('connected', read), net.on('disconnected', read)]
  return () => { clearInterval(timer); connection(); for (const fn of off) fn(); info.value = null; history.value = [] }
}

const within = (v: unknown, most: number): number => Math.min(most, Math.max(0, Number(v) || 0))
export const networkPanel: EditorTool<NetworkPanelState> = {
  id: 'network', title: 'Network', icon: 'fa-solid fa-tower-broadcast text-indigo-400', width: 440, height: 760,
  state: () => ({ playing: sceneState.playState !== 'stopped', net: info.value, history: history.value, simulate: { ...simulate }, players: party.players, role: party.role }),
  actions: {
    simulate: (v: Partial<BadConnection>) => { for (const [key, most] of [['latency', 2], ['jitter', 2], ['loss', 1]] as const) if (v[key] !== undefined) simulate[key] = within(v[key], most) },
    players: (n: number) => { party.players = Math.min(MOST_PLAYERS, Math.max(1, Math.round(n) || 1)) },
    role: (role: MainRole) => { party.role = role === 'server' ? 'server' : 'host' },
  },
}
