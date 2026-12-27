/** What differs between cultures apart from the shapes: colours of walls and the cars of the traffic. */
import type { BuildingStyle, Culture } from '../types'

export const CULTURES: readonly Culture[] = ['Western', 'Thai']
export const WALL_COLORS: Record<BuildingStyle, readonly string[]> = {
  office: ['#d9d4c7', '#bfb8a8', '#c9c9c6', '#a89f90', '#e6e1d6'],
  apartment: ['#efe3cf', '#e9d3bd', '#d7dcd6', '#f1ece0', '#dcc3ae'],
  deco: ['#f6c9c0', '#bfe3da', '#f7e3b5', '#cfd8ef', '#f4efe4', '#f3b9a6'],
  house: ['#f0e6d6', '#e4c9ae', '#dfe5df', '#f3d9cf', '#d9e4ea'],
  warehouse: ['#c4bdb0', '#a9a59b', '#b8a68d', '#9fa8a8'],
}
/** Painted concrete of shophouses, teak of houses, sheet metal of sheds. */
const SHOPHOUSE = ['#cfc8b8', '#d9d2c0', '#d8c9a6', '#a9b8b4', '#b7c4b0', '#d3b8a4', '#c98f78', '#7fa5a0', '#e0d6bd']
const THAI_WALL_COLORS: Record<BuildingStyle, readonly string[]> = {
  office: ['#e2ded2', '#d9cfbc', '#d6d1c4', '#c9c4b8'],
  apartment: SHOPHOUSE,
  deco: SHOPHOUSE,
  house: ['#8a5634', '#7a4a2c', '#94653f', '#e8dcc0'],
  warehouse: ['#8e9a9a', '#7f93a8', '#a8a49a'],
}
export const wallColors = (style: BuildingStyle, culture?: Culture): readonly string[] => (culture === 'Thai' ? THAI_WALL_COLORS : WALL_COLORS)[style] ?? WALL_COLORS.office

/** Models of the Thai traffic, as far as a project has them. A colour after `#` paints the model's "Paint"; taxis and tuk-tuks have theirs. */
export const THAI_CARS: readonly string[] = [
  'ThaiTaxi.glb#e0157c', 'ThaiPickup.glb#d9d5c9', 'TukTuk.glb#12449a', 'Altis.glb#c9ccd0', 'WinBike.glb#a5121c', 'ThaiTaxiDuo.glb#0b7a35',
  'ThaiSuv.glb#1a1a1c', 'TukTuk.glb#0f6b3a', 'ThaiPickup.glb#1f3a5a', 'DeliveryBike.glb#d9dadb', 'ThaiTaxi.glb#e2580f',
].map(c => `Assets/Models/Vehicles/${c}`)
