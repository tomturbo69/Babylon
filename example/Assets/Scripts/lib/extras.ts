import type Npc from '../Npc'
import type Vehicle from '../Vehicle'
import { Failed, type Job, type Spot } from './job'
import { AIRFIELD, LAND, blockCenter, roadLine } from './layout'
import { G } from './state'
import { town } from './town'
import { flatDistance, pick, rand } from './util'
import type { WeaponId } from './weapons'

/** Something to do besides the story, as often as you like. */
export interface Extra { title: string; about: string; at: Spot; reward: number; /** Only starts at the wheel of this. */ needs?: 'car' | 'heli' | 'boat'; run(job: Job): Promise<void> }

const cross = (i: number, j: number): Spot => ({ x: roadLine(i), z: roadLine(j) })

export const rampage = (at: Spot, weapon: WeaponId, rounds: number): Extra => ({
  title: 'Rampage', about: "Salazar's men, and not much time", at, reward: 1500,
  async run(job) {
    G.player!.give(weapon, rounds)
    await job.kill(job.crew(8, at, 24, ['pistol', 'smg', 'pistol', 'shotgun'], true), 'Take them all out', { seconds: 80 })
  },
})

export const NEON_EXTRAS: readonly Extra[] = [
  rampage({ x: blockCenter(1) - 35, z: blockCenter(4) }, 'smg', 240),
  rampage({ x: blockCenter(5), z: blockCenter(5) - 35 }, 'rifle', 180),
  {
    title: 'Bare Knuckles', about: 'Three rounds down at the docks, fists and feet only', at: { x: 278, z: -82 }, reward: 2500,
    async run(job) {
      const player = G.player!, ring = { x: 278, z: -82 }
      player.equip('fists')
      job.each(() => {
        if (player.weapon !== 'fists') job.fail('No weapons. That was the rule.')
        else if (flatDistance(player.position, ring as never) > 32) job.fail('You ran away.')
      })
      job.chat(['Bookie', 'Left button punches, right button kicks, Q covers up. No guns. Three rounds.'])
      for (const [round, count, health] of [[1, 1, 90], [2, 2, 100], [3, 3, 120]] as const) {
        const list = job.crew(count, { x: ring.x, z: ring.z - 5 }, 2, ['fists'], true)
        for (const n of list) { n.health = n.full = health }
        await job.kill(list, `Round ${round} of 3`)
        if (round < 3) { player.health = Math.min(100, player.health + 35); await job.pause(2.5) }
      }
    },
  },
  {
    title: 'Bay Loop', about: 'Once round the city against the clock', at: { x: roadLine(4) + 4, z: roadLine(1) + 22 }, reward: 1200, needs: 'car',
    async run(job) {
      const car = G.player!.car!
      await job.course([cross(4, 2), cross(4, 4), cross(5, 4), cross(5, 6), cross(3, 6), cross(1, 6), cross(1, 4), cross(1, 2), cross(2, 1), cross(4, 1)], 'Race round the bay', { seconds: 80, radius: 9, car, late: 'Too slow.' })
    },
  },
  {
    title: 'Sky Tour', about: 'Fly through the rings between the towers', at: { x: AIRFIELD.x + 42, z: -105 }, reward: 2500, needs: 'heli',
    async run(job) {
      const over = (i: number, j: number, y: number): Spot => ({ ...cross(i, j), y })
      await job.course([
        { x: AIRFIELD.x + 85, z: -130, y: 24 }, over(1, 2, 34), over(2, 2, 42), over(3, 2, 46), over(3, 4, 50), over(3, 5, 44), over(5, 5, 38), over(5, 3, 34), over(5, 1, 30),
        { x: 100, z: -LAND - 20, y: 18 }, { x: -120, z: -LAND - 20, y: 16 }, { x: -LAND + 20, z: -230, y: 26 }, { x: AIRFIELD.x + 60, z: -100, y: 16 },
      ], 'Follow the rings', { seconds: 150, radius: 10, car: G.player!.car!, late: 'The tourists fell asleep.' })
    },
  },
  {
    title: 'Buoy Run', about: 'Out to sea and back against the clock', at: { x: 0, z: -LAND - 62 }, reward: 2000, needs: 'boat',
    async run(job) {
      const s = -LAND
      await job.course([{ x: 130, z: s - 60 }, { x: 270, z: s - 40 }, { x: LAND + 40, z: s - 40 }, { x: LAND + 60, z: -230 }, { x: LAND + 50, z: -60 }, { x: LAND + 190, z: -40 }, { x: LAND + 200, z: -260 }, { x: LAND + 80, z: s - 130 }, { x: 240, z: s - 200 }, { x: 60, z: s - 210 }, { x: -60, z: s - 110 }, { x: 0, z: s - 50 }],
        'Round the buoys', { seconds: 100, radius: 13, car: G.player!.car!, late: 'Too slow.' })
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
      const { net } = town(), q = net.random(p, far, l => l.y < 0.5 && l.lane.street.kind > 0 && l.lane.street.kind < 5 && !l.lane.street.quiet)
      if (!q || Math.hypot(q.x - p.x, q.z - p.z) < near) continue
      const s = net.beside(q, net.hand * (q.lane.street.width / 2 + 1.2))
      return { x: s.x, z: s.z }
    }
    return town().places.club
  }
  for (;;) {
    const from = somewhere(40, 170), [guest] = job.crew(1, from, 0, ['fists'], false, 'citizen', 'citizen')
    if (!guest) throw new Failed('Nobody wants a ride right now.')
    waiting = guest
    await job.go(from, 'Pick up the passenger', { car: taxi, radius: 7 })
    waiting = null
    guest.remove()
    const to = somewhere(160, town().bangkok ? 900 : 520), far = flatDistance(from as never, to as never), limit = 18 + far / 9
    job.chat(['Passenger', pick(town().bangkok ? ['Sathorn, please. Use the meter.', 'Soi 22. No expressway, it costs extra.', 'Hurry, I am late for the train.', 'My office is by the river. Go by Surawong, Silom is stuck.', 'You drive like my brother. He has no licence.'] : ['The other side of town, and make it quick.', 'Do you know the way? Good. Drive.', 'My wife thinks I am at the office. Hurry.', 'Turn the radio up, would you?', 'Is that a bullet hole in the door?'])])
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
