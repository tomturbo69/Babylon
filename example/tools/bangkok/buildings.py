"""Houses from their real footprints. Texture coordinates carry what the shader has to know: u = 256 * style + bays, v = 256 * seed + storeys."""
import math, pickle, random, sys
from multiprocessing import Pool
import numpy as np
import shapely
import shapely.affinity
from shapely import LineString, Point, Polygon, box
from shapely.affinity import rotate, scale, translate
from shapely.ops import unary_union
from shapely.strtree import STRtree
from mesh import Mesh, linear, write
from plan import *
from plan import _cache, _stamp

"""Facade.pbr.glsl has the same list. The first number is the width of a bay, the second the height of a storey."""
SHOP, HOUSE, OFFICE, GLASS, CONDO, HOTEL, MALL, CIVIC, GARAGE, RAW, TEMPLE, DARK = range(12)
BLANK, ROOF, TILES, SHEET, PLAIN, UNIT, AWNING, METAL, GLOW, GRILLE, PLANT = range(14, 25)
BAY = {SHOP: 4.0, HOUSE: 3.6, OFFICE: 3.3, GLASS: 1.5, CONDO: 3.8, HOTEL: 3.6, MALL: 8.0, CIVIC: 3.6, GARAGE: 7.5, RAW: 4.2, TEMPLE: 3.4, DARK: 1.5}
STOREY = {SHOP: 3.4, HOUSE: 3.1, OFFICE: 3.6, GLASS: 4.0, CONDO: 3.1, HOTEL: 3.3, MALL: 5.0, CIVIC: 3.6, GARAGE: 3.0, RAW: 3.3, TEMPLE: 7.0, DARK: 4.0}
GROUND = 4.1
SHOP_COLORS = ['#cfc8b8', '#d9d2c0', '#bfb7a6', '#c9c2b8', '#b9b4aa', '#d8c9a6', '#c7b594', '#a9b8b4', '#b7c4b0', '#d3b8a4', '#a8a49a', '#dcd8cc', '#c4a78e', '#9fb0b8', '#e0d6bd', '#b4aca0', '#c98f78', '#7fa5a0']
OFFICE_COLORS = ['#c9c4b8', '#b8b2a4', '#d6d1c4', '#a39c90', '#bfae96', '#9aa3a6', '#cbbfae', '#8f8a80']
CONDO_COLORS = ['#e2ded2', '#d9cfbc', '#cfc9bf', '#e6e2da', '#c9b79c', '#d5d6d2']
GLASS_COLORS = ['#b3bfc4', '#a9b3b6', '#8f999e', '#aab8b2', '#9aa2aa', '#bcc2c4', '#b0a898']
"""Heights of towers the map does not know, by their number in OpenStreetMap."""
KNOWN = {'32004527': 40, '163681523': 83, '156639194': 134, '30135300': 118, '200890475': 98, '43268017': 40, '25805374': 60, '32005418': 26, '30135300_': 0}
def tone(c, rng, by=0.06):
    r, g, b = (int(c[i:i + 2], 16) for i in (1, 3, 5)); k = 1 + rng.uniform(-by, by); h = [max(0, min(255, int(v * k + rng.uniform(-4, 4)))) for v in (r, g, b)]; return linear('#%02x%02x%02x' % tuple(h))

class Block: pass
def fill(taken, make):
    """Houses for the large yards about which the map knows nothing: rows of them, square to the next street."""
    solid = unary_union([b.shape for b in taken if b.base < 5]); tree = STRtree([r.line for r in LOW if r.kind >= 1]); streets = [r for r in LOW if r.kind >= 1]; rng = random.Random(909); out = []
    rail = unary_union(BTS).buffer(40); high = unary_union([r.line.buffer(r.width / 2 + 3) for r in HIGH]); holy = unary_union([b.shape.buffer(22) for b in taken if b.kind in ('temple', 'church', 'cathedral', 'mosque')])
    room = yard.difference(unary_union([solid.buffer(2.2), rail, high, holy, box(-2050, -140, -1600, -120)])).buffer(-7.5)
    for p in polys(room):
        q = p.buffer(5.5).intersection(yard); c = p.representative_point(); r = streets[tree.nearest(c)]; e = r.line.interpolate(r.line.project(c)); f = r.line.interpolate(max(0, r.line.project(c) - 1)); yaw = math.degrees(math.atan2(e.y - f.y, e.x - f.x)) if e.distance(f) > 0.1 else 0
        t = shapely.affinity.rotate(q, -yaw, origin=(c.x, c.y)); shapely.prepare(t); x0, z0, x1, z1 = t.bounds; z = z0
        while z < z1:
            d = rng.uniform(12, 20); x = x0
            while x < x1:
                w = rng.choice([8, 12, 16, 20, 28]); g = box(x, z, x + w, z + d)
                if shapely.contains(t, g):
                    h = House(); h.id, h.name, h.kind, h.tags = f'{int(x * 7 + z * 131)}', '', 'yes', {}; h.height = 0; a = w * d
                    out.append(make(h, shapely.affinity.rotate(g, yaw, origin=(c.x, c.y)), 0, GROUND + 3.4 * rng.choice([1, 2, 2, 3, 3, 4, 5, 7] if a > 200 else [1, 1, 2, 2, 3]) + 0.9, rng)); x += w + rng.choice([0.0, 0.0, 3.5, 6.0])
                else: x += 3
            z += d + rng.uniform(4.5, 8)
    print(len(out), 'houses in empty yards'); return out
HINDU = '1213674904'
def landmarks(m, d, b):
    """What everybody knows these by, and no map tells."""
    c = b.shape.centroid; gold, stone, dark = linear('#d8a62e'), linear('#ded4c0'), linear('#20262b'); M, L = (256 * METAL, 0), (256 * PLAIN, 0)
    if b.id == '376802715':  # State Tower: a golden dome on a ring of columns, 247 m above the river
        y = b.top; m.lathe((c.x, y, c.y), [(12, 0), (12, 3), (11, 3)], stone, 24, L); m.lathe((c.x, y, c.y), [(11.2, 10), (11.8, 10.4), (11.8, 11.6), (10.6, 11.8)], stone, 24, L)
        for k in range(16): a = k / 16 * 2 * math.pi; m.lathe((c.x + 10.4 * math.cos(a), y, c.y + 10.4 * math.sin(a)), [(0.62, 3), (0.5, 9.6), (0.75, 10.1)], stone, 8, L)
        m.lathe((c.x, y, c.y), [(8.2, 3), (8.2, 11)], linear('#6d5a34'), 20, (256 * GLOW, 0))
        m.lathe((c.x, y + 11.8, c.y), [(10.6 * math.cos(t), 10.6 * math.sin(t)) for t in (i / 10 * math.pi / 2 for i in range(10))] + [(0.9, 10.6), (0.8, 12.4), (0.25, 13), (0.05, 17)], gold, 28, M)
    if b.name.startswith('Sathorn Unique'):  # the unfinished tower: rounded balconies at the corners, a temple on top
        r = list(b.shape.minimum_rotated_rectangle.exterior.coords)[:4]
        for p in r:
            q = shapely.shortest_line(Point(p), b.shape.buffer(-1.5)).coords[-1]
            for k in range(3, int(b.top / 3.3)): m.lathe((q[0], k * 3.3, q[1]), [(0, 0), (4.4, 0), (4.4, 0.9), (4.2, 0.9), (4.2, 0.25), (0, 0.25)], linear('#99938a'), 9, L)
        y = b.top; m.lathe((c.x, y, c.y), [(9, 0), (9, 5), (0, 5)], linear('#a19b90'), 16, L); m.lathe((c.x, y + 13, c.y), [(8.6, 0), (9.2, 0.4), (9.2, 1.6), (0, 1.8)], linear('#a19b90'), 16, L); m.lathe((c.x, y + 14.8, c.y), [(7.4 * math.cos(t), 6.6 * math.sin(t)) for t in (i / 6 * math.pi / 2 for i in range(7))], linear('#8d887e'), 16, L)
        for k in range(12): a = k / 12 * 2 * math.pi; m.lathe((c.x + 7.8 * math.cos(a), y + 5, c.y + 7.8 * math.sin(a)), [(0.55, 0), (0.45, 8)], linear('#aba598'), 7, L)
    if b.name == 'UOB' and b.top > 80 and abs(c.x + 136) < 6:  # the Robot: two eyes with lids, antennas, and nuts on its sides
        r = min((r for r in LOW if r.kind >= 3), key=lambda r: r.line.distance(c)); e = r.line.interpolate(r.line.project(c)); yaw = math.atan2(e.x - c.x, e.y - c.y); sx, sz = math.sin(yaw), math.cos(yaw); steel = linear('#6f777b')
        far = lambda ux, uz: max((x - c.x) * ux + (z - c.y) * uz for x, z in b.shape.exterior.coords); f = far(sx, sz); side = far(sz, -sx); y = b.base + 5.0
        def disc(px, pz, ux, uz, h, rad, deep, col, uv, n=20):
            """A cylinder lying down, looking along (ux, uz)."""
            ring = [(math.cos(k / n * 2 * math.pi) * rad, math.sin(k / n * 2 * math.pi) * rad) for k in range(n + 1)]
            for (a0, b0), (a1, b1) in zip(ring, ring[1:]):
                q = lambda a, b, o: (px + uz * a + ux * o, h + b, pz - ux * a + uz * o)
                m.quad(q(a0, b0, 0), q(a1, b1, 0), q(a1, b1, deep), q(a0, b0, deep), col, (uv,) * 4, np.array((uz * (a0 + a1) / 2, (b0 + b1) / 2, -ux * (a0 + a1) / 2)) / rad); m.add([q(0, 0, deep), q(a0, b0, deep), q(a1, b1, deep)], (ux, 0, uz), col, uv)
        for s in (-1, 1):
            px, pz = c.x + sx * f + sz * 6.2 * s, c.y + sz * f - sx * 6.2 * s; disc(px, pz, sx, sz, y, 3.6, 0.8, steel, M); disc(px, pz, sx, sz, y, 3.0, 1.0, dark, (256 * GLOW, 0)); disc(px, pz, sx, sz, y, 1.5, 1.15, linear('#c9d6da'), M)
            m.box((px + sx * 0.6, y + 1.3, pz + sz * 0.6), (7.4, 0.9, 1.4), steel, yaw, M)
            ax, az = c.x + sz * 7 * s, c.y - sx * 7 * s; m.lathe((ax, b.top, az), [(1.0, 0), (1.0, 1.4), (0.35, 1.8), (0.28, 9), (0.8, 9.2), (0.8, 10), (0.1, 10.4), (0.06, 15)], steel, 10, M)
        for h, o in ((26, 1.5), (42, 1.5), (58, 1)):
            w = [q for q in _around if q.base <= h < q.top]; wide = max((abs((x - c.x) * sz - (z - c.y) * sx) for q in w for x, z in q.shape.exterior.coords), default=side)
            for s in (-1, 1): disc(c.x + sz * s * wide, c.y - sx * s * wide, sz * s, -sx * s, h, 2.6, 0.7, steel, M, 6); disc(c.x + sz * s * wide, c.y - sx * s * wide, sz * s, -sx * s, h, 1.2, 1.3, linear('#4a5054'), M, 12)
    if b.name == 'Assumption Cathedral' and b.top > 24 and b.shape.area < 60:  # the towers: white bands and pointed roofs
        x0, z0, x1, z1 = b.shape.bounds; w = max(x1 - x0, z1 - z0) / 2; r = list(b.shape.minimum_rotated_rectangle.exterior.coords); yaw = math.atan2(r[1][0] - r[0][0], r[1][1] - r[0][1])
        for y in (8, 16, 22, b.top - 0.4): m.box((c.x, y, c.y), (w * 1.75, 0.7, w * 1.75), linear('#e8e0d0'), yaw, L)
        m.lathe((c.x, b.top, c.y), [(w * 0.9, 0.3), (w * 0.75, 2.2), (0.12, 6.4), (0.1, 8.4)], linear('#8d4a38'), 8, L)
    if b.id == HINDU:  # the Hindu temple of Silom: a stepped tower full of colour over its gate
        r = list(b.shape.minimum_rotated_rectangle.exterior.coords); e = max(zip(r, r[1:]), key=lambda q: math.dist(*q)); yaw = -math.atan2(e[1][1] - e[0][1], e[1][0] - e[0][0]); ux, uz = math.cos(yaw), -math.sin(yaw); rng = random.Random(5)
        gay = [linear(q) for q in ('#5b93a8', '#c97186', '#6a9a78', '#d3a859', '#b9665a', '#8a75a3', '#e3d5b6', '#7eb0a9')]; cream = linear('#ead9b4'); at = lambda a, o, y: (c.x + ux * a - uz * o, y, c.y + uz * a + ux * o)
        w, t, y = 9.6, 6.6, b.top
        m.box(at(0, 0, 0), (w + 0.8, y + 0.4, t + 0.8), cream, yaw, L); y += 0.4
        for k in range(6):
            h = 2.35 - k * 0.17; m.box(at(0, 0, y), (w - 0.7, h, t - 0.7), gay[(k * 3 + 1) % 8], yaw, L)
            # Cornice, and in front of the wall small columns, niches and turrets.
            m.box(at(0, 0, y + h - 0.32), (w + 0.1, 0.2, t + 0.1), cream, yaw, L, bottom=True); m.box(at(0, 0, y + h - 0.12), (w - 0.25, 0.14, t - 0.25), gay[(k * 5 + 4) % 8], yaw, L)
            for along_, deep, turned in ((w, t, False), (t, w, True)):
                n = max(3, int(along_ / 0.85))
                for s in (-1, 1):
                    for i in range(n):
                        a = (i + 0.5) / n * along_ - along_ / 2; p = at(s * (deep / 2 - 0.16), a, y) if turned else at(a, s * (deep / 2 - 0.16), y); col = rng.choice(gay); q = h - 0.34
                        if i % 2: d.lathe(p, [(0.13, 0), (0.09, 0.12), (0.09, q - 0.12), (0.16, q)], cream, 6, L)
                        else: d.lathe(p, [(0.26, 0), (0.3, q * 0.18), (0.17, q * 0.42), (0.24, q * 0.62), (0.1, q * 0.74), (0.14, q * 0.86), (0.02, q)], col, 7, L)
            for sa in (-1, 1):
                for so in (-1, 1): m.lathe(at(sa * (w / 2 - 0.45), so * (t / 2 - 0.45), y + h), [(0.42, 0), (0.46, 0.3), (0.34, 0.62), (0.05, 1.0)], gay[(k + 2) % 8], 8, L)
            y += h; w -= 1.05; t -= 0.78
        # A barrel vault with a row of golden pots.
        n = 10; R = t / 2
        for i in range(n):
            a0, a1 = i / n * math.pi, (i + 1) / n * math.pi; f = lambda a, x: at(x, math.cos(a) * R, y + math.sin(a) * R * 1.25); g = (a0 + a1) / 2; no = np.array((-uz * math.cos(g), math.sin(g), ux * math.cos(g))); m.quad(f(a0, -w / 2), f(a0, w / 2), f(a1, w / 2), f(a1, -w / 2), gay[0] if i % 2 else gay[3], (L,) * 4, no)
            for s in (-1, 1): m.add([at(s * w / 2, 0, y), f(a0, s * w / 2), f(a1, s * w / 2)], (ux * s, 0, uz * s), gay[4], L)
        for i in range(5): m.lathe(at((i - 2) * w / 5.4, 0, y + R * 1.25 - 0.05), [(0.2, 0), (0.27, 0.22), (0.1, 0.45), (0.17, 0.62), (0.02, 1.25)], gold, 9, M)
def untangle(blocks):
    """No part twice, no two houses in one place, and towers begin on the roof below them."""
    seen, out = set(), []
    for b in blocks:
        if b.part and b.id in seen: continue
        seen.add(b.id); out.append(b)
    tree = STRtree([b.shape for b in out]); dead = set()
    for i, b in enumerate(out):
        for k in tree.query(b.shape):
            o = out[k]
            if k == i or i in dead or k in dead or min(b.top, o.top) - max(b.base, o.base) < 0.3: continue
            a = b.shape.intersection(o.shape).area
            if a < 0.5: continue
            if o.base <= b.base + 0.01 and o.top >= b.top - 0.01:
                # The larger one swallows what it covers of this.
                if (o.base, o.top) == (b.base, b.top) and o.shape.area < b.shape.area: continue
                rest = max(polys(b.shape.difference(o.shape.buffer(0.01, join_style='mitre')).buffer(-0.4, join_style='mitre').buffer(0.4, join_style='mitre')), key=lambda p: p.area, default=Polygon())
                if rest.area < max(12, 0.08 * b.shape.area): dead.add(i)
                else: b.shape = rest.simplify(0.05)
            elif b.base < o.base < b.top < o.top and a > 0.97 * o.shape.area: o.base = b.top - (0.9 if b.top - b.base > 8 else 0)
    print(len(blocks) - len(out), 'doubled parts,', len(dead), 'houses inside others'); return [b for i, b in enumerate(out) if i not in dead]
_blocks = Path(tempfile.gettempdir()) / 'neon-bay-blocks.pickle'
def survey():
    """Style, height, colour and final outline of every house."""
    lines = STRtree([r.line for r in LOW]); parts = STRtree([p.shape for p in PARTS]); out = []
    def make(h, shape, base, top, rng, style=None, color=None):
        b = Block(); b.id, b.name, b.kind, b.tags = h.id, h.name, h.kind, h.tags; b.shape, b.base, b.top, b.seed = shape, base, top, rng.randrange(1, 16) * 2; b.color = color; b.style = style; b.part = 'building:part' in h.tags
        return b
    rails = unary_union(BTS).buffer(10)
    for h in HOUSES:
        rng = random.Random(int(h.id) if h.id.isdigit() else hash((round(h.shape.centroid.x), round(h.shape.centroid.y))))
        s = h.shape
        # Stations are made by works.py.
        if h.kind == 'train_station' or s.intersection(rails).area > 0.3 * s.area: continue
        inside = [PARTS[k] for k in parts.query(s) if PARTS[k].shape.representative_point().within(s) or PARTS[k].shape.intersection(s).area > 0.5 * PARTS[k].shape.area]
        if h.id == HINDU: inside = []  # Its tower is made below.
        near = [LOW[k] for k in lines.query(s.buffer(14))]
        cut = [r.line.buffer(r.width / 2 + (2.2 if r.kind > 1 else 0.7 if r.kind else 0.15)) for r in near]
        if cut and h.kind not in ('temple', 'church', 'cathedral'):
            t = s.difference(unary_union(cut)); t = max(polys(t), key=lambda p: p.area, default=Polygon())
            # A road drawn through a house on the map would leave a splinter.
            if t.area < 0.45 * s.area or t.area < 10: continue
            s = t.simplify(0.15)
        if s.interiors: s = Polygon(s.exterior, [i for i in s.interiors if Polygon(i).area > 25])
        if not s.is_valid or s.geom_type != 'Polygon': continue
        a = s.area; e = h.height or KNOWN.get(h.id, 0)
        if inside and sum(p.shape.area for p in inside) > 0.35 * a:
            low = min((p.base for p in inside), default=0)
            for p in inside:
                top = p.height or 20
                if top - p.base < 0.5: continue
                b = make(p, p.shape, p.base, top, rng); b.whole = h; b.name = h.name; out.append(b)
            if low > 1 or unary_union([p.shape for p in inside]).area < 0.8 * a: b = make(h, s, 0, e if e and e < 60 else max(8.0, min(26.0, low or 18))  , rng); b.whole = h; out.append(b)
            continue
        if not e:
            front = min((r.line.distance(s) for r in near if r.kind > 1), default=99) < 14
            if h.kind == 'house': e = rng.choice([6.6, 6.9, 7.2, 9.8])
            elif h.kind in ('temple', 'church', 'cathedral'): e = 11
            elif a < 60: e = rng.choice([4, 7, 7.5, 10.5])
            elif a < 260: e = GROUND + 3.4 * rng.choice([2, 2, 3, 3, 4] if front else [1, 2, 2, 3, 3]) + 0.9
            elif a < 900: e = GROUND + 3.4 * rng.choice([2, 3, 3, 4, 5, 6] if front else [1, 2, 2, 3, 4]) + 0.9
            else: e = rng.choice([12, 16, 19, 23, 26]) if h.kind not in ('warehouse', 'industrial') else 9
        if e > 90 and a > 1500:
            # The map knows only the outline of the whole plot; the tower stands on a base.
            slim = s
            while slim.area > 0.42 * a and slim.area > 900: slim = max(polys(slim.buffer(-1.5, join_style='mitre')), key=lambda p: p.area, default=Polygon())
            if slim.area > 500: b = make(h, slim.simplify(0.3), rng.choice([24.0, 28.0, 32.0]), e, rng); b.whole = h; out.append(b); e = b.base
        b = make(h, s, 0, max(3.2, e), rng); b.whole = h; out.append(b)
    out = untangle(out); out += fill(out, make)
    group = {}
    for b in out:
        rng = random.Random(b.seed * 977 + int(b.shape.area)); a, t, k = b.shape.area, b.top - b.base, b.kind; tall = b.top
        n = b.name
        if 'Sathorn Unique' in n: b.style, b.color = RAW, '#a8a296'
        elif 'MahaNakhon' in n or 'Mahanakhon' in n or (b.part and abs(b.shape.centroid.x + 35) < 40 and abs(b.shape.centroid.y + 125) < 45): b.style, b.color = DARK, '#7e858c'
        elif 'State Tower' in n: b.style, b.color = CONDO, '#d8cdb8'
        elif 'Empire' in n: b.style, b.color = GLASS, '#a4a9ad'
        elif n == 'UOB' and abs(b.shape.centroid.x + 136) < 6 and abs(b.shape.centroid.y + 448) < 6: b.style, b.color = OFFICE, '#b4b9bb'
        elif 'Assumption Cathedral' in n: b.style, b.color = CIVIC, '#b9674e'
        elif 'Unique' in n: b.style, b.color = RAW, '#a8a296'
        elif k == 'temple' and b.id.startswith('12136749'): b.style, b.color = CIVIC, '#e6d3ae'
        elif k in ('temple',): b.style, b.color = TEMPLE, '#f0ece0'
        elif k in ('church', 'cathedral'): b.style, b.color = CIVIC, '#c9806a'
        elif k in ('parking', 'garages'): b.style, b.color = GARAGE, '#b9b4aa'
        elif tall < 13 and (k == 'house' or a < 90 and k in ('yes', 'residential')): b.style, b.color = HOUSE, rng.choice(SHOP_COLORS)
        elif tall > 34:
            if k in ('apartments', 'residential', 'condominium', 'dormitory'): b.style, b.color = CONDO, rng.choice(CONDO_COLORS)
            elif k == 'hotel' or 'Hotel' in n: b.style, b.color = HOTEL, rng.choice(CONDO_COLORS)
            elif k in ('hospital', 'school', 'university', 'college'): b.style, b.color = CIVIC, rng.choice(['#e4e2da', '#d8d9d4', '#e6dfcf'])
            else:
                b.style = rng.choice([GLASS, GLASS, OFFICE, CONDO, HOTEL, DARK]) if tall > 60 else rng.choice([OFFICE, OFFICE, GLASS, CONDO, HOTEL]); b.color = rng.choice(GLASS_COLORS if b.style in (GLASS, DARK) else OFFICE_COLORS if b.style == OFFICE else CONDO_COLORS)
        elif k in ('school', 'hospital', 'university', 'college', 'kindergarten', 'civic', 'government', 'train_station', 'dormitory'): b.style, b.color = CIVIC, rng.choice(['#e4e2da', '#d8d9d4', '#e6dfcf', '#d9e0dc', '#e8d9b8'])
        elif k in ('retail', 'mall') and a > 1500: b.style, b.color = MALL, rng.choice(['#d8d6d0', '#c4bfb6', '#e2dfd8'])
        elif k in ('warehouse', 'industrial'): b.style, b.color = BLANK, '#a8a8a0'
        elif a > 1100 and tall < 24 and rng.random() < 0.12: b.style, b.color = GARAGE, '#b9b4aa'
        elif a > 900 or tall > 25: b.style, b.color = rng.choice([OFFICE, OFFICE, CONDO, HOTEL, CIVIC, SHOP]), rng.choice(OFFICE_COLORS)
        else: b.style, b.color = SHOP, rng.choice(SHOP_COLORS)
        # All parts of a tower look alike, but the lowest may be of stone.
        w = getattr(b, 'whole', None); key = n or (w and w.id != 'r' and w.id)
        if key and max(b.top, group.get(key, (0, 0, 0))[2]) > 38 and b.style not in (RAW, TEMPLE):
            if key not in group or b.top > 38 > group[key][2]: group[key] = (b.style, b.color, b.top)
            elif not (b.base == 0 and b.top < 38): b.style, b.color, _ = group[key]
        b.tint = tone(b.color, rng, 0.02 if key in group else 0.06); b.rng = rng
    return [b for b in out if b.shape.area > 8]

def roof_of(b):
    """What is under this height behind the walls of a house cannot be seen from outside."""
    return b.top - (1.6 if b.style == TEMPLE else 0.1 if b.style == HOUSE or b.top - b.base <= 8 else 0.95)

def covered(p, q, normal, base, near):
    """Cuts a wall where the houses against it begin and end: (from, to, height up to which it is hidden) along the wall."""
    d = math.dist(p, q); nx, nz = normal[0] * 0.06, normal[1] * 0.06; line = LineString([(p[0] + nx, p[1] + nz), (q[0] + nx, q[1] + nz)]); spans = []; cuts = {0.0, d}
    for o in near:
        if o.shape.distance(line) > 0: continue
        for g in getattr(line.intersection(o.shape), 'geoms', None) or [line.intersection(o.shape)]:
            if g.geom_type != 'LineString' or g.length < 0.02: continue
            a, b = sorted(math.dist(c, line.coords[0]) for c in (g.coords[0], g.coords[-1])); spans.append((a, b, o.base, roof_of(o))); cuts |= {a, b}
    out = []; cuts = sorted(cuts)
    for a, b in zip(cuts, cuts[1:]):
        if b - a < 0.02: continue
        h, m = base, (a + b) / 2
        for lo, hi in sorted((y0, y1) for s0, s1, y0, y1 in spans if s0 <= m <= s1):
            if lo <= h + 0.1: h = max(h, hi)
        # Slivers go with the piece next to them of which more shows.
        if out and (abs(out[-1][2] - h) < 0.05 or min(b - a, out[-1][1] - out[-1][0]) < 0.25): out[-1] = (out[-1][0], b, min(out[-1][2], h))
        else: out.append((a, b, h))
    if out: out[0] = (0.0, *out[0][1:]); out[-1] = (out[-1][0], d, out[-1][2])
    return out

def facade(m, b, blocks, tree, streets):
    """Walls that show. Returns those that look at a street, as (a, b, bays, floors)."""
    st = b.style; bay, storey = BAY.get(st, 4.0), STOREY.get(st, 3.4)
    fronts = []; parapet = 0.9 if b.top - b.base > 8 and st not in (TEMPLE, HOUSE) else 0.0; roof = b.top - parapet
    ground = b.base == 0 and st in (SHOP, OFFICE, CONDO, HOTEL, MALL, GLASS, DARK)
    g = GROUND + (1.6 if st in (MALL, GLASS, DARK) and b.top > 15 else 0) if ground and roof > GROUND + 2 else 0
    floors = max(1, round((roof - b.base - g) / storey)); near = [blocks[k] for k in tree.query(b.shape.buffer(0.2)) if blocks[k] is not b and blocks[k].top > b.base]
    for hole, r in enumerate((b.shape.exterior, *b.shape.interiors)):
        c = list(shapely.orient_polygons(Polygon(r)).exterior.coords)[::-1 if hole else 1]
        s = b.seed % 7
        pieces = []
        for p, q in zip(c, c[1:]):
            d = math.dist(p, q)
            if d < 0.01: continue
            nx, nz = (q[1] - p[1]) / d, -(q[0] - p[0]) / d; to = lambda s: (p[0] + (q[0] - p[0]) * s / d, p[1] + (q[1] - p[1]) * s / d)
            pieces += [(to(s0), to(s1), s1 - s0, nx, nz, h, s0 > 0 or s1 < d) for s0, s1, h in covered(p, q, (nx, nz), b.base, near)]
        for p, q, d, nx, nz, hidden, part in pieces:
            if hidden >= b.top - 0.05: continue
            n = max(1, round(d / bay)); u0 = s % 100; s += n
            mid = ((p[0] + q[0]) / 2 + nx * 3, (p[1] + q[1]) / 2 + nz * 3)
            open_ = hidden < b.base + 0.5 and streets(mid[0], mid[1], 13)
            seed = b.seed + (1 if ground and open_ and st != HOUSE else 0); V = 256 * seed; tint = b.tint
            if hidden > b.base + 0.5 and d > 1.1 and roof - hidden > storey * 1.5 and st not in (TEMPLE, HOUSE):
                # Windows begin on the first floor above the neighbour's roof.
                h = (roof - b.base - g) / floors; f = max(0, math.ceil((hidden - b.base - g) / h + 0.15)); y = b.base + g + f * h
                m.wall(p, q, hidden, y, tint, (256 * BLANK + u0, V + hidden), (256 * BLANK + u0 + n, V + y)); m.wall(p, q, y, roof, tint, (256 * st + u0, V + 1 + f), (256 * st + u0 + n, V + 1 + floors))
                if parapet: m.wall(p, q, roof, b.top, tint, (256 * BLANK + u0, V + roof), (256 * BLANK + u0 + n, V + b.top))
                continue
            if hidden > b.base + 0.5 or d < 1.1:
                m.wall(p, q, hidden, b.top, tint, (256 * BLANK + u0, V + hidden), (256 * BLANK + u0 + n, V + b.top)); continue
            U = 256 * st + u0; y = b.base
            if g: m.wall(p, q, y, y + g, tint, (U, V), (U + n, V + 0.999)); y += g
            m.wall(p, q, y, roof, tint, (U, V + 1), (U + n, V + 1 + floors))
            if parapet: m.wall(p, q, roof, b.top, tint, (256 * BLANK + u0, V + roof), (256 * BLANK + u0 + n, V + b.top))
            if open_ and d > 2.5 and b.base == 0: fronts.append((p, q, n, floors, g, (roof - b.base - g) / floors, (nx, nz)))
    return fronts, roof, parapet

def pitched(m, b, rng):
    """A gable or hip roof over the smallest rectangle around the house."""
    r = b.shape.minimum_rotated_rectangle
    if r.geom_type != 'Polygon' or b.shape.area < 0.88 * r.area: return False
    c = list(shapely.orient_polygons(r, exterior_cw=False).exterior.coords)[:4]
    if math.dist(c[0], c[1]) < math.dist(c[1], c[2]): c = c[1:] + c[:1]
    a = np.array([(p[0], p[1]) for p in c]); mid = a.mean(0); L, W = a[1] - a[0], a[3] - a[0]; l, w = np.linalg.norm(L), np.linalg.norm(W)
    if w > 16 or w < 2.5: return False
    L, W = L / l, W / w; e = 0.55; l, w = l / 2 + e, w / 2 + e; h = w * rng.uniform(0.42, 0.62); y = b.top - 0.1
    q = lambda i, k, up: (mid[0] + L[0] * i + W[0] * k, y + up, mid[1] + L[1] * i + W[1] * k)
    hip = rng.random() < 0.5 and l > w * 1.15; k = w * 0.9 if hip else 0.0; low = -0.35
    style = TILES if rng.random() < 0.55 else SHEET; col = linear(rng.choice(['#8a4a34', '#9c5a3c', '#7a3f30', '#5f7466', '#7d5a48', '#a0623f'] if style == TILES else ['#8e8b84', '#7a7f80', '#5f7f70', '#6f8ea0', '#8f5f48', '#9a9a92'])); S = 256 * style; slope = math.hypot(w, h)
    if not hip:
        for s in (-1, 1): m.quad(q(-l * s, -w * s, low), q(-l * s, 0, h), q(l * s, 0, h), q(l * s, -w * s, low), linear('#a08f78'), ((256 * PLAIN, 0),) * 4, np.array((W[0] * s * h, -w, W[1] * s * h)) / math.hypot(w, h))
    for s in (-1, 1): m.quad(q(-l * s, -w * s, low), q(l * s, -w * s, low), q((l - k) * s, 0, h), q(-(l - k) * s, 0, h), col, ((S, 0), (S + 2 * l, 0), (S + 2 * l - k, slope), (S + k, slope)))
    for s in (-1, 1):
        if hip: t = [q(l * s, -w * s, low), q(l * s, w * s, low), q((l - k) * s, 0, h)]; n = np.cross(np.subtract(t[2], t[0]), np.subtract(t[1], t[0])); m.add(t, n / np.linalg.norm(n), col, [(S, 0), (S + 2 * w, 0), (S + w, slope)])
        else:
            t = [q((l - e) * s, -(w - e) * s, 0), q((l - e) * s, (w - e) * s, 0), q((l - e) * s, 0, h * (1 - e / w))]
            for o in (1, -1): m.add(t, (L[0] * s * o, 0, L[1] * s * o), b.tint, (256 * BLANK + 1, 256 * b.seed + b.top))
    # Boards under the eaves.
    m.quad(q(-l, -w, low), q(-l, w, low), q(l, w, low), q(l, -w, low), linear('#a08f78'), ((256 * PLAIN, 0),) * 4, (0, -1, 0))
    return True

def temple(m, b, rng):
    """Three roofs of glazed tiles, one above the other, with golden edges and curved finials."""
    r = b.shape.minimum_rotated_rectangle; c = list(shapely.orient_polygons(r, exterior_cw=False).exterior.coords)[:4]
    if math.dist(c[0], c[1]) < math.dist(c[1], c[2]): c = c[1:] + c[:1]
    a = np.array([(p[0], p[1]) for p in c]); mid = a.mean(0); L, W = a[1] - a[0], a[3] - a[0]; l0, w0 = np.linalg.norm(L), np.linalg.norm(W); L, W = L / l0, W / w0
    orange, green_, gold = linear('#c8571e'), linear('#1f6b48'), linear('#d9a636'); y = b.top - 1.5; S = 256 * TILES
    for t in range(3):
        l, w = l0 / 2 * (1.06 - 0.17 * t), w0 / 2 * (1.12 - 0.13 * t); foot, h = y + t * w0 * 0.10, w * 1.25
        q = lambda i, k, up: (mid[0] + L[0] * i + W[0] * k, foot + up, mid[1] + L[1] * i + W[1] * k)
        for s in (-1, 1):
            for (k0, y0, k1, y1, c0) in ((w, 0, w * 0.55, h * 0.34, green_), (w * 0.55, h * 0.34, 0, h, orange)):
                m.quad(q(-l * s, -k0 * s, y0), q(l * s, -k0 * s, y0), q(l * s, -k1 * s, y1), q(-l * s, -k1 * s, y1), c0, ((S, 0), (S + 2 * l, 0), (S + 2 * l, 3), (S, 3)))
            if t == 0: m.quad(q(-l, -w, 0), q(-l, w, 0), q(l, w, 0), q(l, -w, 0), linear('#7a3b28'), ((256 * PLAIN, 0),) * 4, (0, -1, 0))
            m.add([q(l * s * 0.985, -w * s, 0), q(l * s * 0.985, w * s, 0), q(l * s * 0.985, 0, h)], (L[0] * s, 0, L[1] * s), gold, (256 * PLAIN, 0))
            for e in (-1, 1): m.tube([q(l * s, e * w, 0), q(l * s, e * w * 0.55, h * 0.34), q(l * s, 0, h)], 0.14, gold, 4, (256 * METAL, 0))
            m.tube([q(l * s, 0, h), q(l * s * 1.01, 0, h + 0.8), q(l * s * 1.05, 0, h + 1.5), q(l * s * 1.03, 0, h + 2.2)], 0.09, gold, 4, (256 * METAL, 0))

def on_roof(m, b, roof, rng, detail):
    """Lift houses, steel water tanks, cooling towers and beacons."""
    p = b.shape.buffer(-1.6)
    if p.is_empty: return
    a = b.shape.area; r = b.shape.minimum_rotated_rectangle; c = list(r.exterior.coords); yaw = math.atan2(c[1][0] - c[0][0], c[1][1] - c[0][1]) if len(c) > 2 else 0; x0, z0, x1, z1 = p.bounds
    def spot(room):
        q = b.shape.buffer(-room)
        for _ in range(8):
            x, z = rng.uniform(x0, x1), rng.uniform(z0, z1)
            if not q.is_empty and shapely.contains_xy(q, x, z): return x, z
        return None
    tall = b.top > 34
    if a > 70 and b.style != HOUSE:
        for _ in range(1 if a < 700 else 2):
            q = spot(2.4 if not tall else 4.5)
            if q: h = rng.uniform(2.4, 3.2) if not tall else rng.uniform(4, 7); s = 1 if not tall else min(4, math.sqrt(a) / 9); m.box((q[0], roof, q[1]), (3.2 * s, h, 3.8 * s), b.tint, yaw, (256 * BLANK + 2, 256 * b.seed + roof))
    if tall:
        q = b.shape.centroid
        if shapely.contains_xy(b.shape, q.x, q.y): m.tube([(q.x, roof, q.y), (q.x, b.top + rng.uniform(6, 14), q.y)], 0.12, linear('#c9c9c9'), 4, (256 * METAL, 0)); m.box((q.x + 1.2, b.top + 1.0, q.y), (0.5, 0.5, 0.5), (255, 24, 16), 0, (256 * GLOW, 0))
        for _ in range(int(min(6, a / 250))):
            q = spot(3)
            if q: m.box((q[0], roof, q[1]), (3.0, 2.4, 3.0), linear('#b8bab4'), yaw, (256 * PLANT, 0))
    else:
        for _ in range(rng.choice([0, 1, 1, 2]) if b.style in (SHOP, HOUSE, OFFICE, CONDO) and a > 35 else 0):
            q = spot(1.2)
            if q: detail.lathe((q[0], roof, q[1]), [(0.55, 0.5), (0.62, 0.55), (0.62, 2.0), (0.0, 2.25)], linear('#c4c8ca'), 7, (256 * METAL, 0)); [detail.box((q[0] + i, roof, q[1] + k), (0.07, 0.5, 0.07), linear('#6d6d6a'), 0, (256 * PLAIN, 0)) for i in (-0.4, 0.4) for k in (-0.4, 0.4)]
        for _ in range(int(min(5, a / 60))):
            q = spot(1.0)
            if q and b.style != HOUSE: detail.box((q[0], roof, q[1]), (0.85, 0.62, 0.34), linear('#d2d1ca'), yaw, (256 * UNIT, 0))

def dress(m, signs, b, front, rng, sign, main):
    """Balconies, air conditioners, grilles, awnings and signs on one front."""
    p, q, n, floors, g, h, (nx, nz) = front; d = math.dist(p, q); ux, uz = (q[0] - p[0]) / d, (q[1] - p[1]) / d; w = d / n; yaw = math.atan2(-nx, -nz)
    at = lambda s, out, y: (p[0] + ux * s + nx * out, y, p[1] + uz * s + nz * out)
    shop = b.style == SHOP; white, grey = linear('#d8d6ce'), linear('#8d8a84')
    if g:
        # Awnings and boards over the shops; two or three bays may belong to one shop.
        i = 0
        while i < n:
            k = min(n - i, rng.choice([1, 1, 1, 2, 2, 3])); wide = k * w; s = (i + k / 2) * w; i += k
            if wide < 2: continue
            roll = rng.random()
            if roll < 0.72 or not shop: sign(signs, 'wide', at(s, 0.16, g - 0.52 if shop else g - 0.7), min(wide - 0.3, 9), 0.98 if shop else 1.3, yaw, rng)
            if shop and rng.random() < 0.5:
                c = linear(rng.choice(['#b8322a', '#1f6f4a', '#2a5f9a', '#c9c4b8', '#d98a2a', '#7a7a78', '#3f8f8a'])); a0, a1, a2, a3 = at(s - wide / 2 + 0.1, 1.9, g - 1.45), at(s + wide / 2 - 0.1, 1.9, g - 1.45), at(s + wide / 2 - 0.1, 0.05, g - 0.98), at(s - wide / 2 + 0.1, 0.05, g - 0.98)
                U = 256 * AWNING; m.quad(a0, a1, a2, a3, c, ((U, 0), (U + wide, 0), (U + wide, 1), (U, 1)), (nx * 0.24, 0.97, nz * 0.24)); m.quad(a1, a0, a3, a2, c, ((U + wide, 0), (U, 0), (U, 1), (U + wide, 1)), (-nx * 0.24, -0.97, -nz * 0.24))
                b0, b1 = at(s - wide / 2 + 0.1, 1.9, g - 1.7), at(s + wide / 2 - 0.1, 1.9, g - 1.7); m.quad(b0, b1, a1, a0, c, ((U, 0), (U + wide, 0), (U + wide, .2), (U, .2)), (nx, 0, nz)); m.quad(b1, b0, a0, a1, c, ((U, 0), (U + wide, 0), (U + wide, .2), (U, .2)), (-nx, 0, -nz))
            if rng.random() < (0.55 if shop else 0.12): hh = rng.uniform(2.6, 4.6); sign(signs, 'tall', at(s + wide / 2 - 0.25, 0.85, g + 0.3 + hh / 2), hh * 0.25, hh, yaw + math.pi / 2, rng)
    if b.style not in (SHOP, HOUSE) or b.top > 30: return
    if not main and rng.random() < 0.75: return
    kind = [rng.random() for _ in range(3)]; per_bay = shop and rng.random() < 0.5
    for f in range(min(floors, 7)):
        y = g + f * h
        for i in range(n):
            if per_bay: kind = [random.Random(b.seed * 131 + i * 17 + k).random() for k in range(3)]
            s = (i + 0.5) * w; roll = rng.random()
            if kind[0] < 0.42 and g and w > 2.4:
                # Balcony: slab, parapet or railing, washing or plants on it.
                m.box(at(s, 0.55, y - 0.06), (w - 0.12, 0.14, 1.1), b.tint, yaw, (256 * PLAIN, 0), bottom=True, back=False)
                if kind[1] < 0.5: m.box(at(s, 1.06, y + 0.08), (w - 0.12, 0.92, 0.08), b.tint, yaw, (256 * PLAIN, 0), back=False)
                else:
                    a0, a1 = at(s - w / 2 + 0.06, 1.08, y + 0.08), at(s + w / 2 - 0.06, 1.08, y + 0.08); U = 256 * GRILLE; top = y + (1.0 if kind[2] < 0.6 else h - 0.25)
                    for o in (1, -1): m.quad(a0 if o > 0 else a1, a1 if o > 0 else a0, ((a1 if o > 0 else a0)[0], top, (a1 if o > 0 else a0)[2]), ((a0 if o > 0 else a1)[0], top, (a0 if o > 0 else a1)[2]), grey, ((U, 0), (U + w, 0), (U + w, top - y), (U, top - y)), (nx * o, 0, nz * o))
                if roll < 0.35: m.box(at(s + rng.uniform(-w / 4, w / 4), 0.62, y + 0.08), (0.8, 0.6, 0.32), white, yaw, (256 * UNIT, 0), back=False)
                elif roll < 0.55: c = linear(rng.choice(['#3f7a3a', '#4f8a44', '#2f6a34'])); [m.box(at(s + e, 0.9, y + 0.1), (0.4, rng.uniform(0.5, 1.1), 0.4), c, yaw + e, (256 * PLAIN, 0), back=False) for e in (-0.9, -0.3, 0.6)]
            else:
                if roll < 0.42: m.box(at(s + rng.choice([-1, 1]) * w * 0.3, 0.24, y + 0.35), (0.82, 0.6, 0.32), white, yaw, (256 * UNIT, 0), bottom=True, back=False)
                if kind[2] < 0.3 and roll > 0.3:
                    U = 256 * GRILLE; m.quad(at(s - w * 0.36, 0.3, y + 0.7), at(s + w * 0.36, 0.3, y + 0.7), at(s + w * 0.36, 0.3, y + 2.6), at(s - w * 0.36, 0.3, y + 2.6), grey, ((U, 0), (U + w * .7, 0), (U + w * .7, 1.9), (U, 1.9)), (nx, 0, nz))
                    m.box(at(s, 0.33, y + 2.62), (w * 0.8, 0.06, 0.66), linear('#7f8a86'), yaw, (256 * PLAIN, 0), bottom=True, back=False)
        # Rain pipes and cables down the wall.
    if rng.random() < 0.6: m.box(at(0.25, 0.08, 0.2), (0.11, g + floors * h - 0.3, 0.11), linear('#a8b4ba'), yaw, (256 * PLAIN, 0), back=False)

"""Cells of the picture of signs, see signs.html: left, bottom, right, top."""
WIDE = [((i % 4) / 4, 1 - (i // 4 + 1) / 16, (i % 4 + 1) / 4, 1 - (i // 4) / 16) for i in range(32)]
TALL = [(i / 16, 0.25, (i + 1) / 16, 0.5) for i in range(16)]
POSTER = [((i % 4) / 4, 0.25 - (i // 4 + 1) / 8, (i % 4 + 1) / 4, 0.25 - (i // 4) / 8) for i in range(8)]
"""Cells of the picture with the names of stations and streets, 4 by 16."""
NAME = [((i % 4) / 4, 1 - (i // 4 + 1) / 16, (i % 4 + 1) / 4, 1 - (i // 4) / 16) for i in range(64)]
def sign(m, kind, at, w, h, yaw, rng, cell=None):
    """A lit box with a picture on both broad sides. The narrow sides have texture coordinates below 0."""
    rects = {'wide': WIDE, 'tall': TALL, 'poster': POSTER, 'name': NAME}[kind]; l, b, r, t = rects[rng.randrange(len(rects)) if cell is None else cell]; e = 0.0008; l, b, r, t = l + e, b + e, r - e, t - e
    if kind == 'wide' and w / h < 3.6 and cell is None: pass
    x, y, z = at; s, c = math.sin(yaw), math.cos(yaw); D = 0.09
    q = lambda i, j, k: (x + i * w / 2 * c + k * D * s, y + j * h / 2, z - i * w / 2 * s + k * D * c)
    m.quad(q(-1, -1, -1), q(1, -1, -1), q(1, 1, -1), q(-1, 1, -1), (255, 255, 255), ((l, b), (r, b), (r, t), (l, t)), (-s, 0, -c))
    m.quad(q(1, -1, 1), q(-1, -1, 1), q(-1, 1, 1), q(1, 1, 1), (255, 255, 255), ((l, b), (r, b), (r, t), (l, t)), (s, 0, c))
    for f in (((1, -1, -1), (1, -1, 1), (1, 1, 1), (1, 1, -1)), ((-1, -1, 1), (-1, -1, -1), (-1, 1, -1), (-1, 1, 1)), ((-1, 1, -1), (1, 1, -1), (1, 1, 1), (-1, 1, 1)), ((-1, -1, 1), (1, -1, 1), (1, -1, -1), (-1, -1, -1))): m.quad(*[q(*k) for k in f], (120, 120, 120), ((-1, -1),) * 4)

CHUNK = 1000
def piece(key):
    blocks = pickle.loads(_blocks.read_bytes()); tree = STRtree([b.shape for b in blocks]); lines = STRtree([r.line for r in LOW])
    def streets(x, z, reach):
        for k in lines.query(box(x - 25, z - 25, x + 25, z + 25)):
            r = LOW[k]
            if r.line.distance(Point(x, z)) < r.width / 2 + (reach if r.kind > 1 else 7 if r.kind else 3): return True
        return False
    global _around; _around = [b for b in blocks if b.name == 'UOB']
    low, towers, details, signs = {}, {}, {}, {}
    def cell(d, b, size, name): i, j = math.floor(b.shape.centroid.x / size), math.floor(b.shape.centroid.y / size); return d.setdefault(f'{name} {i} {j}', (((i + .5) * size, 0, (j + .5) * size), Mesh()))[1]
    for b in blocks:
        if (math.floor(b.shape.centroid.x / CHUNK), math.floor(b.shape.centroid.y / CHUNK)) != key: continue
        tall = b.top > 38; m = cell(towers, b, 500, 'Towers') if tall else cell(low, b, 334, 'Houses'); det = cell(details, b, 100, 'Details'); sg = cell(signs, b, 100, 'Signs'); rng = b.rng
        fronts, roof, parapet = facade(m, b, blocks, tree, streets)
        landmarks(m, det, b); V = 256 * b.seed
        if b.style == TEMPLE: temple(m, b, rng)
        elif not (b.style == HOUSE or b.style == SHOP and b.top < 12 and rng.random() < 0.35) or not pitched(m, b, rng):
            for p in polys(b.shape): m.flat(p, roof, linear(rng.choice(['#8f8b82', '#7d7a74', '#9a958a', '#6f7a74'])), (256 * ROOF, V))
            if parapet and b.shape.area > 30:
                inner = b.shape.buffer(-0.18, join_style='mitre')
                for p in polys(inner):
                    c = list(shapely.orient_polygons(p).exterior.coords)[::-1]
                    for a0, a1 in zip(c, c[1:]): m.wall(a0, a1, roof, b.top, b.tint, (256 * BLANK, V + roof), (256 * BLANK + 1, V + b.top))
                    for g in polys(b.shape.difference(p)): m.flat(g, b.top, b.tint, (256 * PLAIN, V))
            if not b.part or b.shape.area > 300: on_roof(m, b, roof, rng, det)
        if b.base > 0.5:
            for p in polys(b.shape): m.flat(p, b.base, b.tint, (256 * PLAIN, V), up=False)
        for f in fronts: (x, z), (x1, z1) = f[0], f[1]; dress(det, sg, b, f, rng, sign, any(LOW[k].kind > 1 and LOW[k].line.distance(Point((x + x1) / 2, (z + z1) / 2)) < LOW[k].width / 2 + 14 for k in lines.query(box(min(x, x1) - 25, min(z, z1) - 25, max(x, x1) + 25, max(z, z1) + 25))))
    return low, towers, details, signs
def standing(blocks, parts, name):
    """Every house has to be there: as much roof or wall under its outline as it should have."""
    p = np.vstack([np.vstack(m.p) for _, m in parts.values()]); tree = STRtree(shapely.points(p[:, 0], p[:, 2])); lost = []
    for b in blocks:
        if (b.top > 38) != (name == 'Towers'): continue
        k = tree.query(b.shape, predicate='dwithin', distance=0.05); y = p[k, 1]
        if not len(y) or y.max() < b.top - 1.7: lost.append(b.id)
    if lost: raise SystemExit(f'{len(lost)} houses are missing in {name}: {lost[:20]}')
def build(out):
    # Every square of a kilometre by its own process.
    blocks = survey(); _blocks.write_bytes(pickle.dumps(blocks)); keys = sorted({(math.floor(b.shape.centroid.x / CHUNK), math.floor(b.shape.centroid.y / CHUNK)) for b in blocks})
    with Pool(6) as pool: made = pool.map(piece, keys, chunksize=1)
    for k, name in enumerate(('Houses', 'Towers', 'Details', 'Signs')):
        parts = {}
        for m in made:
            for n, (origin, mesh) in m[k].items():
                # A tile may lie in two of the squares.
                if n in parts: parts[n][1].take(mesh)
                elif mesh.count: parts[n] = (origin, mesh)
        if name in ('Houses', 'Towers'): standing(blocks, parts, name)
        # No file may become too large for Git, so the small things in the west have their own.
        if name == 'Details': write(f'{out}/DetailsWest.glb', {n: v for n, v in parts.items() if v[0][0] < -400}); parts = {n: v for n, v in parts.items() if v[0][0] >= -400}
        write(f'{out}/{name}.glb', parts)
if __name__ == '__main__': build(sys.argv[1])
