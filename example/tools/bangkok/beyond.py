"""Everything outside the map, seen from afar: ground, the river up and down, streets that go on, and simple houses as far as the haze.
Usage: python beyond.py <Assets>/Models/Bangkok"""
import math, random, sys
from pathlib import Path
import shapely
from shapely import LineString, Point, Polygon, box
from shapely.ops import unary_union
from buildings import BLANK, BAY, CONDO, GLASS, HOTEL, OFFICE, OFFICE_COLORS, PLAIN, ROOF, SHOP, SHOP_COLORS, STOREY
from mesh import Mesh, linear, write
from plan import *
from town import network

FAR = 2300
# The airfield of the game lies in Thonburi, west of the map. Its middle and size, as Assets/Scripts/lib/town.ts moves it.
SHIFT = -1690; FIELD = box(-480 - 115 + SHIFT, -340, -480 + 115 + SHIFT, 340)
SOUTH = Polygon([(-2040, -930), (-1745, -930), (-1900, -1700), (-2350, -2500), (-2450, -3300), (-2800, -3300), (-2700, -2450), (-2230, -1650)])
NORTH = Polygon([(-2055, 1090), (-1820, 1090), (-1980, 1500), (-2450, 2100), (-2500, 3400), (-2750, 3400), (-2700, 2050), (-2200, 1450)])
RUN = box(-530 + SHIFT - 70, -1500, -530 + SHIFT + 70, 1500)

if __name__ == '__main__':
    out = Path(sys.argv[1]); rng = random.Random(41); nodes, edges, gates = network()
    whole = box(X0 - FAR, Z0 - FAR, X1 + FAR, Z1 + FAR); wet = unary_union([SOUTH, NORTH]); land = whole.difference(unary_union([AREA, wet, FIELD]))
    low, houses = {}, {}
    def tile(d, x, z, size): i, j = math.floor(x / size), math.floor(z / size); return d.setdefault(f'Beyond {i} {j}', (((i + .5) * size, 0, (j + .5) * size), Mesh()))[1]
    m = tile(low, 0, 0, 1e5)
    for p in polys(land): m.flat(p, -0.08, linear('#8d8a7f'), (5, 0))
    # Banks of the river and the way to the airfield.
    for p in polys(land):
        for r in (p.exterior, *p.interiors):
            c = list(r.coords)
            for a, b in zip(c, c[1:]):
                q = Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
                if not shapely.dwithin(wet, q, 0.1): continue
                m.wall(a, b, -4, -0.08, linear('#9a958a'), (8, 0), (8, 0)); m.wall(b, a, -4, -0.08, linear('#9a958a'), (8, 0), (8, 0))
    m.flat(box(X0 - 8, -190, X0 + 2, -176), 0.0, linear('#8a8a8a'), (4, 0)); m.flat(box(X0 - 6, -340, X0 + 0.02, 340), -0.04, linear('#8d8a7f'), (4, 0))
    streets = []; barriers = Mesh(); deg = {}
    for g in gates:
        e = next(e for e in edges if g in (e['a'], e['b'])); x, y, z = nodes[g]
        pts = [nodes[e['a']], *e['mid'], nodes[e['b']]]; inner = pts[1] if e['a'] == g else pts[-2]; d = math.dist((x, z), (inner[0], inner[2])) or 1
        dx, dz = (x - inner[0]) / d, (z - inner[2]) / d
        # Straight away from the edge, or nearly so.
        ox, oz = (-1, 0) if x < X0 + 9 else (1, 0) if x > X1 - 9 else (0, -1) if z < Z0 + 9 else (0, 1)
        if dx * ox + dz * oz < 0.6: dx, dz = ox, oz
        w = e['width'] / 2; long = 1900 if e['kind'] > 1 else 260
        if FIELD.buffer(6).intersects(LineString([(x, z), (x + dx * 40, z + dz * 40)])): 
            if abs(z + 183.4) < 3: continue
            long = 0
        yaw = math.atan2(dx, dz)
        if long:
            l = LineString([(x, z), (x + dx * long, z + dz * long)]).difference(wet.buffer(1) if y < 3 else Polygon())
            l = min(getattr(l, 'geoms', [l]), key=lambda q: q.distance(Point(x, z))); (ax, az), (bx, bz) = l.coords[0], l.coords[-1]; streets.append(l.buffer(w + 5))
            n = (dz * w, -dx * w); h = y if y > 3 else -0.03
            m.quad((ax + n[0], h, az + n[1]), (bx + n[0], h, bz + n[1]), (bx - n[0], h, bz - n[1]), (ax - n[0], h, az - n[1]), linear('#8f8f8f'), ((0, 0),) * 4, (0, 1, 0))
            if y > 3:
                for s in (1, -1):
                    a, b = (ax + n[0] * s, az + n[1] * s), (bx + n[0] * s, bz + n[1] * s)
                    for p, q in ((a, b), (b, a)): m.wall(p, q, h - 1.8, h + 0.9, linear('#aaa69c'), (4, 0), (4, 0))
                m.quad((ax + n[0], h - 1.8, az + n[1]), (ax - n[0], h - 1.8, az - n[1]), (bx - n[0], h - 1.8, bz - n[1]), (bx + n[0], h - 1.8, bz + n[1]), linear('#8a867c'), ((4, 0),) * 4, (0, -1, 0))
        # Closed for road works, as somewhere always is.
        k = -w - (1.6 if y < 3 else -0.4); step = 1.5; i = 0
        while k < w + (1.6 if y < 3 else -0.4):
            q = (x + dz * (k + step / 2) + dx * 1.0, z - dx * (k + step / 2) + dz * 1.0); barriers.box((q[0], y, q[1]), (step - 0.04, 0.95, 0.45), linear('#c8321f' if i % 2 else '#e6e2d8'), yaw, (256 * PLAIN, 0)); k += step; i += 1
    streets = unary_union(streets); clear = unary_union([wet.buffer(14), streets, FIELD.buffer(30), RUN, AREA.buffer(5)]); shapely.prepare(clear); shapely.prepare(land)
    count = 0
    for ring_, step, tall in ((420, 21, 0.05), (1100, 36, 0.10), (FAR - 60, 62, 0.2)):
        zone = box(X0 - ring_, Z0 - ring_, X1 + ring_, Z1 + ring_).difference(AREA if step == 21 else box(X0 - last, Z0 - last, X1 + last, Z1 + last)); last = ring_; shapely.prepare(zone); x0, z0, x1, z1 = zone.bounds
        x = x0
        while x < x1:
            z = z0
            while z < z1:
                px, pz = x + rng.uniform(-3, 3), z + rng.uniform(-3, 3); z += step
                if rng.random() < 0.14 or not shapely.contains_xy(zone, px, pz): continue
                w, d = rng.uniform(0.45, 0.8) * step, rng.uniform(0.45, 0.8) * step; yaw = rng.choice((0.0, 0.0, 0.12, -0.2)) + round(px / 400) * 0.17
                if not shapely.contains_xy(land, px, pz) or shapely.dwithin(clear, Point(px, pz), max(w, d) * 0.62): continue
                if rng.random() < tall: st, h, col = rng.choice((OFFICE, CONDO, CONDO, HOTEL, GLASS)), rng.uniform(35, 130 if step > 21 else 90), rng.choice(OFFICE_COLORS); w, d = max(w, 16), max(d, 16)
                else: st, h, col = SHOP, rng.choice((7, 10.5, 14, 14, 17.5, 21)), rng.choice(SHOP_COLORS)
                m = tile(houses, px, pz, 900); c, s = math.cos(yaw), math.sin(yaw); seed = 2 * rng.randrange(1, 60); t = linear(col)
                q = [(px + i * w / 2 * c + j * d / 2 * s, pz - i * w / 2 * s + j * d / 2 * c) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
                for a, b in zip(q, q[1:] + q[:1]):
                    n = max(1, round(math.dist(a, b) / BAY[st])); mx, mz = (a[0] + b[0]) / 2 - px, (a[1] + b[1]) / 2 - pz
                    if ((b[1] - a[1]) * mx - (b[0] - a[0]) * mz) < 0: a, b = b, a
                    m.wall(a, b, -0.1, h, t, (256 * st + seed % 90, 256 * seed + 1), (256 * st + seed % 90 + n, 256 * seed + 1 + round(h / STOREY[st])))
                m.quad((*q[0][:1], h, q[0][1]), (q[1][0], h, q[1][1]), (q[2][0], h, q[2][1]), (q[3][0], h, q[3][1]), linear('#9b978d'), ((256 * ROOF, 256 * seed),) * 4, (0, 1, 0)); count += 1
            x += step
    write(out / 'BeyondGround.glb', low); write(out / 'Beyond.glb', houses); write(out / 'Barriers.glb', {'Barriers': ((0, 0, 0), barriers)}); print(count, 'houses')
