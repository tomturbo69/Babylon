import type Npc from '../Npc'
import type Vehicle from '../Vehicle'
import { Failed, type Job, type Spot } from './job'
import { BLOCKS, PLACES, blockCenter, roadLine } from './layout'
import { G } from './state'
import { flatDistance, pick, rand } from './util'
import type { WeaponId } from './weapons'

/** Something to do besides the story, as often as you like. */
export interface Extra { title: string; about: string; at: Spot; reward: number; /** Only starts at the wheel. */ driving?: boolean; run(job: Job): Promise<void> }

const kerb = (i: number, j: number, side: number): Spot => ({ x: blockCenter(i) + (side < 2 ? (side ? 35 : -35) : 0), z: blockCenter(j) + (side < 2 ? 0 : side === 2 ? 35 : -35) })
const cross = (i: number, j: number): Spot => ({ x: roadLine(i), z: roadLine(j) })

const rampage = (at: Spot, weapon: WeaponId, rounds: number): Extra => ({
  title: 'Rampage', about: "Salazar's men, and not much time", at, reward: 1500,
  async run(job) {
    G.player!.give(weapon, rounds)
    await job.kill(job.crew(8, at, 24, ['pistol', 'smg', 'pistol', 'shotgun'], true), 'Take them all out', { seconds: 80 })
  },
})

export const EXTRAS: readonly Extra[] = [
  rampage({ x: blockCenter(1) - 35, z: blockCenter(4) }, 'smg', 240),
  rampage({ x: blockCenter(5), z: blockCenter(5) - 35 }, 'rifle', 180),
  {
    title: 'Bay Loop', about: 'Once round the city against the clock', at: { x: roadLine(4) + 4, z: roadLine(1) + 22 }, reward: 1200, driving: true,
    async run(job) {
      const car = G.player!.car!
      await job.course([cross(4, 2), cross(4, 4), cross(5, 4), cross(5, 6), cross(3, 6), cross(1, 6), cross(1, 4), cross(1, 2), cross(2, 1), cross(4, 1)], 'Race round the bay', { seconds: 80, radius: 9, car, late: 'Too slow.' })
    },
  },
]

/** Fares until the driver has had enough and gets out. Every ride is paid at once. */
export async function driveTaxi(job: Job, taxi: Vehicle): Promise<void> {
  let away = 0, total = 0, rides = 0, clock = 0, waiting: Npc | null = null
  job.each(() => {
    const dt = G.camera?.time.delta ?? 0.016
    clock += dt
    away = G.player!.car === taxi ? 0 : away + dt
    if (waiting?.down) { job.fail('Your passenger did not make it.'); return }
    if (away > 5) { if (rides) G.hud?.toast(`End of the shift: ${rides} ${rides === 1 ? 'fare' : 'fares'}, $${total}.`); job.fail('') }
  })
  const somewhere = (near: number, far: number): Spot => {
    const p = taxi.node.position
    for (let k = 0; k < 60; k++) {
      const s = kerb(Math.floor(rand(0, BLOCKS)), Math.floor(rand(0, BLOCKS)), Math.floor(rand(0, 4))), d = flatDistance(p, s as never)
      if (d > near && d < far) return s
    }
    return PLACES.club
  }
  for (;;) {
    const from = somewhere(40, 170), [guest] = job.crew(1, from, 0, ['fists'], false, 'citizen', 'citizen')
    if (!guest) throw new Failed('Nobody wants a ride right now.')
    waiting = guest
    await job.go(from, 'Pick up the passenger', { car: taxi, radius: 7 })
    waiting = null
    guest.remove()
    const to = somewhere(160, 520), far = flatDistance(from as never, to as never), limit = 18 + far / 9
    job.chat(['Passenger', pick(['The other side of town, and make it quick.', 'Do you know the way? Good. Drive.', 'My wife thinks I am at the office. Hurry.', 'Turn the radio up, would you?', 'Is that a bullet hole in the door?'])])
    const start = clock
    await job.go(to, 'Drive the passenger there', { car: taxi, radius: 7, seconds: limit, late: 'The passenger got out without paying.' })
    const left = Math.max(0, limit - (clock - start)), fare = Math.round(35 + far * 0.35 + left * 2 + Math.min(rides, 10) * 10)
    rides++
    total += fare
    G.player!.pay(fare)
    G.hud?.toast(`Fare $${fare}. ${rides} ${rides === 1 ? 'ride' : 'rides'}, $${total} in all.`)
    guest.spawn('citizen', to.x, 0.2, to.z)
  }
}
