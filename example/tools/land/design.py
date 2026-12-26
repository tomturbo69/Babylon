"""The country around the town as drawn by hand: coast, plains, river, lake and where mountains rise. Metres, +X east, +Z north, as in tools/bangkok.
Everything else in this folder works from these lines. Heights are kept on a square grid; row = z, column = x."""
import math, os, sys, tempfile
from pathlib import Path
import numpy as np
import shapely
from scipy import ndimage as nd
from shapely import LineString, Point, Polygon, box
from shapely.ops import unary_union

WORK = Path(tempfile.gettempdir()) / 'neon-bay-land'; WORK.mkdir(exist_ok=True)
"""South-west corner, metres per cell and cells per side of the grid."""
OX, OZ, CELL, N = -5600, -4200, 10, 1241
SEA = -1.3
CITY = box(-2050, -930, 1990, 1090); FIELD = box(-2285, -340, -2055, 340)
"""Frontage street and outer ring of the suburbs, as distances from the edge of the town."""
NEAR, FAR = 60, 650
SUBURB = box(-2050 - FAR, -930 - FAR, 1990 + FAR, 1090 + FAR)
COAST = [(-4600, -2200), (-3700, -2950), (-2850, -3150), (-1900, -3080), (-900, -2900), (300, -3080), (1400, -3300), (2700, -3050), (4200, -2800), (5500, -2650), (6050, -1700), (5900, -500), (5450, 700), (5500, 1500), (5880, 2150), (5480, 2700),
         (5230, 3300), (5160, 3900), (5330, 4600), (5900, 5150), (5950, 5700), (5350, 6500), (4100, 7150), (2500, 7050), (1300, 7450), (-200, 7100), (-1800, 7450), (-3400, 7250), (-4600, 6300), (-4950, 4900), (-4650, 3300), (-5000, 1700), (-4800, 200), (-5050, -1100)]
"""Centre line of the river with its half width; the part through the town has its own banks in tools/bangkok/plan.py."""
NORTH = [(-1937, 1080, 118), (-1960, 1300, 125), (-2120, 1560, 125), (-2560, 2080, 120), (-2660, 2700, 112), (-2560, 3350, 95), (-2150, 3900, 72), (-1650, 4250, 48), (-1330, 4480, 26)]
SOUTH = [(-1893, -920, 148), (-1960, -1250, 150), (-2080, -1660, 160), (-2380, -2200, 165), (-2520, -2700, 190), (-2560, -3100, 270), (-2580, -3500, 420)]
"""Lake in the mountains: middle, half axes, level of its water."""
LAKE = (-420, 4760, 640, 400, 46.0)
"""Ridges: points with their height, and how wide they reach."""
RIDGES = [([(1500, 3500, 330), (2100, 4050, 560), (2700, 4500, 780), (3300, 4250, 690), (3900, 3700, 560), (4250, 3050, 430), (4550, 2400, 260)], 1250),
          ([(2700, 4500, 780), (2500, 5200, 600), (1900, 5800, 430), (1100, 6150, 280)], 1050), ([(3300, 4250, 690), (4100, 5000, 520), (4900, 5500, 330), (5600, 5450, 190)], 950),
          ([(1500, 3500, 330), (700, 3650, 240)], 700), ([(-1500, 5600, 250), (-2300, 5550, 430), (-3100, 5250, 470), (-3700, 4600, 300)], 950), ([(-2300, 5550, 430), (-1900, 6400, 230)], 700),
          ([(5150, 1900, 150), (5600, 2150, 170)], 420), ([(600, 5900, 190), (300, 5500, 200)], 560)]
"""Where people live or land; level ground is needed there: x, z, half sizes, height."""
AIRPORT = box(2900, -2420, 5480, -620)
RUN, RX0, RX1 = -1900, 2980, 5330
def paved():
    """Everything the ground has to keep below: tools/land/build.py lowers it there."""
    return [('runway', box(RX0, RUN - 30, RX1, RUN + 30)), ('taxi', box(RX0 + 8, RUN + 158, RX1 - 8, RUN + 181)), *[('link', box(x - 12, RUN + 30, x + 12, RUN + 158)) for x in (RX0 + 20, 3560, 4155, 4750, RX1 - 20)], ('apron', box(3330, RUN + 181, 4980, RUN + 620)), ('forecourt', box(3560, RUN + 620, 4760, -780))]
LEVEL = [(4190, -1520, 1330, 940, 2.6), (1560, 2560, 330, 240, 14.0), (-800, 2850, 340, 260, 5.0), (-4080, 900, 330, 300, 4.0), (-1450, -2560, 420, 250, 1.6), (520, -2620, 620, 190, 1.8), (-220, 6680, 360, 200, 5.0), (-3650, -1700, 300, 260, 3.0), (3350, 1250, 380, 280, 9.0)]
"""The bay below the mountains: a strip of flat land behind the beach."""
BAY = LineString([(5560, 620), (5440, 1250)]).union(LineString([(5500, 2700), (5240, 3250), (5150, 3900), (5290, 4560)]))

X = OX + CELL * np.arange(N); Z = OZ + CELL * np.arange(N); XX, ZZ = np.meshgrid(X, Z)
def smooth(a, b, v): t = np.clip((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def noise(scale, seed, octaves=4, gain=0.5):
    """Soft hills between -1 and 1, the largest `scale` metres wide."""
    out = np.zeros((N, N)); amp = 1.0; total = 0
    for o in range(octaves):
        rng = np.random.default_rng(seed * 101 + o); k = int(math.ceil(N * CELL / (scale / 2 ** o))) + 4; g = rng.uniform(-1, 1, (k, k)); f = CELL / (scale / 2 ** o)
        out += amp * nd.map_coordinates(g, np.mgrid[0:N, 0:N] * f + 1, order=3, mode='wrap'); total += amp; amp *= gain
    return out / total * 1.6
def inside(shape): return shapely.contains_xy(shape, XX, ZZ)
def distance(mask): return nd.distance_transform_edt(~mask) * CELL
def ribbon(points):
    """The area of a line that changes its width."""
    parts = []
    for (x0, z0, r0), (x1, z1, r1) in zip(points, points[1:]): parts.append(unary_union([Point(x0, z0).buffer(r0), Point(x1, z1).buffer(r1)]).convex_hull)
    return unary_union(parts)
def curve(points, closed=False, step=40):
    """A soft line through the points (Catmull-Rom)."""
    p = np.array(points, float); n = len(p); out = []
    get = (lambda i: p[i % n]) if closed else (lambda i: p[min(max(i, 0), n - 1)])
    for i in range(n if closed else n - 1):
        a, b, c, d = get(i - 1), get(i), get(i + 1), get(i + 2); m = max(2, int(np.linalg.norm((c - b)[:2]) / step))
        for k in range(m): t = k / m; out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    if not closed: out.append(p[-1])
    return [tuple(q) for q in out]

def masks():
    land = Polygon(curve(COAST, True)); wet = ribbon(curve(NORTH)).union(ribbon(curve(SOUTH)))
    # The coast frays: small bays and points, fewer where a beach is wanted.
    fray = noise(900, 5, 5, 0.55) * 95; calm = np.minimum(distance(inside(BAY.buffer(60))), distance(inside(box(-300, -3400, 1600, -2500)))); fray *= smooth(50, 700, calm)
    d = distance(~inside(land)); e = distance(inside(land)); shore = np.where(inside(land), d, -e) + fray
    return land, wet, shore
def shape():
    """Fixed heights of the plains, where they hold, and how much the mountains are pushed up."""
    land, wet, shore = masks()
    lift = np.zeros((N, N)); xy = np.column_stack([XX.ravel(), ZZ.ravel()])
    for pts, wide in RIDGES:
        # In a zigzag, so that no ridge is straight.
        c = curve([(x, z, h) for x, z, h in pts], step=80); q = np.array(c)
        from scipy.spatial import cKDTree
        far, i = cKDTree(q[:, :2] + np.random.default_rng(len(pts)).normal(0, 45, (len(q), 2))).query(xy); h = q[i, 2].reshape(N, N); far = far.reshape(N, N)
        lift = np.maximum(lift, h * np.exp(-(far / wide * 1.25) ** 2))
    # Where two parts of a ridge meet there must be no crease.
    lift = nd.gaussian_filter(lift, 13) * (1 + 0.35 * noise(1500, 11, 3))
    plain = 2.2 + 2.6 * smooth(200, 2500, shore) + 1.6 * noise(700, 3, 3) * smooth(150, 900, shore) + 9 * smooth(1700, 3600, ZZ) * smooth(100, 1200, shore)
    # Hills roll out into the plain.
    plain += np.clip(lift - 12, 0, 60) * 0.35 * (0.6 + 0.4 * noise(420, 8, 3))
    out = distance(inside(SUBURB.union(FIELD.buffer(30)))); plain = -0.05 + (plain + 0.05) * smooth(20, 520, out)
    level = np.zeros((N, N))
    bend = noise(500, 61, 3) * 110
    for x, z, a, b, h in LEVEL:
        r = np.hypot(np.maximum(np.abs(XX - x) - a + 90, 0), np.maximum(np.abs(ZZ - z) - b + 90, 0)) - 90 + bend; k = smooth(280, 0, r); plain = plain * (1 - k) + h * k; level = np.maximum(level, smooth(420, 60, r))
    bay = distance(inside(BAY)); k = smooth(420, 210, bay); plain = plain * (1 - k) + np.clip(1.4 + shore * 0.022, 0.6, 7) * k; level = np.maximum(level, smooth(330, 170, bay))
    lx, lz, ra, rb, lh = LAKE; w = np.hypot((XX - lx) / ra, (ZZ - lz) / rb) + 0.16 * noise(420, 21, 3); lake = smooth(1.5, 1.12, w)
    # The land rises towards the lake.
    plain = np.where(w < 1.25, lh - 1.0, np.maximum(plain, lh + 2.5 - (w - 1.25) * 34 + 3 * noise(260, 31, 3) * smooth(1.25, 1.8, w)))
    river = distance(inside(wet))
    lift *= (1 - level) * smooth(40, 420, shore) * smooth(30, 700, out) * smooth(30, 520, river)
    return dict(land=land, wet=wet, shore=shore, lift=lift, plain=plain, lake=w, river=river, out=out, level=level, hold=np.maximum(lake, 0))
if __name__ == '__main__':
    s = shape(); fixed = ((s['lift'] < 9) | (s['lake'] < 1.25)).astype(np.float32); base = np.where(s['lake'] < 1.25, LAKE[4] - 1.0, s['plain'])
    for k, a in dict(lift=s['lift'], fixed=fixed, base=base).items(): a.astype('<f4').tofile(WORK / f'{k}.raw')
    print('land', round((s['shore'] > 0).sum() * CELL ** 2 / 1e6, 1), 'km2, mountains', round((fixed == 0).sum() * CELL ** 2 / 1e6, 1), 'km2')

def ground():
    """The finished heights, before anybody builds a road."""
    s = shape(); rough = np.fromfile(WORK / 'rough.raw', '<f4').reshape(N, N).astype(float); lift, plain, shore, w = s['lift'], s['plain'], s['shore'], s['lake']
    carved = np.maximum(rough - plain, 0); soft = nd.gaussian_filter(carved, 1.6); carved = 0.35 * carved + 0.65 * soft
    k = smooth(4, 60, lift); h = plain + carved * 1.02 + lift * 0.46 * k
    # Knolls and gullies too small for the simulation.
    h += k * (noise(170, 41, 3, 0.55) * 5.5 + noise(48, 43, 2) * 1.3)
    # Sand falls gently into the sea, then faster; headlands stand on rock.
    rock = smooth(20, 90, nd.maximum_filter(h, 25)); beach = -1.3 + np.where(shore > 0, 2.9 * (1 - np.exp(-np.maximum(shore, 0) / 26)), np.maximum(-10.5, shore * 0.042 * (1 + 2.5 * rock) - np.maximum(-shore - 120, 0) * 0.03))
    cliff = 140 - 105 * rock; t = smooth(0, 1, shore / cliff); h = np.where(shore > 0, beach * (1 - t) + np.maximum(h, 0.6) * t, beach)
    # Beds of the river and of the lake.
    bed = -7.0 * smooth(0, 26, -(s['river'] - 0) + distance(s['river'] > 0)); bank = smooth(34, 3, s['river']); h = np.where(s['river'] <= 0, np.minimum(h, np.minimum(-1.5, bed)), h * (1 - bank) + np.minimum(h, 0.5) * bank) if True else h
    h = np.where(w < 1.0, LAKE[4] - 0.6 - 9 * smooth(1.0, 0.55, w), np.where(w < 1.12, LAKE[4] - 0.6 + 2.6 * smooth(1.0, 1.12, w), (LAKE[4] + 2) * (1 - smooth(1.12, 1.75, w)) + h * smooth(1.12, 1.75, w)))
    return s, h
