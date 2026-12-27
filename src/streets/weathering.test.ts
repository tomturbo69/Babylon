import { describe, expect, it } from 'vitest'
import { buildBuilding, decalShape } from '@studio/runtime/streets/buildings'
import type { BuildingArea, BuildingMesh, StreetSegment } from '@studio/runtime/types'
import { bakeWeathering, lotCleanness } from './weathering'

const road: StreetSegment = { id: 's', from: 'a', to: 'b', curve: 'line', forward: 1, backward: 1 }
const city: BuildingArea = { area: 'City', use: 'Neighborhood', floors: 3, depth: 12, radius: 50, center: {x:0,y:0,z:0} }

describe('facade weathering', () => {
  it('resolves street context, honors overrides, and keeps adjacent lots correlated', () => {
    const at = (a: BuildingArea, s = road, x = 22) => lotCleanness(a,s,x,-81,7)
    const alley = {...road,sidewalk:0.5,speed:20}
    expect(at(city,alley)).toBeLessThan(at(city))
    expect(at({...city,activity:'Tourist'},alley)).toBeGreaterThan(at(city))
    expect(at({...city,area:'Forest'})).toBeLessThan(at(city))
    expect(at({...city,cleanness:0,activity:'Center'})).toBe(0)
    expect(Math.abs(at(city,road,22)-at(city,road,23))).toBeLessThanOrEqual(2)
    const suburb = Array.from({length:200},(_,i)=>at({...city,area:'Suburban'},road,i*20))
    expect(suburb.filter(c=>c>=55).length).toBeGreaterThan(120)
    expect(Math.min(...suburb)).toBeLessThan(40)
  })

  it('round-trips the bake and places every corner on a matching solid wall face', () => {
    for (const style of ['office','house','deco','warehouse','apartment'] as const) {
      const mesh: BuildingMesh = {kind:'building',style,width:17,depth:11,floors:3,seed:24}
      bakeWeathering(mesh,10)
      const saved = JSON.stringify(mesh.weathering)
      expect(mesh.weathering!.decals.length).toBeGreaterThan(0)
      bakeWeathering(mesh,10)
      expect(JSON.stringify(mesh.weathering)).toBe(saved)
      const overlay = decalShape(JSON.parse(JSON.stringify(mesh))), walls = buildBuilding(mesh).walls
      // Project each corner back along its normal. It must fall inside an actual coplanar triangle.
      for (let i=0;i<overlay.positions.length;i+=3) {
        const nx = overlay.normals[i]!, nz = overlay.normals[i+2]!, axis = Math.abs(nx)>0.5 ? 0 : 2
        const u = 2-axis, x = overlay.positions[i+u]!, y = overlay.positions[i+1]!
        const plane = overlay.positions[i+axis]! - (axis===0?nx:nz)*0.003
        let supported = false
        for (let k=0;k<walls.indices.length && !supported;k+=3) {
          const corners = walls.indices.slice(k,k+3).map(j=>3*j)
          if (corners.some(j=>Math.abs(walls.positions[j+axis]!-plane)>0.0002 || Math.abs(walls.normals[j+axis]!-(axis===0?nx:nz))>0.001)) continue
          const edges = corners.map((a,t)=>{
            const b = corners[(t+1)%3]!
            return (walls.positions[b+u]!-walls.positions[a+u]!)*(y-walls.positions[a+1]!) -
              (walls.positions[b+1]!-walls.positions[a+1]!)*(x-walls.positions[a+u]!)
          })
          supported = Math.min(...edges)>=-0.001 || Math.max(...edges)<=0.001
        }
        expect(supported,style+' corner '+i/3).toBe(true)
      }
      bakeWeathering(mesh,100)
      expect(decalShape(mesh).empty).toBe(true)
    }
  })
})
