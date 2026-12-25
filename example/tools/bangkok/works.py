"""Everything on stilts: the BTS viaduct with its stations, flyovers, the expressway, the Taksin bridge and the footbridges.
Usage: python works.py <Assets>"""
import tempfile, bisect, json, math, sys
from pathlib import Path
import numpy as np
import shapely
from shapely import LineString, Point, Polygon
from shapely.ops import linemerge, substring, unary_union
from shapely.strtree import STRtree
from buildings import BLANK, GLASS, GLOW, GRILLE, METAL, PLAIN, ROOF, SHEET, sign
from mesh import Mesh, linear, write
from plan import *
import random

RAIL = 14.6; TRACK = 2.3
grey, pale, dark, white = linear('#a09c94'), linear('#c4c1b9'), linear('#55565a'), linear('#dcdcd8')
class Tiles(dict):
    def __init__(self, name, size): self.name, self.size = name, size
    def at(self, x, z): i, j = math.floor(x / self.size), math.floor(z / self.size); return self.setdefault(f'{self.name} {i} {j}', (((i + .5) * self.size, 0, (j + .5) * self.size), Mesh()))[1]
    def save(self, path, **o): write(path, {k: v for k, v in self.items() if v[1].count}, **o)
solid, tops, fine, names = Tiles('Works', 250), Tiles('Decks', 250), Tiles('Fittings', 125), Tiles('Names', 250)
uv = lambda style, v=0: (256 * style, v)

class Way:
    """A line in space that can be asked for a place beside it."""
    def __init__(self, pts):
        self.p = np.array(pts, float); d = np.hypot(*(self.p[1:, [0, 2]] - self.p[:-1, [0, 2]]).T); self.s = np.concatenate([[0], np.cumsum(d)]); self.length = self.s[-1]
    def at(self, s, off=0.0, up=0.0):
        """off is to the right of the way."""
        s = min(max(s, 0), self.length); k = min(max(bisect.bisect_right(self.s, s) - 1, 0), len(self.p) - 2); f = (s - self.s[k]) / max(self.s[k + 1] - self.s[k], 1e-6); q = self.p[k] + (self.p[k + 1] - self.p[k]) * f
        dx, dz = self.ahead(s); return np.array([q[0] + dz * off, q[1] + up, q[2] - dx * off])
    def ahead(self, s):
        a = max(0, s - 2.5); b = min(self.length, s + 2.5); g = lambda t: (np.interp(t, self.s, self.p[:, 0]), np.interp(t, self.s, self.p[:, 2])); (x0, z0), (x1, z1) = g(a), g(b); d = math.hypot(x1 - x0, z1 - z0) or 1; return (x1 - x0) / d, (z1 - z0) / d
    def yaw(self, s): dx, dz = self.ahead(s); return math.atan2(dx, dz)
    def cuts(self, a, b, step):
        """Places between a and b, closer together in bends."""
        out = [a]; s = a
        while s < b - 0.01:
            k = step
            while k > step / 5 and (lambda u, v: u[0] * v[0] + u[1] * v[1])(self.ahead(s), self.ahead(min(b, s + k))) < 0.9995: k /= 1.6
            s = min(b, s + k)
            if b - s < 0.6: s = b
            out.append(s)
        return out

def sweep(tiles, way, a, b, profile, color, style=PLAIN, step=16, closed=True, ends=True, ground=None):
    """Pulls an outline of (right, up) along the way. The outline runs anticlockwise as seen looking ahead."""
    cuts = way.cuts(a, b, step); n = len(profile); segs = range(n if closed else n - 1)
    rings = [[way.at(s, o, u) for o, u in profile] for s in cuts]
    for i, (r, t) in enumerate(zip(rings, rings[1:])):
        m = tiles.at(*((r[0] + t[0]) / 2)[[0, 2]]); dx, dz = way.ahead((cuts[i] + cuts[i + 1]) / 2)
        for k in segs:
            (o0, u0), (o1, u1) = profile[k], profile[(k + 1) % n]; l = math.hypot(o1 - o0, u1 - u0)
            if l < 1e-6: continue
            q0, q1, q2, q3 = r[k], t[k], t[(k + 1) % n], r[(k + 1) % n]
            out, up = (u1 - u0) / l, -(o1 - o0) / l; L = cuts[i + 1] - cuts[i]
            m.quad(q0, q1, q2, q3, color if not callable(color) else color(k), ((256 * style, cuts[i] % 200), (256 * style, cuts[i] % 200 + L), (256 * style + l, cuts[i] % 200 + L), (256 * style + l, cuts[i] % 200)) if style in (GRILLE, SHEET) else (uv(style),) * 4, (dz * out, up, -dx * out))
    if closed and ends:
        for s, back in ((cuts[0], -1), (cuts[-1], 1)):
            p = Polygon(profile)
            if not p.is_valid: continue
            import mapbox_earcut as earcut
            c = np.array(profile, float); i = earcut.triangulate_float64(c, np.array([len(c)], np.uint32)); dx, dz = way.ahead(s); q = [way.at(s, *c[j]) for j in i]
            if len(q): tiles.at(q[0][0], q[0][2]).add(q, (dx * back, 0, dz * back), color if not callable(color) else color(0), uv(style))
rect = lambda o0, o1, u0, u1: [(o0, u0), (o1, u0), (o1, u1), (o0, u1)]

def stairs(way, a, b, o0, o1, y0, y1, rail=True):
    """From height y0 at a to y1 at b (heights above the way). A slope to walk on, with steps showing above it."""
    n = max(2, round(abs(y1 - y0) / 0.175)); h = (y1 - y0) / n; d = (b - a) / n
    P0, P1 = (lambda s, o, y: way.at(s, o, y)), None; m = solid.at(*way.at((a + b) / 2, o0)[[0, 2]]); f = fine.at(*way.at((a + b) / 2, o0)[[0, 2]])
    q = [P0(a, o0, y0), P0(a, o1, y0), P0(b, o1, y1), P0(b, o0, y1)]; nn = np.cross(q[1] - q[0], q[3] - q[0]); nn = nn / np.linalg.norm(nn); nn = nn if nn[1] > 0 else -nn
    m.quad(*q, grey, (uv(PLAIN),) * 4, nn); low = [p - (0, 0.42, 0) for p in q]; m.quad(low[1], low[0], low[3], low[2], pale, (uv(PLAIN),) * 4, -nn)
    dx, dz = way.ahead((a + b) / 2)
    for o, e, k in ((o0, -1, (0, 3)), (o1, 1, (1, 2))):
        u, v = q[k[0]], q[k[1]]; m.quad(u - (0, 0.42, 0), v - (0, 0.42, 0), v + (0, 0.16, 0), u + (0, 0.16, 0), pale, (uv(PLAIN),) * 4, (dz * e, 0, -dx * e))
        if rail:
            f.tube([u + (0, 1.0, 0), v + (0, 1.0, 0)], 0.035, white, 5, uv(METAL)); k0 = max(2, int(abs(b - a) / 1.5))
            for t in range(k0 + 1): w = u + (v - u) * t / k0; f.tube([w, w + (0, 1.0, 0)], 0.022, white, 4, uv(METAL))
            for off in (0.4, 0.7): f.tube([u + (0, off, 0), v + (0, off, 0)], 0.016, white, 4, uv(METAL))
    for k in range(n):
        s0, s1 = a + d * k, a + d * (k + 1); y = y0 + h * (k + 0.5) + 0.07; lo = min(o0, o1) + 0.03; hi = max(o0, o1) - 0.03
        A, B, C, D = P0(s0, lo, y), P0(s1, lo, y), P0(s1, hi, y), P0(s0, hi, y); f.quad(A, B, C, D, linear('#8f8b84'), (uv(PLAIN),) * 4, (0, 1, 0))
        s = s0 if h > 0 else s1; e = -1 if h * d > 0 else 1; A, B = P0(s, lo, y), P0(s, hi, y); f.quad(A - (0, abs(h), 0), B - (0, abs(h), 0), B, A, linear('#d9a321') if k % 1 == 0 and False else linear('#6f6c66'), (uv(PLAIN),) * 4, (dx * e, 0, dz * e))

def railing(way, a, b, o, y, h=1.1, glass=False):
    dxz = lambda s: way.at(s, o, y)
    cuts = way.cuts(a, b, 8)
    for s, t in zip(cuts, cuts[1:]):
        u, v = dxz(s), dxz(t); m = fine.at(*((u + v) / 2)[[0, 2]]); m.tube([u + (0, h, 0), v + (0, h, 0)], 0.035, white, 5, uv(METAL)); n = max(1, round((t - s) / 1.6))
        for k in range(n): w = u + (v - u) * k / n; m.tube([w, w + (0, h, 0)], 0.025, white, 4, uv(METAL))
        for f in (0.35, 0.7): m.tube([u + (0, h * f, 0), v + (0, h * f, 0)], 0.016, white, 4, uv(METAL))

"""Middle and half the width of the feet on the ground, for the lanes that have to keep clear of them."""
PIERS = []
def pier(way, s, top, w, d, head, foot=0.0, style=PLAIN):
    """A column with chamfered corners that widens to carry the deck."""
    x, y, z = way.at(s); m = solid.at(x, z); dx, dz = way.ahead(s); q = lambda o, a, h: (x + dz * o + dx * a, h, z - dx * o + dz * a); c = 0.28
    ring = lambda w, d: [(-w + c, -d), (w - c, -d), (w, -d + c), (w, d - c), (w - c, d), (-w + c, d), (-w, d - c), (-w, -d + c)]
    levels = [(foot, w, d), (top - 2.6, w, d), (top - 1.5, w + (head - w) * 0.35, d), (top - 0.55, head, d * 0.95), (top, head, d * 0.95)]
    for (y0, w0, d0), (y1, w1, d1) in zip(levels, levels[1:]):
        a, b = ring(w0, d0), ring(w1, d1)
        for k in range(8):
            j = (k + 1) % 8; A, B, C, D = q(*a[k], y0), q(*a[j], y0), q(*b[j], y1), q(*b[k], y1); o = ((a[k][0] + a[j][0]) / 2, (a[k][1] + a[j][1]) / 2); n = np.cross(np.subtract(D, A), np.subtract(B, A)); n = n / (np.linalg.norm(n) or 1)
            if n[0] * (dz * o[0] + dx * o[1]) + n[2] * (-dx * o[0] + dz * o[1]) < 0: n = -n
            m.quad(A, B, C, D, pale, ((256 * BLANK, y0), (256 * BLANK, y0), (256 * BLANK, y1), (256 * BLANK, y1)), n)
    if foot > -1: PIERS.append((round(float(x), 2), round(float(z), 2), max(w, d) + 0.35))
    if foot > -1: m.box((x, 0, z), (w * 2 + 0.7, 0.55, d * 2 + 0.7), linear('#b9b6ae'), way.yaw(s), uv(PLAIN))
    # Yellow and black at the foot, for the drivers.
    if foot > -1:
        for k in range(4): m.box((x, 0.55 + 0.3 * k, z), (w * 2 + 0.05, 0.3, d * 2 + 0.05), linear('#d9a321' if k % 2 else '#1c1c1c'), way.yaw(s), uv(PLAIN), top=False)

# --- The railway -----------------------------------------------------------------------------------------------------------
STATIONS = [('Saphan Taksin', 'สะพานตากสิน', 'S6', (-1544, -629)), ('Surasak', 'สุรศักดิ์', 'S5', (-761, -579)), ('Saint Louis', 'เซนต์หลุยส์', 'S4', (-195, -407)), ('Chong Nonsi', 'ช่องนนทรี', 'S3', (89, -78)), ('Sala Daeng', 'ศาลาแดง', 'S2', (632, 450))]
def railway():
    one = BTS[0]; other = BTS[1]; west = [BTS[6], BTS[3]] if len(BTS) > 6 else []
    long = linemerge([one, *west]) if west else one
    if long.geom_type != 'LineString': long = max(long.geoms, key=lambda l: l.length)
    if long.coords[0][0] > long.coords[-1][0] and False: long = long.reverse()
    if Point(long.coords[0]).distance(Point(-2788, -392)) > Point(long.coords[-1]).distance(Point(-2788, -392)): long = long.reverse()
    # The middle between both tracks.
    pts = []; L = long.length; s = 0
    while s <= L:
        p, q = long.interpolate(s), long.interpolate(min(L, s + 1)); e = 0.0
        if other.distance(p) < 8: n = other.interpolate(other.project(p)); d = math.dist((p.x, p.y), (q.x, q.y)) or 1; e = ((n.x - p.x) * (q.y - p.y) - (n.y - p.y) * (q.x - p.x)) / d / 2
        pts.append((p, q, e)); s += 8
    e = np.convolve(np.pad([t[2] for t in pts], 6, 'edge'), np.ones(13) / 13, 'valid'); out = []
    for (p, q, _), k in zip(pts, e): d = math.dist((p.x, p.y), (q.x, q.y)) or 1; out.append((p.x + (q.y - p.y) / d * k, p.y - (q.x - p.x) / d * k))
    l = LineString(out); a = np.array([l.interpolate(t).coords[0] for t in np.arange(0, l.length, 5.0)])
    for _ in range(6): a[1:-1] = (a[:-2] + 2 * a[1:-1] + a[2:]) / 4
    inside = [k for k, p in enumerate(a) if X0 - 60 < p[0] < X1 + 60 and Z0 - 60 < p[1] < Z1 + 60]; a = a[inside[0]:inside[-1] + 1]
    return Way([(x, RAIL, z) for x, z in a])

def viaduct(way, stops):
    beam = [(-1.9, -2.5), (1.9, -2.5), (2.5, -1.0), (4.55, -0.72), (4.55, 0.75), (4.33, 0.75), (4.33, -0.45), (-4.33, -0.45), (-4.33, 0.75), (-4.55, 0.75), (-4.55, -0.72), (-2.5, -1.0)]
    zones = [(s - 66, s + 66) for s in stops]; cur = 0; runs = []
    for a, b in zones: runs.append((cur, max(cur, a))); cur = max(cur, b)
    runs.append((cur, way.length))
    for a, b in runs:
        if b - a > 1: sweep(solid, way, a, b, beam, lambda k: grey if k in (6,) else pale, step=15)
    for a, b in zones: a, b = max(0, a), min(way.length, b); sweep(solid, way, a, b, [(-1.9, -2.5), (1.9, -2.5), (2.5, -1.0), (3.75, -0.72), (3.75, -0.45), (-3.75, -0.45), (-3.75, -0.72), (-2.5, -1.0)], pale, step=15)
    for side in (-1, 1):
        for g in (-0.72, 0.72): o = side * TRACK + g; sweep(fine, way, 0, way.length, rect(o - 0.32, o + 0.32, -0.45, -0.16), linear('#87837b'), step=20, ends=False); sweep(fine, way, 0, way.length, rect(o - 0.036, o + 0.036, -0.16, 0.0), linear('#7d7f84'), METAL, step=20, ends=False)
        o = side * (TRACK + 1.45); sweep(fine, way, 0, way.length, rect(o - 0.07, o + 0.07, -0.25, 0.08), linear('#c9b98f'), step=20, ends=False)
    water_ = unary_union([river, canals]); shapely.prepare(water_); shapely.prepare(road_middle)
    s = 10
    while s < way.length - 5:
        # Onto the reservation if there is one close by.
        best = min((k for k in np.arange(-7, 7.5, 1.0)), key=lambda k: (shapely.contains_xy(road_middle, *way.at(s + k)[[0, 2]]), abs(k))); t = s + best; p = way.at(t)
        if AREA.buffer(70).contains(Point(p[0], p[2])): pier(way, t, RAIL - 2.5, 0.95, 0.95, 1.95, -6.0 if shapely.contains_xy(river, p[0], p[2]) else -0.5 if False else 0.0)
        s += 29

def station(way, s, n, L=66):
    name, thai, code, _ = STATIONS[n]; a, b = max(1, s - L), min(way.length - 1, s + L); y = 1.05
    concourse = -6.4; m0, m1 = s - 44, s + 44
    # Hall below the tracks.
    for o0, o1 in ((-9.2, 9.2),): sweep(solid, way, m0, m1, rect(o0, o1, concourse - 0.55, concourse), lambda k: linear('#b9b5ab') if k == 2 else pale, step=11)
    for side in (-1, 1):
        o = side * 9.1; gates = [(m0 + 3, m0 + 7), (m1 - 7, m1 - 3)]; cur = m0
        for g0, g1 in gates + [(m1, m1)]:
            if g0 - cur > 0.5: sweep(solid, way, cur, g0, rect(min(o, o - side * 0.12), max(o, o - side * 0.12), concourse, concourse + 1.1), white, step=11); sweep(fine, way, cur, g0, rect(o - 0.04, o + 0.04, concourse + 1.1, concourse + 3.0), linear('#86a4a8'), GRILLE, step=11, closed=False)
            cur = g1
        # Platforms with a hole where the stairs come up.
        hole = [(s - 26, s - 13), (s + 13, s + 26)]; inner, outer = 3.86, 8.7; cur = a
        for g0, g1 in hole + [(b, b)]:
            o0, o1 = sorted((side * inner, side * outer)); sweep(solid, way, cur, g0, rect(o0, o1, y - 0.55, y), lambda k: linear('#a8a59d') if k == 2 else pale, step=11)
            if g1 > g0: o0, o1 = sorted((side * inner, side * 5.9)); sweep(solid, way, g0, g1, rect(o0, o1, y - 0.55, y), lambda k: linear('#a8a59d') if k == 2 else pale, step=13); railing(way, g0, g1, side * 5.95, y)
            cur = g1
        for (g0, g1), turn in zip(hole, (1, -1)):
            lo, hi = sorted((side * 6.15, side * 8.4)); stairs(way, *((g0, g1) if turn > 0 else (g1, g0)), lo, hi, concourse, y)
        o0, o1 = sorted((side * 4.35, side * 4.7)); sweep(fine, way, a, b, rect(o0, o1, y, y + 0.012), linear('#d9a321'), step=11, ends=False)
        o0, o1 = sorted((side * 8.6, side * 8.72)); sweep(solid, way, a, b, rect(o0, o1, y - 0.55, y + 1.25), white, step=11)
        # A stripe in the green of the line.
        o0, o1 = sorted((side * 8.72, side * 8.76)); sweep(fine, way, a, b, rect(o0, o1, y - 0.1, y + 0.35), linear('#0f7a4f'), step=11)
        # Waved roof on steel arms.
        r = [(side * 2.6, 6.55), (side * 4.2, 6.35), (side * 6.2, 5.75), (side * 8.2, 4.85), (side * 9.7, 3.95)]; th = 0.14; ring_ = r + [(o, u + th) for o, u in r[::-1]]
        if side < 0: ring_ = ring_[::-1]
        sweep(solid, way, a - 2, b + 2, ring_, lambda k: linear('#d5d8d6'), step=11)
        t = a + 4
        while t < b - 2:
            q = lambda o, u: way.at(t, side * o, u); m = fine.at(*q(8, 0)[[0, 2]]); m.tube([q(8.45, y), q(8.45, 4.6)], 0.13, linear('#b9bdbb'), 7, uv(METAL)); m.tube([q(8.45, 3.2), q(5.6, 5.85), q(3.0, 6.4)], 0.09, linear('#b9bdbb'), 6, uv(METAL)); m.tube([q(8.45, 4.55), q(9.6, 3.95)], 0.07, linear('#b9bdbb'), 5, uv(METAL))
            if int(t) % 2 == 0 or True: f = fine.at(*q(6, 0)[[0, 2]]); p = q(5.6, 5.2); f.box(p, (0.16, 0.08, 4.4), (255, 250, 235), way.yaw(t), uv(GLOW), bottom=True)
            t += 9.5
        for t in (s - 34, s, s + 34): p = way.at(t, side * 7.9, y + 2.6); sign(names.at(p[0], p[2]), 'name', p, 3.6, 0.9, way.yaw(t) + (math.pi / 2), RNG, cell=n)
        for t in (s - 52, s - 8, s + 8, s + 48):
            p = way.at(t, side * 7.6, y); m = fine.at(p[0], p[2]); m.box(p, (0.5, 0.45, 2.2), linear('#8c9296'), way.yaw(t), uv(METAL)); m.box(p + (0, 0.45, 0), (0.62, 0.05, 2.3), linear('#c7cbcc'), way.yaw(t), uv(METAL))
        for t in (m0 + 14, s, m1 - 14): p = way.at(t, side * 9.35, concourse + 0.4); sign(names.at(p[0], p[2]), 'name', p, 6.4, 1.6, way.yaw(t) + math.pi / 2, RNG, cell=n)
        # Down to the pavement: a landing across the lane, then stairs along the kerb.
        for g0, g1, turn in ((m0 + 3, m0 + 7, 1), (m1 - 7, m1 - 3, -1)):
            mid = (g0 + g1) / 2; reach = None; drop = RAIL + concourse
            for o in np.arange(10.5, 40, 0.5):
                run = [way.at(mid + turn * k, side * (o + 1.3))[[0, 2]] for k in (4, 10, 16)]
                if all(shapely.contains_xy(footway, *p) for p in run): reach = o; break
            if reach is None:
                for o in np.arange(10.5, 40, 0.5):
                    run = [way.at(mid + turn * k, side * (o + 1.3))[[0, 2]] for k in (4, 10, 16)]
                    if not any(shapely.contains_xy(street_only, *p) or shapely.contains_xy(river, *p) for p in run): reach = o; break
            if reach is None: print('no stairs', name, side); continue
            o0, o1 = sorted((side * 9.2, side * (reach + 2.5))); sweep(solid, way, g0, g1, rect(o0, o1, concourse - 0.45, concourse), lambda k: linear('#b9b5ab') if k == 2 else pale, step=8)
            for e in (g0, g1) : cross = Way([way.at(e, side * 9.2, concourse), way.at(e, side * (reach + (2.5 if (e == g0) == (turn > 0) else 0.1)), concourse)]); railing(cross, 0, cross.length, 0, 0)
            railing(way, g0, g1, side * (reach + 2.5), concourse)
            e = g1 if turn > 0 else g0; o0, o1 = sorted((side * (reach + 0.1), side * (reach + 2.45))); stairs(way, e + turn * 14.6, e, o0, o1, -RAIL + 0.13, concourse)
            c = way.at(mid, side * (reach + 1.3)); solid.at(c[0], c[2]).box((c[0], 0, c[2]), (0.7, drop - 0.4, 0.7), pale, way.yaw(mid), (256 * BLANK, 1))
            # A light roof over the stairs.
            u, v = way.at(e + turn * 12, side * (reach + 1.3), -RAIL + 4.2), way.at(e, side * (reach + 1.3), concourse + 2.7); w = Way([u, v]); sweep(solid, w, 0, w.length, rect(-1.55, 1.55, 0, 0.09), linear('#cfd4d2'), step=20)
            for f in (0.03, 0.5, 0.97): p = w.at(w.length * f, 1.25); q = p[1]; g = way; m = fine.at(p[0], p[2]); m.tube([p - (0, 2.7, 0), p], 0.05, white, 5, uv(METAL)); p = w.at(w.length * f, -1.25); m.tube([p - (0, 2.7, 0), p], 0.05, white, 5, uv(METAL))
            p = way.at(e + turn * 15.4, side * (reach + 2.1), -RAIL); m = fine.at(p[0], p[2]); m.tube([p, p + (0, 3.4, 0)], 0.06, white, 6, uv(METAL)); sign(names.at(p[0], p[2]), 'name', p + (0, 3.2, 0), 2.6, 0.65, way.yaw(e), RNG, cell=n)
    # Ticket hall, kiosks and lights.
    for t in (s - 14, s + 14):
        for side in (-1, 1):
            p = way.at(t, side * 3.2, concourse); m = solid.at(p[0], p[2]); m.box(p, (3.4, 2.7, 6), white, way.yaw(t), (256 * PLAIN, 0)); q = way.at(t, side * 5.0, concourse + 2.0); sign(names.at(p[0], p[2]), 'name', q, 3.6, 0.9, way.yaw(t) + math.pi / 2, RNG, cell=8 + (int(t) + side) % 4)
        for k in np.arange(-3, 3.5, 1.0): p = way.at(s + (t - s) * 1.6, k * 1.3, concourse); fine.at(p[0], p[2]).box(p, (0.28, 1.05, 1.7), linear('#9aa2a6'), way.yaw(t), uv(METAL))
    for t in np.arange(m0 + 4, m1, 8):
        for o in (-6, 6): p = way.at(t, o, -2.72); fine.at(p[0], p[2]).box(p, (0.2, 0.07, 3.0), (240, 250, 255), way.yaw(t), uv(GLOW), bottom=True)
    # Extra columns at both sides carry the platforms.
    for t in np.arange(a + 8, b, 29.0):
        p = way.at(t); m = solid.at(p[0], p[2]); w = Way([way.at(t, -8.6), way.at(t, 8.6)]); sweep(solid, w, 0, w.length, rect(-0.6, 0.6, y - 1.6, y - 0.55), pale, step=30) if abs(t - s) > 44 else None

# --- Streets above streets -------------------------------------------------------------------------------------------------
def flyovers():
    strips = [(r, r.line.buffer(r.width / 2 - 0.35, cap_style='flat')) for r in HIGH]; tree = STRtree([s for _, s in strips]); lows = unary_union([r.line.buffer(r.width / 2 + 1.0) for r in LOW if r.kind]); shapely.prepare(lows)
    ways = {}
    for r in HIGH:
        pts = [(P[k][0], HEIGHT.get(k, 0), P[k][1]) for k in r.nodes]; dense = []
        # Heights bend softly, so long pieces get points in between.
        for u, v in zip(pts, pts[1:]):
            d = math.dist((u[0], u[2]), (v[0], v[2])); n = max(1, int(d / 12)); dense += [tuple(np.add(u, np.multiply(np.subtract(v, u), k / n))) for k in range(n)]
        dense.append(pts[-1]); w = Way(dense)
        for _ in range(4): w.p[1:-1, 1] = (w.p[:-2, 1] + 2 * w.p[1:-1, 1] + w.p[2:, 1]) / 4
        ways[r.id] = w
    for r, strip in strips:
        w = ways[r.id]; h = r.width / 2 + 0.45; cuts = w.cuts(0, w.length, 12)
        for s, t in zip(cuts, cuts[1:]):
            mid = (s + t) / 2; p = w.at(mid)
            if not (X0 - 40 < p[0] < X1 + 40 and Z0 - 40 < p[2] < Z1 + 40): continue
            m, g = solid.at(p[0], p[2]), tops.at(p[0], p[2]); dx, dz = w.ahead(mid); up = np.array([0, 1.0, 0])
            L0, R0, L1, R1 = w.at(s, -h, 0.02), w.at(s, h, 0.02), w.at(t, -h, 0.02), w.at(t, h, 0.02); g.quad(L0, R0, R1, L1, (255, 255, 255), ((0, 0),) * 4, up)
            low = p[1] < 3.2; e = lambda q: np.array([q[0], -0.1, q[2]]); inset = 0 if low else min(1.6, h * 0.35); depth = 1.35
            l0, r0, l1, r1 = (e(L0), e(R0), e(L1), e(R1)) if low else (w.at(s, -h + inset, -depth), w.at(s, h - inset, -depth), w.at(t, -h + inset, -depth), w.at(t, h - inset, -depth))
            V = (256 * BLANK, 3.0); m.quad(l1, l0, L0, L1, pale, (V,) * 4); m.quad(r0, r1, R1, R0, pale, (V,) * 4)
            if not low: m.quad(l0, l1, r1, r0, grey, (uv(PLAIN),) * 4, (0, -1, 0))
            # Barriers, open where another deck joins.
            for side in (-1, 1):
                c = w.at(mid, side * h * 0.995)
                if any(strips[k][0] is not r and strips[k][1].distance(Point(c[0], c[2])) < 0.5 and abs(ways[strips[k][0].id].at(LineString(ways[strips[k][0].id].p[:, [0, 2]]).project(Point(c[0], c[2])))[1] - c[1]) < 2 for k in tree.query(Point(c[0], c[2]).buffer(1))) or c[1] < 0.35: continue
                o = side * h; a0, a1, b0, b1 = w.at(s, o - side * 0.32, 0), w.at(t, o - side * 0.32, 0), w.at(s, o - side * 0.12, 0.95), w.at(t, o - side * 0.12, 0.95); c0, c1, d0, d1 = w.at(s, o, 0), w.at(t, o, 0), w.at(s, o, 0.95), w.at(t, o, 0.95)
                for q in ((a0, a1, b1, b0, (-dz * side, 0.2, dx * side)), (c0, c1, d1, d0, (dz * side, 0, -dx * side)), (b0, b1, d1, d0, (0, 1, 0))): m.quad(*q[:4], pale, (V,) * 4, q[4])
            for o in ([-r.width / 2 + 0.45, r.width / 2 - 0.45]): A, B, C, D = w.at(s, o - 0.07, 0.035), w.at(s, o + 0.07, 0.035), w.at(t, o + 0.07, 0.035), w.at(t, o - 0.07, 0.035); g.quad(A, B, C, D, (255, 255, 255), ((1, 0),) * 4, up)
        for k in range(1, r.lanes):
            o = -r.width / 2 + r.width * k / r.lanes; two = not r.oneway and k == r.lanes // 2; s = 1.0
            while s < w.length - 3:
                e = min(w.length, s + (9 if two else 3)); c = w.at(s)
                if AREA.contains(Point(c[0], c[2])):
                    for off in ((-0.13, 0.13) if two else (0,)): tops.at(c[0], c[2]).quad(w.at(s, o + off - 0.06, 0.035), w.at(s, o + off + 0.06, 0.035), w.at(e, o + off + 0.06, 0.035), w.at(e, o + off - 0.06, 0.035), (255, 255, 255), ((2 if two else 1, 0),) * 4, up)
                s = e if two else e + 6
        s = 14.0
        while s < w.length - 8:
            t = min((s + k for k in np.arange(-8, 8.5, 2.0)), key=lambda t: (shapely.contains_xy(lows, *w.at(t)[[0, 2]]), abs(t - s))); p = w.at(t); s += 30
            if p[1] < 3.4 or not AREA.contains(Point(p[0], p[2])): continue
            free = not shapely.contains_xy(lows, p[0], p[2]); wet = shapely.contains_xy(river, p[0], p[2])
            if free: pier(w, t, p[1] - 1.35, min(1.3, r.width * 0.14), 0.75, r.width * 0.33, -6.0 if wet else 0.0)
            else:
                # A frame with one leg on each side of the street below.
                legs = []
                for side in (-1, 1):
                    o = next((o for o in np.arange(3, 26, 1.0) if not shapely.contains_xy(lows, *w.at(t, side * o)[[0, 2]])), None)
                    if o is not None: legs.append(side * o)
                if len(legs) == 2:
                    cross = Way([w.at(t, legs[0] - 0.9), w.at(t, legs[1] + 0.9)]); sweep(solid, cross, 0, cross.length, rect(-0.8, 0.8, -2.75, -1.35), pale, step=40)
                    for o in legs: q = w.at(t, o); solid.at(q[0], q[2]).box((q[0], 0, q[2]), (1.3, q[1] - 2.7, 1.3), pale, w.yaw(t), (256 * BLANK, 2.0))
    return ways

def footbridges():
    """Bridges and stairs for people as the map has them."""
    HI = 6.3; high = {}; ways = []
    for i, t, n in WAYS:
        h = t.get('highway')
        if h in ('footway', 'pedestrian', 'path', 'corridor', 'steps') and len(n) > 1 and AREA.contains(LineString([P[k] for k in n]).centroid): ways.append((i, t, n))
    for i, t, n in ways:
        if t.get('highway') != 'steps' and t.get('bridge') and number(t.get('layer'), 1) >= 1:
            if t.get('area') == 'yes': continue
            for k in n: high[k] = 8.2 if RAILWAY.distance(Point(P[k])) < 14 or SKY.distance(Point(P[k])) < 3 else HI
    count = 0
    for i, t, n in ways:
        steps = t.get('highway') == 'steps'
        if t.get('area') == 'yes' or steps and not (n[0] in high) ^ (n[-1] in high) or not steps and not (t.get('bridge') and number(t.get('layer'), 1) >= 1): continue
        c = LineString([P[k] for k in n])
        # The station has its own ways down.
        if any(c.centroid.distance(Point(q)) < 74 and RAILWAY.distance(c.centroid) < 40 for *_, q in STATIONS) and SKY.distance(c) > 12: continue
        if c.length < 3: continue
        if steps:
            a, b = high.get(n[0], 0.12), high.get(n[-1], 0.12); w = Way([(P[k][0], 0, P[k][1]) for k in (n[0], n[-1])])
            if w.length > abs(a - b) * 0.8: stairs(w, 0, w.length, -1.0, 1.0, a, b); count += 1
            continue
        w = Way([(*(P[k][0], high[k]), P[k][1]) for k in n]); sweep(solid, w, 0, w.length, rect(-1.35, 1.35, -0.4, 0), lambda k: grey if k == 2 else linear('#5f8f7a'), step=12); [railing(w, 0, w.length, o, 0) for o in (-1.3, 1.3)]; count += 1
        for s in ([w.length / 2] if w.length < 24 else [2, w.length - 2]):
            p = w.at(s)
            if not shapely.contains_xy(street_only, p[0], p[2]): solid.at(p[0], p[2]).box((p[0], 0, p[2]), (0.5, p[1] - 0.4, 0.5), pale, w.yaw(s), (256 * BLANK, 2))
        if w.length > 14: sweep(solid, w, 0, w.length, rect(-1.6, 1.6, 2.7, 2.8), linear('#6f9a86'), SHEET, step=12); [fine.at(*w.at(s, o)[[0, 2]]).tube([w.at(s, o), w.at(s, o, 2.7)], 0.05, white, 5, uv(METAL)) for s in np.arange(1, w.length, 4.0) for o in (-1.3, 1.3)]
    print(count, 'footbridges and stairs')

def skywalk():
    """The round bridge at Chong Nonsi with its white arches."""
    for p in polys(SKY):
        c = p.representative_point(); y = 8.2; m = solid.at(c.x, c.y); m.flat(p, y, linear('#b0aaa0'), uv(PLAIN)); m.flat(p, y - 0.6, pale, uv(PLAIN), up=False)
        for r in (p.exterior, *p.interiors):
            r = list(shapely.orient_polygons(Polygon(r)).exterior.coords); r = r if r[0] and Polygon(r).equals(Polygon(p.exterior)) else r[::-1]
            for a, b in zip(r, r[1:]): m.wall(a, b, y - 0.6, y, linear('#e2e2de'), uv(PLAIN), uv(PLAIN))
            w = Way([(x, y, z) for x, z in r]); railing(w, 0, w.length, 0, 0)
            t = 5.0
            while t < w.length:
                q = w.at(t)
                if not shapely.contains_xy(street_only, q[0], q[2]): solid.at(q[0], q[2]).lathe((q[0], 0, q[2]), [(0.45, 0), (0.38, y - 1.6), (0.9, y - 0.6)], pale, 10, uv(PLAIN))
                t += 14
            if r[0] and Polygon(r).area > 500 and len(r) > 10:
                for k in range(3):
                    A, B = w.at(w.length * (k / 3 + 0.02)), w.at(w.length * (k / 3 + 0.36)); arc = [A + (B - A) * f + np.array([0, 9.5 * math.sin(math.pi * f), 0]) for f in np.linspace(0, 1, 15)]; fine.at(*A[[0, 2]]).tube(arc, 0.22, white, 7, uv(METAL))
                    for f in range(2, 13): q = w.at(w.length * (k / 3 + 0.02 + 0.34 * f / 14)); fine.at(*A[[0, 2]]).tube([arc[f], q + (0, 1, 0)], 0.03, white, 4, uv(METAL))

if __name__ == '__main__':
    assets = Path(sys.argv[1]); RNG = random.Random(5)
    street_only = unary_union([road, alley]); footway = walk; road_middle = street_only; [shapely.prepare(g) for g in (street_only, footway, river)]
    SKY = unary_union([ring(n) for _, t, n in WAYS if t.get('highway') == 'pedestrian' and t.get('area') == 'yes' and 'Skywalk' in t.get('name:en', '')])
    line = railway(); RAILWAY = LineString(line.p[:, [0, 2]]); stops = [RAILWAY.project(Point(q)) for *_, q in STATIONS]
    viaduct(line, stops); [station(line, s, n) for n, s in enumerate(stops)]; ways = flyovers(); footbridges(); skywalk()
    out = assets / 'Models/Bangkok'; solid.save(out / 'Works.glb'); tops.save(out / 'Decks.glb'); fine.save(out / 'Fittings.glb'); names.save(out / 'Names.glb')
    l = RAILWAY.simplify(0.08)
    json.dump(PIERS, open(Path(tempfile.gettempdir()) / 'neon-bay-piers.json', 'w'))
    (assets / 'Scripts/lib/bangkok-rail.ts').write_text('// Made by tools/bangkok/works.py from OpenStreetMap, (c) OpenStreetMap contributors, ODbL. Do not edit.\n/** The middle of the viaduct from the river to the park: x, z, x, z ... Trains keep left. */\nexport const RAIL = { height: %s, track: %s, line: %s, stops: %s }\n' % (RAIL, TRACK, json.dumps([round(v, 2) for p in l.coords for v in p], separators=(',', ':')), json.dumps([{'name': n, 'thai': t, 'at': round(s, 1)} for (n, t, *_), s in zip(STATIONS, stops)], ensure_ascii=False)), encoding='utf8')
    print('line', round(RAILWAY.length), [round(s) for s in stops])
