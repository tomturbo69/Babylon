// Regenerate the shared building weathering atlas: node scripts/build-weathering-atlas.mjs
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const size = 512, tileSize = size / 2
const clamp = x => Math.max(0, Math.min(1, x))
const mix = (a,b,t) => a + (b-a)*t
const smooth = x => { const t = clamp(x); return t*t*(3-2*t) }
function hash(x,y,seed) {
  let n = Math.imul(x,374761393) ^ Math.imul(y,668265263) ^ Math.imul(seed,69069)
  n = Math.imul(n ^ (n >>> 13),1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
function noise(x,y,seed) {
  const i = Math.floor(x), j = Math.floor(y), u = smooth(x-i), v = smooth(y-j)
  return mix(mix(hash(i,j,seed),hash(i+1,j,seed),u),mix(hash(i,j+1,seed),hash(i+1,j+1,seed),u),v)
}
function cloud(x,y,seed) {
  return noise(x,y,seed)*0.55 + noise(x*2,y*2,seed+1)*0.27 + noise(x*4,y*4,seed+2)*0.13 + noise(x*8,y*8,seed+3)*0.05
}
// x runs along the architectural edge; y runs away from it. Both are in tile units.
function pigment(tile,x,y) {
  const fine = cloud(x*47,y*36,13+tile), broad = cloud(x*6,y*2,23+tile)
  let mask, color
  if (tile < 2) {
    const tide = cloud(x*5,0.2,29)*0.78 + noise(x*29,y*3,9)*0.21
    const distance = tide-y + (fine-0.5)*0.18
    if (tile === 0) {
      // Capillary damp leaves a dark core, a lighter mineral tide line and detached flecks.
      const salt = Math.exp(-Math.abs(distance)*44)*fine
      mask = smooth(distance*7+0.2)*(0.4+broad*0.6) + salt*0.55
      color = [61+salt*156,53+salt*145,45+salt*135]
    } else {
      const colony = smooth((broad*0.72+fine*0.28-0.39)*7)
      mask = smooth(distance*8+0.4)*colony
      color = [50+fine*45,57+fine*50,35+fine*29]
    }
  } else {
    // Narrow branching trails below a sill. Low-frequency lateral warp keeps gravity dominant.
    const warped = x+(noise(x*8,y*3,65)-0.5)*0.036
    const flow = cloud(warped*25,y*0.7,32+tile)
    const length = 0.1+0.83*smooth((flow-0.24)*2)
    const strands = smooth((flow-0.36-y*0.24)*5)
    mask = smooth((length-y)*10)*strands*(0.55+fine*0.45)
    if (tile === 3) mask *= smooth(1-Math.abs(x-0.47)*2.4)
    color = tile === 2 ? [69,65,60] : [128+32*broad,68+19*broad,36+12*broad]
  }
  const edge = smooth(Math.min(x,1-x)*12) * smooth(y*48) * smooth((1-y)*20)
  return [...color.map(c=>Math.round(c*(0.79+fine*0.4))),Math.round(255*clamp(mask*edge))]
}
const stride = size*4+1, bytes = Buffer.alloc(stride*size)
for (let row=0;row<size;row++) for(let col=0;col<size;col++) {
  const upper = row < tileSize, tile = (upper ? 2 : 0) + Number(col >= tileSize)
  const v = (row%tileSize+0.5)/tileSize
  bytes.set(pigment(tile,(col%tileSize+0.5)/tileSize,upper ? v : 1-v),row*stride+1+col*4)
}
function chunk(type,data) {
  const body = Buffer.concat([Buffer.from(type),data])
  let crc = -1
  for(const byte of body) { crc ^= byte; for(let i=0;i<8;i++) crc = (crc>>>1) ^ (crc&1 ? 0xedb88320 : 0) }
  const out = Buffer.alloc(body.length+8)
  out.writeUInt32BE(data.length); body.copy(out,4); out.writeUInt32BE((~crc)>>>0,out.length-4)
  return out
}
const header = Buffer.alloc(13)
header.writeUInt32BE(size);header.writeUInt32BE(size,4); header[8]=8; header[9]=6
writeFileSync(new URL('../packages/runtime/src/weathering.png',import.meta.url),Buffer.concat([
  Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(bytes)),chunk('IEND',Buffer.alloc(0)),
]))
