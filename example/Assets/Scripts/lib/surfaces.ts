import type { Detail, DetailMaps, World } from '@studio/runtime'

/** Scans made by tools/surfaces.py. Each is a full set: colour, normals, roughness, occlusion, displacement and metal. */
// Written out in full, because the export looks for the files a script names.
const SURFACES = {
  Paint: { color: 'Assets/Textures/Surfaces/Paint_c.jpg', normal: 'Assets/Textures/Surfaces/Paint_n.jpg', depth: 'Assets/Textures/Surfaces/Paint_d.jpg' },
  Metal: { color: 'Assets/Textures/Surfaces/Metal_c.jpg', normal: 'Assets/Textures/Surfaces/Metal_n.jpg', depth: 'Assets/Textures/Surfaces/Metal_d.jpg' },
  Leather: { color: 'Assets/Textures/Surfaces/Leather_c.jpg', normal: 'Assets/Textures/Surfaces/Leather_n.jpg', depth: 'Assets/Textures/Surfaces/Leather_d.jpg' },
  Fabric: { color: 'Assets/Textures/Surfaces/Fabric_c.jpg', normal: 'Assets/Textures/Surfaces/Fabric_n.jpg', depth: 'Assets/Textures/Surfaces/Fabric_d.jpg' },
  Bark: { color: 'Assets/Textures/Surfaces/Bark_c.jpg', normal: 'Assets/Textures/Surfaces/Bark_n.jpg', depth: 'Assets/Textures/Surfaces/Bark_d.jpg' },
  Concrete: { color: 'Assets/Textures/Surfaces/Concrete_c.jpg', normal: 'Assets/Textures/Surfaces/Concrete_n.jpg', depth: 'Assets/Textures/Surfaces/Concrete_d.jpg' },
  Rock: { color: 'Assets/Textures/Surfaces/Rock_c.jpg', normal: 'Assets/Textures/Surfaces/Rock_n.jpg', depth: 'Assets/Textures/Surfaces/Rock_d.jpg' },
  Wood: { color: 'Assets/Textures/Surfaces/Wood_c.jpg', normal: 'Assets/Textures/Surfaces/Wood_n.jpg', depth: 'Assets/Textures/Surfaces/Wood_d.jpg' },
} satisfies Record<string, DetailMaps>
type Name = keyof typeof SURFACES
const of = (surface: Name, size: number, strength: number, depth = 0.002, color = 0): Detail => ({ surface, size, strength, depth, color })

/** By the name of the material, as the tools that make the models give it. */
const MATERIALS: Record<string, Detail> = {
  // Lacquer has only the faintest waves; more would look like hammered tin.
  Paint: of('Paint', 1.3, 0.16, 0.0005), Army: of('Paint', 0.8, 0.8, 0.002), Parts: of('Leather', 0.22, 0.35, 0.001),
  Metal: of('Metal', 0.9, 0.5), Gun: of('Metal', 0.24, 0.3, 0.0004), Trim: of('Metal', 0.7, 0.4), Glass: of('Paint', 1.6, 0.05, 0), Label: of('Paint', 0.8, 0.12, 0),
  // Pores on skin, grain on cloth.
  Person: of('Leather', 0.11, 0.3, 0.0006),
  Bark: of('Bark', 0.75, 1, 0.03), Frond: of('Leather', 0.3, 0.45, 0.001), Leaves: of('Leather', 0.2, 0.5, 0.001), Twig: of('Leather', 0.2, 0.4, 0.001),
  Boulder: of('Rock', 0.9, 0.6, 0.03, 0.7),
  Board: of('Paint', 1.5, 0.3), Solid: of('Paint', 0.7, 0.55), Surface: of('Paint', 0.8, 0.6), Land: of('Rock', 3, 0.6, 0.05), Lamp: of('Paint', 0.4, 0.2), Flood: of('Paint', 0.4, 0.2),
}
/** Some models are all of one thing. */
const MODELS: [RegExp, Detail][] = [
  [/Awning|Parasol|Sail|Lounger|Banner|Shirt|Hammock/, of('Fabric', 0.18, 0.9, 0.001)],
  [/Pallets|Bench|Cargo|Wood|Dining|Cart/, of('Wood', 0.9, 0.7, 0.006)],
  [/Barriers|Planter|Fountain|PlantPots|SpiritHouse|Parapet|Pool|Pole\b|PoleGrid|Roof/, of('Concrete', 1.4, 0.9, 0.004)],
  [/Bin|Dumpster|Crane|Fence|Drums|Lamp|Hydrant|Meter|MailBox|Container|Rails|Shelter|Signal/, of('Metal', 0.9, 0.45, 0.002)],
]

/** Gives every model the relief of what it is made of. */
export function dress(world: World): void {
  void world.useSurfaces(SURFACES, (material, model) => {
    const plain = material.name === 'Solid' || material.name === 'Surface'
    if (plain) for (const [name, detail] of MODELS) if (name.test(model)) return detail
    return MATERIALS[material.name.replace(/[ .].*$/, '')] ?? (material.needAlphaBlending() ? null : of('Paint', 0.8, 0.35))
  })
}
