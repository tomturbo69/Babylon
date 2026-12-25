import { MeshBuilder } from '@babylonjs/core'
import type Aircraft from '../Aircraft'
import type Vehicle from '../Vehicle'
import { rampage, type Extra } from './extras'
import type { Job, Line, Spot } from './job'
import { blip } from './job'
import { SEA } from './layout'
import type { Point } from './net'
import { G } from './state'
import type { Mission } from './story'
import { town } from './town'
import { flatDistance } from './util'

const P = (text: string): Line => ['Ploy', text], L = (text: string): Line => ['Uncle Lek', text], R = (text: string): Line => ['Rico', text], D = (text: string): Line => ['Decha', text]

/** A place on the street nearest to a point, and the direction of travel there. */
const street = (x: number, z: number, along = 0): Spot & { yaw: number } => {
  const { net } = town(), s = net.nearest({ x, z }, 0, l => l.street.kind > 1 && l.street.kind < 5 && l.length > 25)
  if (!s) return { x, z, yaw: 0 }
  const l = s.lane, p = net.beside(net.at(l, Math.min(l.length - l.cut[1] - 2, Math.max(l.cut[0] + 2, s.s + along))), net.offset(l, 9 % l.street.lanes))
  return { x: p.x, z: p.z, yaw: p.yaw }
}
/** On the pavement beside it. */
const pavement = (x: number, z: number): Spot => { const { walks } = town(); let best: Point = { x, z }, least = Infinity; for (const [w, k] of walks.near({ x, z }, 90)) { const p = walks.point(w, k), d = Math.hypot(p.x - x, p.z - z); if (d < least) { least = d; best = p } } return { x: best.x, z: best.z } }
/** Checkpoints along the shortest way through these places. */
const course = (list: readonly (readonly [number, number])[]): Spot[] => list.map(([x, z]) => { const s = street(x, z); return { x: s.x, z: s.z } })

/**
 * Bangkok. After Neon Bay, Rico follows Salazar's money to the man who sent him his goods: Khun Decha, who owns towers in Sathorn,
 * godowns by the river and an airfield in Thonburi. Ploy runs the Moonlight in Patpong; Uncle Lek has flown, sailed and driven everything.
 */
export function BKK_STORY(): Mission[] {
  const { places, airfield } = town(), { club, airport, base, bank, garage, marina, start, docks } = places
  return [
    {
      title: 'Sawasdee', at: { x: start.x + 6, z: start.z + 1 }, giver: 'Ploy', reward: 300,
      async run(job) {
        const tuk = job.standing('TukTuk', start)
        job.chat(P('You are the man from Neon Bay? You look warm in that jacket.'), R('It was cold on the aeroplane. Where are you?'), P('Patpong. The Moonlight. A friend left a tuk-tuk at the kerb for you. Three wheels, so be nice to it.'))
        await job.enter(tuk, 'Get into the tuk-tuk')
        job.chat(P('Here we drive on the left. Mostly.'), R('And Decha?'), P('Khun Decha owns half of Sathorn. The other half owes him money. Not on the telephone.'))
        await job.go(club, 'Drive to the Moonlight in Patpong', { car: tuk })
        await job.talk(P('Welcome to Krung Thep. Under the seat there is something for you. Tourists do not usually get one.'))
        G.player!.give('smg', 90)
      },
    },
    {
      title: 'The Yellow Car', at: club, giver: 'Ploy', reward: 900,
      async run(job) {
        const at = street(-60, -205), car = await job.car('Stiletto', at, at.yaw, '#e2b007')
        job.guard(job.crew(4, pavement(at.x, at.z), 3, ['pistol', 'pistol', 'smg']))
        job.chat(P('Decha’s son has a yellow Stiletto. He leaves it below the pixel tower, so that everybody sees it.'), R('Then everybody will see it leave.'))
        await job.enter(car, 'Steal the yellow Stiletto below the pixel tower')
        G.wanted?.raise(2)
        job.chat(P('His father plays golf with the police. Lose them, then bring it to the garage in Yen Akat.'))
        await job.go(garage, 'Take the Stiletto to the respray garage', { car, calm: true, radius: 6 })
        await job.talk(P('Pink. Like the taxis. Nobody will ever look at it again.'))
      },
    },
    {
      title: 'Godown Number Nine', at: club, giver: 'Ploy', reward: 1400,
      async run(job) {
        const crew = job.crew(8, docks, 9, ['pistol', 'smg', 'pistol', 'shotgun'])
        job.guard(crew, 32)
        G.player!.give('shotgun', 24)
        job.chat(P('Everything Decha sells goes through the old godowns off Charoen Krung. His clerk still writes by hand.'), P('I want that book. They will not want to lend it.'))
        await job.go(docks, 'Go to the godowns by the river', { radius: 45, stop: false })
        await job.kill(crew, 'Clear out Decha’s crew')
        await job.go(docks, 'Take the book', { radius: 2.5, onFoot: true })
        G.wanted?.raise(1)
        job.chat(R('It is all in Thai.'), P('That is why you bring it to me.'))
        await job.go(club, 'Bring the book to Ploy', { calm: true })
      },
    },
    {
      title: 'Midnight on Silom', at: club, giver: 'Ploy', reward: 1800,
      async run(job) {
        const at = street(club.x, club.z), car = await job.car('Superbike', at, at.yaw, '#a5161a')
        job.chat(P('At night they race. Silom, down to the river, back along Sathorn. Decha’s driver holds the money.'), P('The red one outside is yours for tonight. I counted the scratches.'))
        await job.enter(car, 'Get on the red Kestrel')
        await job.course(course([[250, 300], [-100, 130], [-500, -15], [-900, -130], [-1230, -250], [-1310, -420], [-1000, -560], [-600, -420], [-200, -300], [150, -220], [560, -90], [900, 60], [850, 330], [600, 400]]), 'Reach the checkpoints', { seconds: 230, radius: 11, car, late: 'Too slow. The race is lost.' })
        await job.talk(R('Tell me about the Thursday trucks.'), ['Driver', 'Three black vans. They wait in Sathorn until midnight. You did not hear it from me.'])
      },
    },
    {
      title: 'Fireworks', at: club, giver: 'Ploy', reward: 2400,
      async run(job) {
        const spots = [street(560, -160), street(-640, 60), street(-760, 560)], vans: Vehicle[] = []
        for (const s of spots) vans.push(await job.car('Van', s, s.yaw, '#1b1d20'))
        for (const s of spots) job.guard(job.crew(2, pavement(s.x, s.z), 1.6, ['smg', 'pistol']), 20)
        G.player!.give('c4', 5)
        G.player!.give('grenade', 4)
        job.chat(P('Three black vans. I would like them not to leave.'), R('How loud may it be?'), P('Somebody always celebrates something here. Place a charge, walk away, press G.'))
        await job.wreck(vans, 'Blow up the vans', { seconds: 600, late: 'The vans have left.' })
        await job.calm()
      },
    },
    {
      title: 'The Lawyer', at: club, giver: 'Ploy', reward: 2800,
      async run(job) {
        const from = street(-880, -110), limo = await job.car('Limo', from, from.yaw, '#0e0f11')
        limo.health = 1500
        G.traffic!.roam(limo, from)
        job.chat(P('Decha’s lawyer is in the limousine, somewhere on Silom, with papers for a judge.'), P('In this traffic he needs an hour for two kilometres. You need less.'))
        await job.wreck([limo], 'Destroy the limousine', { seconds: 360, late: 'The judge has the papers.' })
        job.chat(R('The judge will have to read a newspaper.'))
        G.wanted?.raise(2)
        await job.calm()
      },
    },
    {
      title: 'Uncle Lek’s Aeroplane', at: airport, giver: 'Uncle Lek', reward: 3000,
      async run(job) {
        const plane = job.standing('Skyhopper', airport), x = airfield.runway
        job.chat(L('Ploy says you can drive. The ground does half of the work there.'), L('Take the Skyhopper. W for power, point your nose with the mouse. Pull up at seventy.'))
        await job.enter(plane, 'Get into the Skyhopper')
        await job.course([{ x, z: 420, y: 45 }, { x: x + 170, z: 640, y: 80 }, { x: x + 480, z: 700, y: 110 }, { x: -1250, z: 420, y: 150 }, { x: -700, z: 150, y: 190 }, { x: -150, z: 60, y: 210 }, { x: -60, z: -420, y: 200 }, { x: -650, z: -620, y: 170 }, { x: -1300, z: -560, y: 130 }, { x: x + 330, z: -640, y: 90 }, { x: x + 60, z: -620, y: 60 }], 'Fly through the rings', { seconds: 320, radius: 26, car: plane, late: 'Uncle Lek has fallen asleep.' })
        job.chat(L('You saw the pixel tower from the good side. Now the part that counts. Bring her home.'))
        await job.until({
          goal: () => 'Land on the airfield and stop', blips: () => [blip({ x, z: 0 })],
          test: () => { if (plane.wrecked) job.fail('The Skyhopper was destroyed.'); const p = plane.node.position; return p.y < 1.5 && Math.abs(plane.speed) < 4 && Math.abs(p.x - airfield.x) < airfield.w / 2 && Math.abs(p.z) < airfield.l / 2 },
        })
        await job.talk(L('Nobody died. In my days that was a medal.'))
      },
    },
    {
      title: 'River of Kings', at: { x: marina.x + 8, z: marina.z + 4 }, giver: 'Uncle Lek', reward: 3200,
      async run(job) {
        const boat = job.standing('Speedboat', marina)
        job.chat(L('A barge lost five crates in the Chao Phraya. Very clumsy, for the money I paid the captain.'), L('Fetch them before the river police does. Any boat at the pier.'))
        await job.enter(boat, 'Take a speedboat')
        const crates = [[-1725, 60], [-1700, 330], [-1770, 610], [-1720, -250], [-1790, -560]].map(([x, z]) => ({ x: x!, z: z! }))
        for (const c of crates) { const m = job.mesh(MeshBuilder.CreateBox('crate', { width: 2, height: 1.3, depth: 1.6 }, G.camera!.scene)); m.position.set(c.x, SEA + 0.4, c.z) }
        await job.course(crates, 'Pick up the crates', { seconds: 200, radius: 11, car: boat, late: 'The river police was faster.' })
        G.wanted?.raise(2)
        job.chat(L('That blue light behind you is not a temple fair.'))
        await job.go({ x: marina.x - 34, z: marina.z + 8, y: SEA }, 'Bring the crates back to the pier', { car: boat, radius: 14 })
      },
    },
    {
      title: 'Withdrawal', at: club, giver: 'Ploy', reward: 12000,
      async run(job) {
        G.player!.give('rifle', 120)
        G.player!.armor = 100
        job.chat(P('The book says that Decha keeps his cash in the Silom Commercial Bank. It also has the number of the vault.'), R('And the alarm?'), P('They play a song. It is very loud.'))
        await job.go(bank, 'Go to the bank', { radius: 4, onFoot: true })
        G.wanted?.raise(4)
        let left = 40
        job.chat(R('Nobody move. This is between me and Khun Decha.'), P('Forty seconds. Stay close to the door.'))
        await job.until({
          goal: () => flatDistance(G.player!.position, bank) < 16 ? `Hold the door while the vault opens  ${Math.ceil(left)}` : 'Get back to the bank', blips: () => [blip(bank)],
          test: () => { if (flatDistance(G.player!.position, bank) < 16) left -= G.camera!.time.delta; return left <= 0 },
        })
        job.chat(R('I have it. Now the hard part.'), P('Every policeman between the river and the park is looking for you. Use the small sois.'))
        await job.go(club, 'Bring the money to the Moonlight', { calm: true })
        await job.talk(P('He knows by now.'), D('Mister Rico. In my country guests bring fruit.'))
      },
    },
    {
      title: 'Heavy Traffic', at: airport, giver: 'Uncle Lek', reward: 6000,
      async run(job) {
        const tank = job.standing('Tank', base)
        job.guard(job.crew(5, { x: base.x - 6, z: base.z - 18 }, 12, ['rifle'], false, 'soldier'), 30)
        job.chat(L('Decha has hired soldiers of fortune. Five cars full of them, on Charoen Nakhon. So we borrow something too.'), L('The fort, north of here. I did my service there. They still leave the key in it.'))
        await job.enter(tank, 'Steal a tank from Fort Thonburi')
        const convoy: Vehicle[] = [], n = town().net, lane = n.nearest({ x: -1960, z: -60 }, 0, l => l.street.kind > 1 && l.street.kind < 5 && l.length > 60)
        for (const [k, kind] of ['ThaiSuv', 'Van', 'ThaiSuv', 'Altis', 'Van'].entries()) {
          const s = lane ? n.beside(n.at(lane.lane, Math.min(lane.lane.length - 6, 8 + k * 11)), n.offset(lane.lane, 0)) : { x: -1960, z: -60 + k * 11, yaw: 0 }
          convoy.push(await job.car(kind, { x: s.x, z: s.z }, s.yaw, '#1b1d20'))
        }
        const c = convoy[2]!.node.position
        job.crew(6, pavement(c.x, c.z), 5, ['smg', 'rifle'], true)
        job.chat(L('Out of the gate and straight on. They will move out of your way.'))
        await job.wreck(convoy, 'Destroy Decha’s convoy', { seconds: 600, late: 'The convoy has gone.' })
        job.chat(R('I am leaving it here. Is there a meter?'))
        await job.calm('Leave the tank and lose the police')
      },
    },
    {
      title: 'Downstream', at: airport, giver: 'Uncle Lek', reward: 6500,
      async run(job) {
        const heli = job.standing('Helicopter', airport)
        job.chat(L('He is sending everything away by water. Three boats, going down to the sea.'), L('The helicopter has guns now. My nephew is good with his hands.'))
        await job.enter(heli, 'Take the helicopter')
        const boats: Vehicle[] = []
        for (const [x, z] of [[-1720, 420], [-1710, 470], [-1740, 520]]) { const b = await job.car('Speedboat', { x: x!, y: SEA, z: z! }, Math.PI, '#101114'); b.driver = 'cop'; boats.push(b) }
        // Up and down the river, each along the middle of the stream.
        const aims = boats.map(() => -700)
        const middle = (z: number) => z > 200 ? -1712 - Math.max(0, z - 500) * 0.35 : z > -300 ? -1718 : -1718 - (-300 - z) * 0.24
        job.each(() => boats.forEach((b, k) => {
          if (b.wrecked) return
          const p = b.node.position
          if (Math.abs(p.z - aims[k]!) < 60) aims[k] = aims[k]! < 0 ? 760 : -760
          const z = p.z + Math.sign(aims[k]! - p.z) * 45, yaw = Math.atan2(middle(z) + (k - 1) * 14 - p.x, z - p.z), turn = Math.atan2(Math.sin(yaw - b.yaw), Math.cos(yaw - b.yaw))
          b.throttle = 0.42; b.steer = Math.max(-1, Math.min(1, turn * 1.6))
        }))
        await job.wreck(boats, 'Sink the three boats', { seconds: 330, late: 'The boats have reached the sea.' })
        job.chat(R('Three splashes. Where is Decha?'), L('At home, high up. The unfinished tower by the river. He likes the view.'))
        await job.go({ x: airfield.x + 40, z: 0 }, 'Bring the helicopter back', { car: heli, radius: 24 })
      },
    },
    {
      title: 'The Ghost Tower', at: club, giver: 'Ploy', reward: 50000,
      async run(job) {
        const house = pavement(-1425, -745), p = G.player!
        p.give('rifle', 180); p.give('launcher', 6); p.give('grenade', 5)
        p.armor = p.health = 100
        if (G.day) G.day.hour = 19.4
        job.chat(P('Forty-nine floors, and nobody ever moved in. Decha bought it to have somewhere to be alone.'), R('If I am not back by morning...'), P('Then you owe me a tuk-tuk.'))
        const first = job.crew(7, house, 7, ['smg', 'rifle', 'pistol'])
        job.guard(first, 34)
        await job.go(house, 'Go to the unfinished tower', { radius: 44, stop: false })
        job.chat(D('All the way from Miami, and still no fruit!'))
        await job.kill(first, 'Fight your way through Decha’s guards')
        job.chat(D('Stop him! What do I pay you for?'))
        await job.pause(2.5)
        await job.kill(job.crew(6, house, 8, ['rifle', 'shotgun', 'smg'], true), 'Stop the last of them')
        const heli = await job.car('Helicopter', { x: house.x, z: house.z + 60, y: 90 }, 0, '#101114') as Aircraft
        heli.driver = 'cop'
        heli.revs = 1
        heli.health = 800
        job.chat(D('You want me? The lift does not work. I take the helicopter!'), R('I brought something for that.'))
        let angle = 0, salvo = 3
        job.each(() => {
          if (heli.wrecked) return
          const dt = G.camera!.time.delta, at = p.position
          angle += dt * 0.28
          heli.steerTo(at.x + Math.sin(angle) * 34, at.y + 42, at.z + Math.cos(angle) * 34, at.x, at.z)
          if ((salvo -= dt) < 0) salvo = 5
          if (salvo > 3.9 && flatDistance(heli.node.position, at) < 90) heli.shoot('npc', at.add(p.node.up), 0.03)
        })
        await job.wreck([heli], 'Shoot down Decha’s helicopter')
        await job.pause(2)
        job.chat(R('Goodbye, Khun Decha.'), P('Come home. I kept you some noodles.'))
        G.wanted?.clear()
        await job.go(club, 'Return to the Moonlight')
        await job.talk(P('So. The godowns, the airfield, the club. What will you do with all of it?'), R('Sit in traffic.'))
      },
    },
  ]
}

export function BKK_EXTRAS(): Extra[] {
  const { places, airfield } = town(), ring = pavement(1040, 560)
  const at = (x: number, z: number) => { const s = street(x, z); return { x: s.x, z: s.z } }
  return [
    rampage(pavement(-980, 260), 'smg', 240),
    rampage(pavement(560, -420), 'rifle', 180),
    {
      title: 'Muay Thai', about: 'Three rounds by the park, fists and feet only', at: ring, reward: 2500,
      async run(job: Job) {
        const player = G.player!
        player.equip('fists')
        job.each(() => {
          if (player.weapon !== 'fists') job.fail('No weapons. That was the rule.')
          else if (flatDistance(player.position, ring as never) > 32) job.fail('You ran away.')
        })
        job.chat(['Bookie', 'Left button punches, right button kicks, Q covers up. No guns. Three rounds.'])
        for (const [round, count, health] of [[1, 1, 90], [2, 2, 100], [3, 3, 120]] as const) {
          const list = job.crew(count, { x: ring.x + 3, z: ring.z }, 1.5, ['fists'], true)
          for (const n of list) n.health = n.full = health
          await job.kill(list, `Round ${round} of 3`)
          if (round < 3) { player.health = Math.min(100, player.health + 35); await job.pause(2.5) }
        }
      },
    },
    {
      title: 'Soi Shortcut', about: 'From Sathorn to the river against the clock', at: at(120, -215), reward: 1200, needs: 'car',
      async run(job: Job) {
        await job.course(course([[-150, -290], [-420, -370], [-700, -450], [-560, -20], [-900, -130], [-1230, -250], [-1310, -100], [-1330, 200]]), 'Race to the river', { seconds: 150, radius: 11, car: G.player!.car!, late: 'Too slow.' })
      },
    },
    {
      title: 'Sky Tour', about: 'Fly through the rings between the towers', at: { x: airfield.x + 42, z: -105 }, reward: 2500, needs: 'heli',
      async run(job: Job) {
        await job.course([[-1980, -140, 40], [-1700, -250, 60], [-1420, -500, 130], [-1180, -300, 150], [-800, -240, 120], [-400, -200, 150], [-130, -60, 190], [60, -230, 170], [330, -280, 150], [680, -330, 140], [900, -20, 130], [660, 300, 120], [200, 340, 120], [-500, 260, 110], [-1200, 120, 110], [-1720, 60, 50], [-1960, -60, 30]].map(([x, z, y]) => ({ x: x!, z: z!, y: y! })),
          'Follow the rings', { seconds: 200, radius: 14, car: G.player!.car!, late: 'The tourists fell asleep.' })
      },
    },
    {
      title: 'Express Boat', about: 'Up and down the river against the clock', at: { x: places.marina.x - 60, z: places.marina.z }, reward: 2000, needs: 'boat',
      async run(job: Job) {
        await job.course([[-1715, 80], [-1705, 330], [-1750, 600], [-1820, 820], [-1770, 560], [-1700, 200], [-1720, -150], [-1750, -450], [-1810, -700], [-1770, -480], [-1690, -160]].map(([x, z]) => ({ x: x!, z: z! })), 'Round the buoys', { seconds: 125, radius: 14, car: G.player!.car!, late: 'Too slow.' })
      },
    },
  ]
}
