"""Everything that people have built in the country: suburbs, villages, the airport, the beach resort, the temple on the summit, petrol stations and lamps. Writes models and places.json for place.py.
Usage: python places.py <Assets>"""
import json, math, pickle, random, sys
from design import *
import roads
from roads import Edge, frame
from build import A, E, PATCH, Tiles, Y, height, polys
from buildings import AWNING, BAY as BAYW, BLANK, CONDO, CONDO_COLORS, GLASS, GLASS_COLORS, GLOW, HOTEL, HOUSE, METAL, OFFICE, OFFICE_COLORS, PLAIN, ROOF, SHEET, SHOP, SHOP_COLORS, STOREY, TILES
from mesh import Mesh, linear
from shapely.strtree import STRtree
sys.modules['__main__'].Edge = Edge
rng = random.Random(77); PL = (256 * PLAIN, 0); ME = (256 * METAL, 0); H = Tiles('Homes', 400); D = Tiles('Dressing', 400); L = Tiles('Lamps', 400); lamps, things = [], []
low = lambda x, z: float(height([x], [z])[0])
class Taken:
    """Remembers what is already built on."""
    def __init__(self): self.c = {}
    def keys(self, p): x0, z0, x1, z1 = p.bounds; return [(i, j) for i in range(int(x0 // 40), int(x1 // 40) + 1) for j in range(int(z0 // 40), int(z1 // 40) + 1)]
    def free(self, p): return not any(q.intersects(p) for k in self.keys(p) for q in self.c.get(k, ()))
    def add(self, p):
        for k in self.keys(p): self.c.setdefault(k, []).append(p)
T = Taken()
for e in E:
    l = LineString(e.p[:, :2]).buffer(e.width / 2 + (3.05 if e.urban else 2.2), cap_style='flat')
    for i in range(0, len(e.p) - 1, 12): T.add(LineString(e.p[i:i + 13, :2]).buffer(e.width / 2 + (3.05 if e.urban else 2.2)))
for p in PATCH.values(): T.add(p.buffer(3.05))
from shapely import get_parts
for p in get_parts(roads.leftovers()): T.add(p.buffer(2))
WET = unary_union([ribbon(curve(NORTH)).buffer(9), ribbon(curve(SOUTH)).buffer(9)]); shapely.prepare(WET)
def rect(x, z, w, d, yaw): c, s = math.cos(yaw), math.sin(yaw); return [(x + i * w / 2 * c + j * d / 2 * s, z - i * w / 2 * s + j * d / 2 * c) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
def block(m, q, y0, y1, st, col, roof='#9b978d', seed=None, rail=0.9):
    """A house with a level roof and a wall around it. q runs around the corners."""
    seed = seed or 2 * rng.randrange(1, 60); t = linear(col); c = np.mean(q, 0); r = []
    for a, b in zip(q, q[1:] + q[:1]):
        if ((b[1] - a[1]) * ((a[0] + b[0]) / 2 - c[0]) - (b[0] - a[0]) * ((a[1] + b[1]) / 2 - c[1])) < 0: a, b = b, a
        n = max(1, round(math.dist(a, b) / BAYW[st])); m.wall(a, b, y0, y1, t, (256 * st + seed % 90, 256 * seed + 1), (256 * st + seed % 90 + n, 256 * seed + 1 + round((y1 - y0) / STOREY[st])))
        if rail:
            i = lambda p: (p[0] + (c[0] - p[0]) * .02, p[1] + (c[1] - p[1]) * .02); m.wall(a, b, y1, y1 + rail, t, (256 * BLANK + 1, 1), (256 * BLANK + 2, 2)); m.wall(i(b), i(a), y1, y1 + rail, t, PL, PL)
            m.quad((*a[:1], y1 + rail, a[1]), (b[0], y1 + rail, b[1]), (i(b)[0], y1 + rail, i(b)[1]), (i(a)[0], y1 + rail, i(a)[1]), t, (PL,) * 4, (0, 1, 0))
    m.quad(*[(p[0], y1, p[1]) for p in q], linear(roof), ((256 * ROOF, 256 * seed),) * 4, (0, 1, 0))
def gable(m, x, z, w, d, yaw, y, col, style, rise=0.5, over=0.7):
    """Ridge along the width."""
    c, s = math.cos(yaw), math.sin(yaw); l, k = w / 2 + over, d / 2 + over; h = k * rise; P = lambda i, j, up: (x + i * c + j * s, y + up, z - i * s + j * c); S = 256 * style; sl = math.hypot(k, h); t = linear(col)
    for o in (-1, 1):
        n = np.array((o * s * h, k, o * c * h)) / sl; q = [P(-l, o * k, -.25), P(l, o * k, -.25), P(l, 0, h), P(-l, 0, h)]; m.quad(*q, t, ((S, 0), (S + 2 * l, 0), (S + 2 * l, sl), (S, sl)), n); m.quad(*[(a, b - .04, c_) for a, b, c_ in q], linear('#8f7c64'), (PL,) * 4, -n)
        for back in (1, -1): m.add([P(o * (l - over), -(k - over), -.1), P(o * (l - over), k - over, -.1), P(o * (l - over), 0, h * (1 - over / k))], (o * c * back, 0, -o * s * back), linear('#d8cfbd'), PL)
def lamp(x, z, yaw, y):
    """yaw looks towards the road."""
    m = L.at(x, z); g = linear('#4c5054'); m.tube([(x, y - .3, z), (x, y + 6.6, z)], .075, g, 5, ME); a = (x + math.sin(yaw) * 2, z + math.cos(yaw) * 2); m.tube([(x, y + 6.5, z), (a[0], y + 6.8, a[1])], .05, g, 4, ME); m.box((a[0], y + 6.68, a[1]), (.26, .1, .62), linear('#fff0c8'), yaw, (256 * GLOW, 0), bottom=True); lamps.extend([round(a[0], 1), round(y + 6.4, 1), round(a[1], 1)])

# --- Suburbs -----------------------------------------------------------------------------------------------------------------
def suburbs():
    n = 0
    for e in sorted((e for e in E if e.urban), key=lambda e: -e.kind):
        t = np.linspace(0, e.length, len(e.p)); d, r = frame(e.p); at = lambda s: (np.array([np.interp(s, t, e.p[:, 0]), np.interp(s, t, e.p[:, 1])]), d[min(len(d) - 1, int(s / e.length * len(d)))])
        for side in (-1, 1):
            s = e.cut[0] + rng.uniform(4, 7); outer = e.name == 'Outer Ring Road'
            while s < e.length - e.cut[1] - 8:
                if rng.random() < (.42 if outer else .10): s += rng.uniform(9, 26); continue
                big = rng.random() < (.10 if e.kind > 2 else .035); units = rng.randint(2, 7); w, dep = (rng.uniform(22, 34), rng.uniform(16, 22)) if big else (4 * units, rng.choice((11, 12.5, 14)))
                if e.kind == 1 and not big and rng.random() < .45: w, dep = rng.uniform(8, 11), rng.uniform(7.5, 9.5); villa = True
                else: villa = False
                if s + w > e.length - e.cut[1] - 4: s += 5; w = 4 * max(1, int((e.length - e.cut[1] - 4 - s) // 4)); villa = False; big = False; dep = 12
                if w < 4 or s + w > e.length - e.cut[1] - 3: break
                p, dr = at(s + w / 2); rt = np.array([dr[1], -dr[0]]) * side; back = e.width / 2 + 3.12 + dep / 2 + (rng.uniform(4, 8) if villa or big else 0); c = p + rt * back; yaw = math.atan2(-rt[0], -rt[1]); q = rect(c[0], c[1], w, dep, yaw); g = Polygon(q)
                s += w + (rng.uniform(1.5, 6) if villa or big else rng.choice((0.02, .02, .02, 2.4)))
                if not T.free(g.buffer(-.02)) or WET.intersects(g) or CITY.intersects(g) or FIELD.buffer(8).intersects(g): continue
                T.add(g.buffer(.0)); m = H.at(*c); n += 1; base = min(0.15, min(low(*k) for k in q)) - .8
                if villa:
                    top = rng.choice((3.6, 6.6, 6.6)); block(m, q, base, .15 + top, HOUSE, rng.choice(CONDO_COLORS + SHOP_COLORS[:6]), rail=0); gable(m, c[0], c[1], w, dep, yaw, .15 + top, rng.choice(('#8a4a34', '#9c5a3c', '#5f7466', '#7d5a48', '#6f8ea0', '#7a7f80')), rng.choice((TILES, SHEET)), rng.uniform(.45, .65))
                elif big: st = rng.choice((CONDO, CONDO, HOTEL, OFFICE, GLASS)); block(m, q, base, rng.choice((22, 28, 34, 47, 62)), st, rng.choice(CONDO_COLORS if st == CONDO else GLASS_COLORS if st == GLASS else OFFICE_COLORS)); m.box((c[0], m and 0, c[1]), (0.1, .1, .1), linear('#888888'), 0, PL)
                else:
                    top = 4.1 + 3.4 * rng.choice((1, 1, 2, 2, 2, 3)); block(m, q, base, top, SHOP, rng.choice(SHOP_COLORS)); f = Mesh(); b = c - rt * (dep / 2 + .8); col = rng.choice(('#b8323a', '#2f6f8f', '#2f7f56', '#c98a2e', '#6a6f78', '#a04a78'))
                    for u in range(int(w // 4)):
                        if rng.random() < .3: continue
                        o = b + dr * ((u + .5) * 4 - w / 2); D.at(*c).box((o[0], 3.0, o[1]), (3.7, .07, 1.7), linear(col), yaw, (256 * AWNING, 0), bottom=True, pitch=.0)
                    if rng.random() < .8: o = c + rt * rng.uniform(-2, 3); D.at(*c).box((o[0], top, o[1]), (2.6, 2.5, 3), linear('#c9c2b4'), yaw, PL); D.at(*c).lathe((o[0] + dr[0] * 2.6, top, o[1] + dr[1] * 2.6), [(0, 1.9), (.7, 1.8), (.7, .3), (.6, .25)], linear('#b9c0c4'), 7, ME)
        if e.kind > 1:
            k = e.cut[0] + 14; side = 1
            while k < e.length - e.cut[1] - 8: p, dr = at(k); rt = np.array([dr[1], -dr[0]]) * side; o = p + rt * (e.width / 2 + .6); lamp(o[0], o[1], math.atan2(-rt[0], -rt[1]), .15); k += 34; side = -side
    # Behind the first rows: small houses in gardens.
    x0, z0, x1, z1 = SUBURB.bounds; inner = SUBURB.difference(CITY.buffer(4)).difference(FIELD.buffer(30)).difference(WET); shapely.prepare(inner); row = n
    for _ in range(9000):
        x, z = rng.uniform(x0, x1), rng.uniform(z0, z1); w, dep = rng.uniform(8, 12), rng.uniform(7, 10); yaw = rng.choice((0, math.pi / 2, math.pi, -math.pi / 2)) + rng.uniform(-.05, .05); q = rect(x, z, w, dep, yaw); g = Polygon(q)
        if not inner.contains(g) or not T.free(g.buffer(3.5)): continue
        T.add(g.buffer(2)); n += 1; top = rng.choice((3.5, 3.5, 6.6)); m = H.at(x, z); block(m, q, -.8, .1 + top, HOUSE, rng.choice(CONDO_COLORS + SHOP_COLORS), rail=0); gable(m, x, z, w, dep, yaw, .1 + top, rng.choice(('#8a4a34', '#9c5a3c', '#5f7466', '#7d5a48', '#6f8ea0', '#7a7f80', '#a0623f')), rng.choice((TILES, SHEET)), rng.uniform(.42, .62), .8)
    print(n - row, 'of them in gardens'); print(n, 'houses in the suburbs')

# --- Villages ----------------------------------------------------------------------------------------------------------------
VILLAGES = dict(village=(330, .85), westvillage=(330, .75), fields=(320, .6), orchard=(330, .7), nw=(230, .5), sw=(280, .6), mouth=(300, .8), sands=(320, .7), westsea=(220, .5), northbay=(260, .7), bay=(240, .7), aside=(180, .5), lake=(190, .5), airport=(260, .5), capes=(200, .5))
def villages():
    n = 0; lit = set()
    for name, (reach, much) in VILLAGES.items():
        x0, z0 = roads.J[name]; before = n
        for e in E:
            if e.urban or getattr(e, 'high', 0) or np.min(np.hypot(e.p[:, 0] - x0, e.p[:, 1] - z0)) > reach: continue
            t = np.linspace(0, e.length, len(e.p)); d, r = frame(e.p); s = 6.0
            while s < e.length - 6:
                i = min(len(d) - 1, int(s / e.length * len(d))); s += rng.uniform(10, 17); far = math.hypot(e.p[i, 0] - x0, e.p[i, 1] - z0)
                if far > reach or e.bridge[i]: continue
                if (id(e), int(s // 40)) not in lit and s > e.cut[0] + 6 and s < e.length - e.cut[1] - 6: lit.add((id(e), int(s // 40))); o = e.p[i, :2] + r[i] * (e.width / 2 + 1.2); lamp(o[0], o[1], math.atan2(-r[i][0], -r[i][1]), low(*o))
                for side in (-1, 1):
                    if rng.random() > much * (1.1 - .7 * far / reach): continue
                    shop = far < 90 and rng.random() < .55; w, dep = (4 * rng.randint(2, 4), 10) if shop else (rng.uniform(7.5, 11), rng.uniform(6.5, 9)); back = e.width / 2 + dep / 2 + (3.2 if shop else rng.uniform(6, 14)) + (0 if rng.random() < .7 or shop else rng.uniform(16, 26)); c = e.p[i, :2] + r[i] * side * back; rt = r[i] * side; yaw = math.atan2(-rt[0], -rt[1]) + (0 if shop else rng.uniform(-.12, .12)); q = rect(c[0], c[1], w, dep, yaw); g = Polygon(q); ys = [low(*k) for k in q]
                    if max(ys) - min(ys) > 2.4 or min(ys) < .3 or not T.free(g.buffer(1)) or AIRPORT.buffer(4).intersects(g) or WET.intersects(g): continue
                    T.add(g.buffer(1.5)); n += 1; m = H.at(*c); y = max(ys) + .15; top = 7.5 if shop else rng.choice((3.3, 3.3, 6.3)); block(m, q, min(ys) - .6, y + top, SHOP if shop else HOUSE, rng.choice(SHOP_COLORS if shop else CONDO_COLORS + SHOP_COLORS), rail=.8 if shop else 0)
                    if not shop: gable(m, c[0], c[1], w, dep, yaw, y + top, rng.choice(('#8a4a34', '#a0623f', '#5f7f70', '#7a3f30', '#6f8ea0', '#8f5f48', '#8e8b84')), rng.choice((TILES, SHEET, SHEET)), rng.uniform(.42, .62), .9)
                    if rng.random() < .3: o = c + r[i] * side * -(dep / 2 + 2.2); things.append(['spirit', o[0], low(*o), o[1], math.degrees(yaw)])
        print(' ', name, n - before)
# --- Beach -------------------------------------------------------------------------------------------------------------------
def shoreline(z, level=.35):
    """The x where the beach of the eastern bay reaches this height."""
    xs = np.arange(5700, 4600, -2.0); ys = height(xs, np.full(len(xs), z)); k = np.argmax(ys > level); return float(xs[k])
def beach():
    colors = ('#d8574a', '#2f8f8a', '#e3b23c', '#3f6fb0', '#e8e2d2')
    for z in np.arange(2720, 4640, 9.0):
        x = shoreline(z, .1) - rng.uniform(6, 13); row = int((z - 2720) // 9)
        if 3480 < z < 3560 or rng.random() < .2: continue
        y = low(x, z)
        if y > 2.6 or y < -.5: continue
        things.append(['parasol', x, y - .06, z, rng.uniform(0, 360)])
        for o in (-1.1, 1.1): things.append(['lounger', x + .4, low(x + .4, z + o), z + o, 90 + rng.uniform(-6, 6)])
    n = 0
    for z in np.arange(2760, 4600, 21.0):
        x = shoreline(z, 1.0) - rng.uniform(26, 42); q = rect(x, z, 8, 7, math.pi / 2); g = Polygon(q); ys = [low(*k) for k in q]
        if not T.free(g.buffer(1.5)) or max(ys) - min(ys) > 2.2 or min(ys) < .4: continue
        T.add(g.buffer(2)); y = max(ys) + .7; m = H.at(x, z); bar = n % 6 == 2; n += 1
        # Bungalows on stilts with a porch towards the sea; every now and then a bar without walls.
        for px, pz in rect(x, z, 7.4, 6.4, math.pi / 2): m.box((px, min(ys) - 1, pz), (.24, y - min(ys) + 1 + (2.9 if bar else 0), .24), linear('#6b4a30'), 0, PL)
        m.box((x + 1.2, y - .18, z), (8.4, .18, 9.6), linear('#8a6240'), 0, PL, bottom=True)
        if bar: m.box((x - 1, y, z), (.7, 1.1, 5.6), linear('#7a4f2e'), 0, PL); m.box((x - 1, y + 1.1, z), (1, .06, 6), linear('#b98a5a'), 0, PL); lamps.extend([round(x, 1), round(y + 2.6, 1), round(z, 1)])
        else: block(m, rect(x - .8, z, 6.6, 5.4, math.pi / 2), y, y + 2.8, HOUSE, rng.choice(('#b98a5a', '#c9a06a', '#a87848', '#d8c8a8')), rail=0)
        gable(m, x, z, 8.2, 7.6, math.pi / 2, y + 2.8, rng.choice(('#a08a5a', '#8f7a4c', '#b09660')), SHEET, .8, .9)
    # A pier of planks and long-tail boats along it.
    x = shoreline(3520, .6); m = D.at(x, 3520); wood = linear('#7d6248')
    for k in range(30): m.box((x + 2 + k * 3, .62, 3520), (2.94, .14, 3.2), linear('#8a7054' if k % 2 else '#846a4e'), 0, PL, bottom=True)
    for k in range(0, 30, 2):
        for o in (-1.5, 1.5): m.box((x + 2 + k * 3, -8, 3520 + o), (.24, 9.6, .24), wood, 0, PL)
    for i in range(16): z = 2860 + i * 105 + rng.uniform(-20, 20); boat(shoreline(z, -1.25) + rng.uniform(7, 16), z, rng.uniform(1.2, 1.9))
    for i in range(3): boat(x + 45 + i * 14, 3520 + (6 if i % 2 else -6), math.pi / 2)
    print(n, 'bungalows')
def boat(x, z, yaw, y=-1.3):
    m = D.at(x, z); c, s = math.cos(yaw), math.sin(yaw); P = lambda a, b, h: (x + a * c + b * s, y + h, z - a * s + b * c); col = linear(rng.choice(('#8a4f2c', '#a8683a', '#2f6f6a', '#b8453a'))); K = [(-5, .75, .75), (-3, .95, .6), (0, 1.05, .55), (3, .8, .75), (5, .35, 1.3), (6.3, .05, 2.3)]
    for (b0, w0, h0), (b1, w1, h1) in zip(K, K[1:]):
        for o in (-1, 1):
            q = [P(o * w0 * .45, b0, -.35), P(o * w1 * .45, b1, -.35 + max(0, h1 - .8) * .7), P(o * w1, b1, h1), P(o * w0, b0, h0)]; n = np.array(P(o, 0, 0)) - P(0, 0, 0); m.quad(*q, col, (PL,) * 4, n); m.quad(*q, linear('#6b4a30'), (PL,) * 4, -n)
        m.quad(P(-w0 * .8, b0, h0 * .4), P(-w1 * .8, b1, h1 * .4), P(w1 * .8, b1, h1 * .4), P(w0 * .8, b0, h0 * .4), linear('#a8845c'), (PL,) * 4, (0, 1, 0))
    for a in (-.85, .85):
        for b in (-3, 1.4): m.tube([P(a, b, .5), P(a, b, 2.2)], .04, linear('#5a4030'), 4, PL)
    m.quad(P(-1.05, -3.4, 2.2), P(1.05, -3.4, 2.2), P(1.05, 1.8, 2.25), P(-1.05, 1.8, 2.25), linear(rng.choice(('#3f6fb0', '#c8b48a', '#2f8f6a'))), (PL,) * 4, (0, 1, 0)); m.quad(P(-1.05, -3.4, 2.18), P(1.05, -3.4, 2.18), P(1.05, 1.8, 2.23), P(-1.05, 1.8, 2.23), linear('#8a8272'), (PL,) * 4, (0, -1, 0)); m.tube([P(0, 6.1, 2.1), P(0, 6.35, 1.3)], .16, linear('#e0457a'), 5, PL); m.box(P(0, -4.6, .7), (.5, .5, .8), linear('#3a3d40'), yaw, ME); m.tube([P(0, -4.8, 1), P(.5, -9, -.3)], .04, linear('#6a6d70'), 4, ME)
def islands():
    """Limestone towers in the sea, steep all around with bushes on top."""
    R = Tiles('Islands', 800); pick = [(6350, 3150, 75, 120), (6480, 3330, 45, 80), (6720, 4050, 110, 150), (6250, 4380, 38, 72), (6900, 3500, 60, 105), (6550, 2500, 85, 95), (7300, 4600, 130, 170), (6300, 5400, 55, 90), (7100, 2100, 95, 120), (-5350, 4700, 60, 95), (-5500, 4950, 40, 70), (900, -4250, 70, 100), (1150, -4400, 45, 75)]
    for k, (cx, cz, r, h) in enumerate(pick):
        n, rings = 44, 22; g = np.random.default_rng(k + 5); w = g.normal(size=(6, 2)); a = np.linspace(0, 2 * math.pi, n, endpoint=False); out = 1 + sum((w[i, 0] * np.cos((i + 1) * a) + w[i, 1] * np.sin((i + 1) * a)) * .11 / (i + 1) ** .6 for i in range(6)); P = np.zeros((rings + 1, n, 3)); rib = nd.gaussian_filter1d(g.normal(size=(rings + 1, n)), 1.1, axis=1, mode='wrap')
        for j in range(rings + 1): f = j / rings; rad = r * np.maximum(0, (1.05 - .30 * f - .05 * math.sin(f * 9 + k)) * (1 - max(0, (f - .80) / .20) ** 2.6)) * (1 - .06 * math.exp(-((f * h - 11) / 3) ** 2)); q = rad * out * (1 + rib[j] * .07); P[j] = np.column_stack([cx + np.cos(a) * q, np.full(n, -12 + f * (h + 12)) + (rib[j] * 5 * (f > .3)), cz + np.sin(a) * q])
        V = np.concatenate([P, P[:, :1]], 1); du = np.gradient(P, axis=1); du[:, 0] = (P[:, 1] - P[:, -1]) / 2; du[:, -1] = (P[:, 0] - P[:, -2]) / 2; N_ = np.cross(np.gradient(P, axis=0), du); N_ /= np.linalg.norm(N_, axis=2)[..., None] + 1e-9; N_ *= np.where((N_[..., 0] * np.cos(a) + N_[..., 2] * np.sin(a) + N_[..., 1] * .6) < 0, -1, 1)[..., None]; N_[-1] = (0, 1, 0); N_ = np.concatenate([N_, N_[:, :1]], 1); I = [(j, i) for j in range(rings) for i in range(n)]; p = np.array([V[j + a_, i + b_] for j, i in I for a_, b_ in ((0, 0), (0, 1), (1, 1), (0, 0), (1, 1), (1, 0))]); nn = np.array([N_[j + a_, i + b_] for j, i in I for a_, b_ in ((0, 0), (0, 1), (1, 1), (0, 0), (1, 1), (1, 0))]); R.at(cx, cz).add(p, nn, (255, 255, 255), (0, 0))
    R.save('Islands')
# --- Temple ------------------------------------------------------------------------------------------------------------------
def summit():
    # The road ends at the corner where nothing else meets it.
    e = next(e for e in E if e.name == 'Summit Road'); up = sum(q.a == e.b or q.b == e.b for q in E) == 1; key = e.b if up else e.a; end = e.p[-1] if up else e.p[0]; y = float(Y[key]); d = e.p[-1, :2] - e.p[-6, :2] if up else e.p[0, :2] - e.p[5, :2]; d /= np.linalg.norm(d); c = end[:2] + d * 27; m = H.at(*c); gold = linear('#d9a32e'); white = linear('#e8e4da'); yaw = math.atan2(-d[0], -d[1])
    T.add(Point(c).buffer(36)); ring = lambda r, n=28: [(c[0] + math.cos(k / n * 2 * math.pi) * r, c[1] + math.sin(k / n * 2 * math.pi) * r) for k in range(n)]
    def drum(r, y0, y1, col, top):
        q = ring(r)
        for a, b in zip(q, q[1:] + q[:1]): m.wall(b, a, y0, y1, linear(col), PL, PL)
        m.flat(Polygon(q), y1, linear(top), PL)
    drum(21, y - 34, y + .12, '#a9a396', '#c9c2b2'); drum(12.5, y, y + 1.3, '#e8e4da', '#d8d2c4'); drum(9.5, y + 1.3, y + 2.6, '#e8e4da', '#d8d2c4')
    m.lathe((c[0], y + 2.6, c[1]), [(8.2, 0), (8.2, .8), (7.4, .9), (7.4, 1.8), (6.7, 1.9), (6.9, 3), (6.6, 5), (5.9, 7.4), (4.7, 9.6), (3.2, 11), (2.6, 11.4), (2.6, 12.6), (2.2, 12.7), (1.8, 14.4), (1.35, 16.6), (.95, 19), (.6, 21.6), (.32, 24.4), (.12, 27), (.3, 27.4), (0, 28.6)], gold, 28, ME)
    for k in range(5):
        for o in (0,): f = c - d * (12.5 + 1.9 - k * .36); m.box((f[0], y, f[1]), (4.6, .26 * (k + 1), .37), white, yaw, PL)
    q = ring(20.6, 40)
    for i, (a, b) in enumerate(zip(q, q[1:] + q[:1])):
        if (np.array(a) - c) @ -d > 17.5: continue
        m.tube([(*a[:1], y + .1, a[1]), (a[0], y + 1.1, a[1])], .09, white, 4, PL); m.tube([(a[0], y + 1.05, a[1]), (b[0], y + 1.05, b[1])], .07, white, 4, PL); m.tube([(a[0], y + .6, a[1]), (b[0], y + .6, b[1])], .04, white, 4, PL)
    side = np.array([d[1], -d[0]])
    for o in (-1, 1): p = c + side * o * 15.5 - d * 3; H.at(*p).box((p[0], y, p[1]), (3.6, .5, 3.6), white, yaw, PL); [H.at(*p).box((k[0], y + .5, k[1]), (.22, 2.6, .22), linear('#8a2f22'), 0, PL) for k in rect(p[0], p[1], 2.8, 2.8, yaw)]; gable(H.at(*p), p[0], p[1], 3.2, 3.2, yaw, y + 3.1, '#c8571e', TILES, 1.1, .7); H.at(*p).lathe((p[0], y + .5, p[1]), [(.5, 0), (.62, .3), (.4, .8), (.3, 1.2), (.17, 1.35), (.2, 1.6), (0, 1.9)], gold, 8, ME)
    for a in range(8): o = c + np.array([math.cos(a * math.pi / 4 + .4), math.sin(a * math.pi / 4 + .4)]) * 11; lamps.extend([round(o[0], 1), round(y + 3, 1), round(o[1], 1)])
    return [round(float(v), 1) for v in (c[0], y, c[1])]
# --- Airport -----------------------------------------------------------------------------------------------------------------
RW, TX, AP = 9, 10, 11
def liner(m, x, z, yaw, y, stripe, tail, size=1.0):
    """A twin-engined airliner, 37 m long."""
    c, s = math.cos(yaw), math.sin(yaw); W = lambda a, h, b: (x + (a * c + b * s) * size, y + h * size, z + (-a * s + b * c) * size); white, grey, dark = linear('#eef0f0'), linear('#b9bec2'), linear('#23282e'); ring = 16
    K = [(18.6, .05, 3.0), (18.2, .55, 3.05), (17.2, 1.15, 3.2), (15.6, 1.68, 3.4), (13.4, 1.95, 3.5), (-7, 1.95, 3.5), (-11, 1.6, 3.85), (-15, .95, 4.4), (-18.6, .25, 4.95)]
    for (b0, r0, h0), (b1, r1, h1) in zip(K, K[1:]):
        for i in range(ring):
            a0, a1 = 2 * math.pi * i / ring, 2 * math.pi * (i + 1) / ring; f = lambda a, r, h, b: W(math.cos(a) * r, h + math.sin(a) * r, b); n = lambda a: np.array(W(math.cos(a), math.sin(a), 0)) - W(0, 0, 0); mid = (a0 + a1) / 2; col = grey if math.sin(mid) < -.6 else white
            if abs(math.sin(mid)) < .34 and -13 < b0 and b1 > -16: col = linear(stripe) if b0 < 15 else white
            m.add([f(a0, r0, h0, b0), f(a1, r0, h0, b0), f(a1, r1, h1, b1), f(a0, r0, h0, b0), f(a1, r1, h1, b1), f(a0, r1, h1, b1)], [n(a0), n(a1), n(a1), n(a0), n(a1), n(a0)], col, ME)
    for o in (-1, 1):
        for k in range(34): b = 12.4 - k * .62; m.quad(*[W(o * (1.955 - .01), 3.95 + v, b + u) for u, v in ((-.12, -.17), (.12, -.17), (.12, .17), (-.12, .17))], dark, (PL,) * 4, np.array(W(o, 0, 0)) - W(0, 0, 0))
        slab = lambda P, th, col: [m.quad(*[W(a, h + th / 2, b) for a, h, b in P], col, (ME,) * 4, (0, 1, 0)), m.quad(*[W(a, h - th / 2, b) for a, h, b in P], grey, (ME,) * 4, (0, -1, 0)), *[m.quad(W(p[0], p[1] - th / 2, p[2]), W(q[0], q[1] - th / 2, q[2]), W(q[0], q[1] + th / 2, q[2]), W(p[0], p[1] + th / 2, p[2]), col, (ME,) * 4, (np.array(W((p[0] + q[0]) / 2, 0, (p[2] + q[2]) / 2)) - W(sum(v[0] for v in P) / 4, 0, sum(v[2] for v in P) / 4))) for p, q in zip(P, P[1:] + P[:1])]]
        slab([(o * 1.5, 2.6, 4.6), (o * 17, 3.7, -4.6), (o * 17, 3.7, -6.2), (o * 1.5, 2.6, -2.6)], .32, white); slab([(o * 17, 3.7, -4.6), (o * 17.5, 6, -6.3), (o * 17.5, 6, -7), (o * 17, 3.7, -6.2)], .12, linear(tail)); slab([(o * .4, 4.9, -14.6), (o * 6.4, 5.4, -17.6), (o * 6.4, 5.4, -18.7), (o * .4, 4.9, -17.8)], .18, white)
        L_ = [(.2, 3.4), (1.02, 3.2), (1.14, 2), (1.02, .2), (.55, -1.2)]
        for (r0, b0), (r1, b1) in zip(L_, L_[1:]):
            for i in range(12): a0, a1 = 2 * math.pi * i / 12, 2 * math.pi * (i + 1) / 12; g = lambda a, r, b: W(o * 5.7 + math.cos(a) * r, 1.72 + math.sin(a) * r, b + 1.6); m.quad(g(a0, r0, b0), g(a1, r0, b0), g(a1, r1, b1), g(a0, r1, b1), dark if b0 == 3.4 else linear(stripe) if b0 > 1.9 else grey, (ME,) * 4, np.array(W(math.cos((a0 + a1) / 2), math.sin((a0 + a1) / 2), .9 if b0 == 3.4 else 0)) - W(0, 0, 0))
        m.box(W(o * 5.7, 2.6, 1.6), (.3 * size, .6 * size, 3.4 * size), white, yaw, PL)
        for b in (-1.4,): m.tube([W(o * 3, .5, b), W(o * 2.6, 2.6, b)], .14, grey, 5, ME); [m.tube([W(o * 3 + q, .55, b), W(o * 3 + q + .32, .55, b)], .55 * size, dark, 10, PL) for q in (-.5, .2)]
    for o in (-1, 1): m.quad(*[W(o * .16, h, b) for h, b in ((5, -12.4), (5.2, -18), (10.6, -19.6), (10.6, -17.2))], linear(tail), (PL,) * 4, np.array(W(o, 0, 0)) - W(0, 0, 0))
    m.quad(W(-.16, 5, -12.4), W(.16, 5, -12.4), W(.16, 10.6, -17.2), W(-.16, 10.6, -17.2), linear(tail), (PL,) * 4, np.array(W(0, .7, .7)) - W(0, 0, 0)); m.quad(W(-.98, 3.95, 16.55), W(.98, 3.95, 16.55), W(.75, 4.62, 15.5), W(-.75, 4.62, 15.5), dark, (PL,) * 4, np.array(W(0, .8, .6)) - W(0, 0, 0)); m.tube([W(0, .4, 13.6), W(0, 2.2, 13.6)], .1, grey, 5, ME); [m.tube([W(q, .4, 13.6), W(q + .2, .4, 13.6)], .4 * size, dark, 9, PL) for q in (-.32, .12)]
def airport():
    F = Tiles('Airport ground', 800); y = 2.6; P = paved(); m = H.at(4155, -1200); g = 2.72
    def sheet(b, kind, along='x', col=0):
        x0, z0, x1, z1 = b.bounds; w = (z1 - z0) / 2 if along == 'x' else (x1 - x0) / 2; L_ = x1 - x0 if along == 'x' else z1 - z0; n = max(1, round(L_ / 200))
        for k in range(n):
            a, e = L_ * k / n, L_ * (k + 1) / n; q = [(x0 + a, z0), (x0 + e, z0), (x0 + e, z1), (x0 + a, z1)] if along == 'x' else [(x0, z0 + a), (x1, z0 + a), (x1, z0 + e), (x0, z0 + e)]; t = [(-w, a), (-w, e), (w, e), (w, a)] if along == 'x' else [(-w, a), (w, a), (w, e), (-w, e)]; F.at(*np.mean(q, 0)).quad(*[(v[0], g, v[1]) for v in q], (min(255, w * 2), kind * 20 + 10, L_ / 20), t, (0, 1, 0))
        q = [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]
        for a, b_ in zip(q, q[1:] + q[:1]): F.at(*np.mean([a, b_], 0)).wall(b_, a, g - 1.6, g, (200, 4 * 20 + 10, 0), (99, 0), (99, 0))
    for name, b in P: sheet(b, RW if name == 'runway' else TX if name in ('taxi', 'link') else AP, 'z' if name == 'link' else 'x')
    F.save('Airport')
    # The terminal: a long hall under a row of arches of steel and glass, and two piers on the apron.
    white, steel = linear('#dfe3e4'), linear('#b4bcc0')
    def vault(cx, cz, l, w, h, along, wall, ribs, foot=0.0):
        """An arched hall. Its axis runs along x or z."""
        n = 14; A_ = [(math.cos(math.pi * k / n), math.sin(math.pi * k / n) ** .8) for k in range(n + 1)]; Q = lambda a, f, up: (cx + a, g + up, cz + f) if along == 'x' else (cx + f, g + up, cz + a)
        for r in range(ribs):
            a0, a1 = -l / 2 + l * r / ribs, -l / 2 + l * (r + 1) / ribs; mm = H.at(*Q((a0 + a1) / 2, 0, 0)[::2]); glass = r % 2 == 0
            for (c0, s0), (c1, s1) in zip(A_, A_[1:]):
                v = [Q(a0, c0 * w / 2, foot + wall + s0 * h), Q(a1, c0 * w / 2, foot + wall + s0 * h), Q(a1, c1 * w / 2, foot + wall + s1 * h), Q(a0, c1 * w / 2, foot + wall + s1 * h)]; nn = np.array(Q(0, (c0 + c1) / 2 * w, 0)) - Q(0, 0, 0) + (0, (s0 + s1) * h, 0); st = GLASS if glass else METAL
                mm.quad(*v, linear('#9fb0b8') if glass else white, ((256 * st + 1, 513), (256 * st + 5, 513), (256 * st + 5, 514), (256 * st + 1, 514)) if glass else (ME,) * 4, nn)
            mm.tube([Q(a0, c_ * (w / 2 + .5), foot + wall + s_ * (h + .5)) for c_, s_ in A_], .4, steel, 4, ME)
        for o in (-1, 1):
            f = [Q(o * l / 2, c_ * w / 2, foot + wall + s_ * h) for c_, s_ in A_]; nn = np.array(Q(o, 0, 0)) - Q(0, 0, 0); mm = H.at(*Q(o * l / 2, 0, 0)[::2]); base = Q(o * l / 2, 0, foot + wall)
            for a, b_ in zip(f, f[1:]): mm.add([base, a, b_], nn, linear('#9fb0b8'), [(256 * GLASS + 3, 513), (256 * GLASS + 1, 514), (256 * GLASS + 2, 514)])
        q = [Q(-l / 2, -w / 2, 0)[::2], Q(l / 2, -w / 2, 0)[::2], Q(l / 2, w / 2, 0)[::2], Q(-l / 2, w / 2, 0)[::2]]
        if wall: block(H.at(cx, cz), q, g - 1, g + foot + wall, GLASS, '#a9b8be', rail=0, seed=2)
    vault(4155, -1150, 520, 92, 17, 'x', 16, 26)
    for x in (3985, 4325): vault(x, -1330, 270, 34, 8, 'z', 8, 18)
    m.box((4155, g + 12.6, -1092), (470, .8, 26), white, 0, PL, bottom=True); m.box((4155, g + 13.4, -1080), (470, 1.2, .8), linear('#1f4f8f'), 0, PL)
    for k in range(24): m.box((3930 + k * 19.6, g, -1082), (.7, 12.6, .7), steel, 0, ME)
    # Jet bridges with airliners at them.
    livery = [('#6b2c91', '#6b2c91'), ('#c8322f', '#c8322f'), ('#1f4f8f', '#1f4f8f'), ('#e0a02e', '#e0a02e'), ('#2f8f8a', '#1f6b66')]; n = 0
    for x in (3985, 4325):
        for o in (-1, 1):
            for z in (-1290, -1345, -1400):
                a = x + o * 17; b_ = x + o * 34; H.at(b_, z).box(((a + b_) / 2, g + 3.6, z - 2), (abs(b_ - a) + 1, 2.7, 2.7), linear('#c4cacd'), 0, PL, bottom=True); H.at(b_, z).box((b_, g, z - 2), (1, 3.6, 1), steel, 0, ME)
                if n % 5 != 3: liner(H.at(x + o * 54, z), x + o * 54, z, -o * math.pi / 2, g, *livery[n % 5])
                n += 1
    for i, x in enumerate((3420, 3480, 4700, 4780, 4860)): liner(H.at(x, -1420), x, -1420, math.pi, g, *livery[(i + 2) % 5])
    # Tower, hangars, cargo sheds.
    m = H.at(4640, -1200); m.lathe((4640, g, -1200), [(5.2, -1), (4.2, 8), (3.4, 40), (3.6, 52), (7.5, 57), (7.8, 58.5)], linear('#d8d8d2'), 20, PL); m.lathe((4640, g, -1200), [(7.2, 58.5), (8.6, 63.5)], linear('#6f8a96'), 20, (256 * GLASS + 2, 513)); m.lathe((4640, g, -1200), [(9.2, 63.5), (9.2, 64.4), (5, 65.4), (.4, 66.2), (.2, 76), (0, 76.2)], white, 20, PL)
    for x in (3400, 3490): vault(x, -1180, 90, 74, 14, 'z', 9, 9)
    for x in (4790, 4880): block(H.at(x, -1190), rect(x, -1190, 70, 60, 0), g - 1, g + 11, OFFICE, '#b9bcb8'); H.at(x, -1190).box((x, g, -1221), (40, 8, .5), linear('#6f7f8a'), 0, (256 * SHEET, 0))
    for x in range(3380, 4980, 100): lit = H.at(x, -1262); lit.tube([(x, g, -1262), (x, g + 19, -1262)], .22, steel, 6, ME); lit.box((x, g + 18.6, -1262), (4, .5, .8), linear('#fff4d8'), 0, (256 * GLOW, 0), bottom=True); lamps.extend([x, g + 15, -1268])
    for x in range(3600, 4760, 40): lamp(x, -780, math.pi, g)
    # Fence with a gap where the road comes in.
    q = [(2915, -2405), (5465, -2405), (5465, -635), (3545, -635), None, (3415, -635), (2915, -635), (2915, -2405)]; wire = linear('#8f979b')
    for a, b_ in zip(q, q[1:]):
        if a is None or b_ is None: continue
        l = math.dist(a, b_); k = max(1, round(l / 40))
        for i in range(k):
            u, v = [(a[0] + (b_[0] - a[0]) * f / k, a[1] + (b_[1] - a[1]) * f / k) for f in (i, i + 1)]; yu, yv = low(*u), low(*v); mm = D.at(*u); mm.tube([(u[0], yu - .5, u[1]), (u[0], yu + 2.6, u[1])], .06, wire, 4, ME)
            for h in (.5, 1.2, 1.9, 2.5): mm.tube([(u[0], yu + h, u[1]), (v[0], yv + h, v[1])], .018, wire, 3, ME)
    # Lamps along the runway and before it.
    for x in range(RX0, RX1 + 1, 60):
        for z, col in ((RUN - 31.5, '#fff4d8'), (RUN + 31.5, '#fff4d8')): D.at(x, z).box((x, g - .1, z), (.22, .35, .22), linear(col), 0, (256 * GLOW, 0))
    for k in range(5):
        for o in range(-4, 5): D.at(RX1 + 30, RUN).box((RX1 + 25 + k * 24, low(RX1 + 25 + k * 24, RUN + o * 2.4), RUN + o * 2.4), (.25, .6, .25), linear('#fff4d8'), 0, (256 * GLOW, 0))
def petrol():
    out = []
    for e, f in ((next(e for e in E if e.name == 'Sunrise Highway'), .45), (next(e for e in E if e.name == 'Village Road'), .5), (next(e for e in E if e.name == 'Gulf Highway'), .5), (next(e for e in E if e.name == 'Sunset Road' and e.length > 2200), .5)):
        n = len(e.p); d, r = frame(e.p)
        for i in sorted(range(20, n - 20), key=lambda i: abs(i - f * n)):
            for side in (1, -1):
                rt = r[i] * side; c = e.p[i, :2] + rt * (e.width / 2 + 17); yaw = math.atan2(-rt[0], -rt[1]); q = rect(c[0], c[1], 40, 27, yaw); g = Polygon(q); ys = [low(*k) for k in q]
                if max(ys) - min(ys) > 1.3 or not T.free(g) or min(ys) < .5 or AIRPORT.intersects(g): continue
                T.add(g.buffer(3)); y = float(e.y[i]) + .02; m = H.at(*c); P = lambda a, b: (c[0] + d[i][0] * a + rt[0] * b, c[1] + d[i][1] * a + rt[1] * b); m.quad(*[(p[0], y, p[1]) for p in q], linear('#8f8e88'), ((256 * ROOF, 512),) * 4, (0, 1, 0))
                for a, b in zip(q, q[1:] + q[:1]):
                    if ((b[1] - a[1]) * ((a[0] + b[0]) / 2 - c[0]) - (b[0] - a[0]) * ((a[1] + b[1]) / 2 - c[1])) < 0: a, b = b, a
                    m.wall(a, b, y - 2.5, y, linear('#8f8e88'), PL, PL)
                green = linear('#1f8f56'); o = P(0, -3); m.box((o[0], y + 5, o[1]), (22, .9, 11), linear('#eef0ee'), yaw, PL, bottom=True); m.box((o[0], y + 5.25, o[1]), (22.2, .4, 11.2), green, yaw, PL)
                for a in (-7, 0, 7): k = P(a, -3); m.box((k[0], y, k[1]), (1.2, .18, 5), linear('#b9b9b2'), yaw, PL); m.box((k[0], y, k[1]), (.4, 5, .4), linear('#d8dcdc'), yaw, ME); [m.box((*(lambda v: (v[0], y + .18, v[1]))(P(a, -3 + b)),), (.9, 1.7, .55), linear('#e8ecea'), yaw, PL) for b in (-1.6, 1.6)]; lamps.extend([round(k[0], 1), round(y + 4.4, 1), round(k[1], 1)])
                o = P(0, 9.2); block(m, rect(o[0], o[1], 20, 7, yaw), y - .5, y + 4.1, SHOP, '#e8ecea'); out.append([round(v, 1) for v in (c[0], y, c[1])]); break
            else: continue
            break
    return out
if __name__ == '__main__':
    top = summit(); airport(); T.add(AIRPORT.buffer(2)); fuel = petrol(); beach(); suburbs(); villages(); islands(); H.save('Homes'); D.save('Dressing'); L.save('Lamps')
    pickle.dump(shapely.union_all([p for l in T.c.values() for p in l]), open(WORK / 'built.pickle', 'wb')); (WORK / 'places.json').write_text(json.dumps(dict(summit=top, fuel=fuel, lamps=lamps, things=[[t[0], *[round(float(v), 2) for v in t[1:]]] for t in things]))); print(len(lamps) // 3, 'lamps,', len(things), 'things')
