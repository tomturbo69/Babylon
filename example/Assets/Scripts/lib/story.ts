import { MeshBuilder } from '@babylonjs/core'
import type Aircraft from '../Aircraft'
import type Vehicle from '../Vehicle'
import type { Job, Line, Spot } from './job'
import { blip } from './job'
import { AIRFIELD, LAND, PLACES, SEA, blockCenter, roadLine } from './layout'
import { G } from './state'
import { flatDistance } from './util'

export interface Mission { title: string; /** Where it starts, and who waits there. */ at: Spot; giver: 'Carmen' | 'Duke'; reward: number; run(job: Job): Promise<void> }

const block = (i: number, j: number, dx = 0, dz = 0): Spot => ({ x: blockCenter(i) + dx, z: blockCenter(j) + dz })
const cross = (i: number, j: number): Spot => ({ x: roadLine(i), z: roadLine(j) })
const C = (text: string): Line => ['Carmen', text], D = (text: string): Line => ['Duke', text], R = (text: string): Line => ['Rico', text], V = (text: string): Line => ['Salazar', text]
const { club, airport, base, bank, garage, marina, start } = PLACES
const EAST = Math.PI / 2, WEST = -EAST

/**
 * Neon Bay, 1980. Rico comes home after eight years inside. Victor Salazar owns the docks, the airstrip and half the police,
 * and he is the one who put Rico there.
 */
export const STORY: readonly Mission[] = [
  {
    title: 'Home Again', at: { x: start.x + 6, z: start.z }, giver: 'Carmen', reward: 300,
    async run(job) {
      const car = job.standing('Spider', start)
      job.chat(C('Rico? Eight years, and they let you out in that suit.'), R('It still fits. Where are you?'), C('At the Moonlight. I left you a car on Ocean Drive. Bring it back in one piece.'))
      await job.enter(car, 'Get into the convertible')
      job.chat(C('A lot has changed. Victor Salazar owns the docks now. And most of the cops.'), R('Victor. He was the one who talked.'), C('Everyone knows. Nobody says it.'))
      await job.go(club, 'Drive to the Moonlight Club', { car })
      await job.talk(C('Welcome home. There is a gun in the glove box. You will need it.'))
      G.player!.give('smg', 90)
    },
  },
  {
    title: 'Fast Company', at: club, giver: 'Carmen', reward: 900,
    async run(job) {
      const at = block(3, 3, 10, -39.4), car = await job.car('Stiletto', at, EAST, '#e2b007')
      job.guard(job.crew(4, block(3, 3, 9, -34), 4, ['pistol', 'pistol', 'smg']))
      job.chat(C('Salazar bought himself a Stiletto. Yellow. He parks it at the Bayside park to be seen.'), R('Then let him be seen walking.'))
      await job.enter(car, 'Steal the yellow Stiletto by the park')
      G.wanted?.raise(2)
      job.chat(C('He called his friends at the station. Lose them, then take it to the garage.'))
      await job.go(garage, 'Take the Stiletto to the respray garage', { car, calm: true, radius: 6 })
      await job.talk(C('White suits you better than yellow anyway. Come and see me.'))
    },
  },
  {
    title: 'Dock Work', at: club, giver: 'Carmen', reward: 1400,
    async run(job) {
      const yard = block(6, 5, -14, -19), crew = job.crew(8, yard, 12, ['pistol', 'smg', 'pistol', 'shotgun'])
      job.guard(crew, 32)
      G.player!.give('shotgun', 24)
      job.chat(C('Everything Salazar sells comes in at the docks. His bookkeeper writes it all down.'), C('I want that ledger. His people will not want you to have it.'))
      await job.go(yard, 'Go to the docks', { radius: 48, stop: false })
      await job.kill(crew, "Clear out Salazar's crew")
      await job.go(yard, 'Take the ledger', { radius: 2.5, onFoot: true })
      G.wanted?.raise(1)
      job.chat(R('Got it. There are names in here, Carmen. Judges.'), C('Then drive carefully.'))
      await job.go(club, 'Bring the ledger to Carmen', { calm: true })
    },
  },
  {
    title: 'Ocean Drive Sprint', at: club, giver: 'Carmen', reward: 1800,
    async run(job) {
      const car = await job.car('Muscle', { x: club.x + 8, z: club.z - 5.6 }, EAST, '#101114')
      job.chat(C('Friday nights they race down Ocean Drive. The winner gets a word with Salazar’s driver.'), C('The Bandera outside has a new engine. Do not tell me what it cost.'))
      await job.enter(car, 'Get into the Bandera')
      await job.course([cross(3, 1), cross(5, 1), cross(6, 0), cross(4, 0), cross(1, 0), cross(1, 2), cross(3, 2), cross(3, 5), cross(5, 5), cross(6, 3), cross(6, 1), cross(3, 1)], 'Reach the checkpoints', { seconds: 125, radius: 9, car, late: 'Too slow. The race is lost.' })
      await job.talk(R('Tell me about the Thursday shipments.'), ['Driver', 'Three vans. Every week, same streets. You did not hear it from me.'])
    },
  },
  {
    title: 'Fireworks', at: club, giver: 'Carmen', reward: 2400,
    async run(job) {
      const spots = [block(6, 3, 30, -28), block(1, 4, 12, 39.4), block(4, 5, -10, -39.4)]
      const vans = []
      for (const s of spots) vans.push(await job.car('Van', s, EAST, '#1b1d20'))
      for (const s of spots) job.guard(job.crew(2, { x: s.x + 4, z: s.z + 4 }, 2, ['smg', 'pistol']), 20)
      G.player!.give('c4', 5)
      G.player!.give('grenade', 4)
      job.chat(C('Three black vans, parked until tonight. I would like them not to leave.'), R('How much noise can I make?'), C('It is Neon Bay, dear. Call it fireworks. Place a charge, walk away, press G.'))
      await job.wreck(vans, 'Blow up the vans', { seconds: 420, late: 'The vans have left.' })
      await job.calm()
    },
  },
  {
    title: 'The Accountant', at: club, giver: 'Carmen', reward: 2800,
    async run(job) {
      const limo = await job.car('Limo', cross(4, 4), 0, '#0e0f11')
      limo.health = 1500
      G.traffic!.roam(limo, 4, 4, 0)
      job.chat(C('Salazar’s accountant is out in the limousine, on the way to a judge with a briefcase.'), C('Stop that car before it gets there.'))
      await job.wreck([limo], 'Destroy the limousine', { seconds: 300, late: 'The judge has the briefcase.' })
      job.chat(R('The judge will have to buy his own boat.'))
      G.wanted?.raise(2)
      await job.calm()
    },
  },
  {
    title: 'Flying Lessons', at: airport, giver: 'Duke', reward: 3000,
    async run(job) {
      const plane = job.standing('Skyhopper', airport), x = AIRFIELD.runway
      job.chat(D('Carmen says you can drive. Driving is easy. The ground holds you up.'), D('Take the Skyhopper. W for power, point your nose with the mouse. Pull up at seventy.'))
      await job.enter(plane, 'Get into the Skyhopper')
      await job.course([{ x, z: 330, y: 45 }, { x: x + 150, z: 520, y: 75 }, { x: 0, z: 480, y: 95 }, { x: 330, z: 330, y: 100 }, { x: 480, z: 0, y: 80 }, { x: 330, z: -430, y: 60 }, { x: 0, z: -470, y: 40 }, { x: x + 60, z: -500, y: 55 }], 'Fly through the rings', { seconds: 260, radius: 22, car: plane, late: 'Duke has fallen asleep.' })
      job.chat(D('Not bad. Now the part that counts. Bring my aeroplane home.'))
      await job.until({
        goal: () => 'Land at the airport and stop', blips: () => [blip({ x, z: 0 })],
        test: () => { if (plane.wrecked) job.fail('The Skyhopper was destroyed.'); const p = plane.node.position; return p.y < 1.5 && Math.abs(plane.speed) < 4 && Math.abs(p.x - AIRFIELD.x) < AIRFIELD.w / 2 && Math.abs(p.z) < AIRFIELD.l / 2 },
      })
      await job.talk(D('Any landing you walk away from. I may have work for you.'))
    },
  },
  {
    title: 'Night Catch', at: { x: marina.x + 5, z: marina.z + 4 }, giver: 'Duke', reward: 3200,
    async run(job) {
      const boat = job.standing('Speedboat', marina)
      job.chat(D('A friend of mine flew over the bay and lost five crates. Clumsy fellow.'), D('Fetch them before the coast guard does. Any boat at the marina.'))
      await job.enter(boat, 'Take a speedboat')
      const crates = [[-120, -520], [60, -600], [240, -540], [420, -430], [500, -250]].map(([x, z]) => ({ x: x!, z: z! }))
      for (const c of crates) { const m = job.mesh(MeshBuilder.CreateBox('crate', { width: 2, height: 1.3, depth: 1.6 }, G.camera!.scene)); m.position.set(c.x, SEA + 0.4, c.z) }
      await job.course(crates, 'Pick up the crates', { seconds: 200, radius: 11, car: boat, late: 'The coast guard was faster.' })
      G.wanted?.raise(2)
      job.chat(D('That blue light behind you is not a disco.'))
      await job.go({ x: 0, z: -LAND - 45, y: SEA }, 'Bring the crates to the marina', { car: boat, radius: 14 })
    },
  },
  {
    title: 'The Bank Job', at: club, giver: 'Carmen', reward: 12000,
    async run(job) {
      G.player!.give('rifle', 120)
      G.player!.armor = 100
      job.chat(C('Salazar keeps his money at the Bank of Neon Bay. All of it. The ledger has the vault number.'), R('And the alarm?'), C('Is loud.'))
      await job.go(bank, 'Go to the bank', { radius: 4, onFoot: true })
      G.wanted?.raise(4)
      let left = 40
      job.chat(R('Nobody move. This is between me and Victor.'), C('Forty seconds for the vault. Stay close to the door.'))
      await job.until({
        goal: () => flatDistance(G.player!.position, bank) < 16 ? `Hold the door while the vault opens  ${Math.ceil(left)}` : 'Get back to the bank', blips: () => [blip(bank)],
        test: () => { if (flatDistance(G.player!.position, bank) < 16) left -= G.camera!.time.delta; return left <= 0 },
      })
      job.chat(R('I have it. Now for the hard part.'), C('Every car in the city is looking for you. Get off the street or into the garage.'))
      await job.go(club, 'Bring the money to the club', { calm: true })
      await job.talk(C('He will know by now.'), V('Hello, Rico. You should have stayed inside.'))
    },
  },
  {
    title: 'Heavy Metal', at: airport, giver: 'Duke', reward: 6000,
    async run(job) {
      const tank = job.standing('Tank', base)
      job.guard(job.crew(5, { x: base.x - 6, z: base.z - 18 }, 12, ['rifle'], false, 'soldier'), 30)
      job.chat(D('Salazar has hired an army. Five cars full, at the docks. So we borrow one too.'), D('Fort Neon, north of here. The tank with the full tank. That is a joke, Rico.'))
      await job.enter(tank, 'Steal a tank from Fort Neon')
      const convoy = []
      for (const [k, kind] of ['Suv', 'Van', 'Suv', 'Sedan', 'Van'].entries()) convoy.push(await job.car(kind, { x: roadLine(6) - 5.8, z: roadLine(2) + 24 + k * 16 }, 0, '#1b1d20'))
      job.crew(6, { x: roadLine(6) - 11, z: roadLine(2) + 45 }, 6, ['smg', 'rifle'], true)
      job.chat(D('Over the bridge in the south and straight through town. They will move out of your way.'))
      await job.wreck(convoy, "Destroy Salazar's convoy", { seconds: 600, late: 'The convoy has gone.' })
      job.chat(R('I am leaving it here. Parking is terrible.'))
      await job.calm('Leave the tank and lose the police')
    },
  },
  {
    title: 'Bird of Prey', at: airport, giver: 'Duke', reward: 6500,
    async run(job) {
      const heli = job.standing('Helicopter', airport)
      job.chat(D('He is running. Three boats, everything he has left, out in the bay.'), D('The helicopter has guns now. Do not ask the insurance.'))
      await job.enter(heli, 'Take the helicopter')
      const boats: Vehicle[] = []
      for (const [x, z] of [[160, -640], [250, -600], [330, -660]]) { const b = await job.car('Speedboat', { x: x!, y: SEA, z: z! }, EAST, '#101114'); b.driver = 'cop'; boats.push(b) }
      job.each(() => { for (const b of boats) if (!b.wrecked) { const p = b.node.position, far = Math.hypot(p.x - 150, p.z + 640); b.throttle = 0.45; b.steer = far > 230 ? 0.8 : 0.12 } })
      await job.wreck(boats, 'Sink the three boats', { seconds: 330, late: 'The boats have reached open water.' })
      job.chat(R('Three splashes. Where is Victor?'), D('Not on a boat. He is at his house, waiting for you.'))
      await job.go({ x: AIRFIELD.x + 40, z: 0 }, 'Bring the helicopter back', { car: heli, radius: 24 })
    },
  },
  {
    title: 'Neon Night', at: club, giver: 'Carmen', reward: 50000,
    async run(job) {
      const house = block(3, 6), p = G.player!
      p.give('rifle', 180); p.give('launcher', 6); p.give('grenade', 5)
      p.armor = p.health = 100
      if (G.day) G.day.hour = 20.6
      job.chat(C('This is it, Rico. The house in the north, behind the park.'), R('If I am not back by morning...'), C('You will be. You owe me a car.'))
      const first = job.crew(7, house, 9, ['smg', 'rifle', 'pistol'])
      job.guard(first, 34)
      await job.go(house, "Go to Salazar's house", { radius: 44, stop: false })
      job.chat(V('Eight years, Rico! And you still dress like a waiter!'))
      await job.kill(first, "Fight your way through Salazar's guards")
      job.chat(V('Stop him! What do I pay you for?'))
      await job.pause(2.5)
      await job.kill(job.crew(6, house, 12, ['rifle', 'shotgun', 'smg'], true), 'Stop the last of them')
      const heli = await job.car('Helicopter', { x: house.x, z: house.z + 60, y: 26 }, 0, '#101114') as Aircraft
      heli.driver = 'cop'
      heli.revs = 1
      heli.health = 800
      job.chat(V('You want me? Come up and get me!'), R('I brought something for that.'))
      let angle = 0, salvo = 3
      job.each(() => {
        if (heli.wrecked) return
        const dt = G.camera!.time.delta, at = p.position
        angle += dt * 0.28
        heli.steerTo(at.x + Math.sin(angle) * 40, at.y + 23, at.z + Math.cos(angle) * 40, at.x, at.z)
        if ((salvo -= dt) < 0) salvo = 5
        if (salvo > 3.9 && flatDistance(heli.node.position, at) < 90) heli.shoot('npc', at.add(p.node.up), 0.03)
      })
      await job.wreck([heli], "Shoot down Salazar's helicopter")
      await job.pause(2)
      job.chat(R('Goodbye, Victor.'), C('Come home. The band is still playing.'))
      G.wanted?.clear()
      await job.go(club, 'Return to the Moonlight Club')
      await job.talk(C('So. The docks, the airstrip, the club. What will you do with a whole city?'), R('Drive around in it.'))
    },
  },
]
