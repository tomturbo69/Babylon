"""Draws the leaves and builds the trees of the country: each once for close by and once as two crossed pictures of itself for far away.
Usage: python trees.py <Assets> <preview.png> <scans: bark_brown_02_*.jpg of Poly Haven>"""
import json, math, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
import scipy.ndimage as nd

A = Path(sys.argv[1]); rng = np.random.default_rng(4); SIZE = 2048
def leaves(n, w, h, long, wide, tones, bunch):
    """A twig full of leaves, light ones on top."""
    im = Image.new('RGBA', (w * 2, h * 2)); d = ImageDraw.Draw(im)
    for i in range(n):
        f = i / n; r = math.sqrt(rng.random()) * 0.44; a = rng.uniform(0, 2 * math.pi); x, y = w * 2 * (0.5 + r * math.cos(a)), h * 2 * (0.5 + r * math.sin(a) * bunch); t = math.atan2(y - h * 1.15, x - w) + rng.normal(0, 0.7); l, b = long * 2 * rng.uniform(.7, 1.2), wide * 2 * rng.uniform(.7, 1.1)
        c0, c1 = np.array(tones[0]), np.array(tones[1]); c = c0 + (c1 - c0) * np.clip(f * 0.75 + rng.uniform(-.2, .25), 0, 1); u, v = (math.cos(t), math.sin(t)), (-math.sin(t), math.cos(t))
        P = lambda s, q: (x + u[0] * l * s + v[0] * b * q, y + u[1] * l * s + v[1] * b * q)
        d.polygon([P(-.5, 0), P(-.2, .42), P(.15, .5), P(.5, 0), P(.15, -.5), P(-.2, -.42)], fill=(*c.astype(int), 255)); d.polygon([P(-.5, 0), P(-.2, .42), P(.15, .5), P(.5, 0)], fill=(*(c * .82).astype(int), 255)); d.line([P(-.5, 0), P(.45, 0)], fill=(*np.minimum(c * 1.25, 255).astype(int), 255), width=2)
    return im.resize((w, h), Image.LANCZOS)
def frond(w, h):
    im = Image.new('RGBA', (w * 2, h * 2)); d = ImageDraw.Draw(im)
    for k in range(150):
        s = k / 150; x = w * 2 * (0.03 + 0.95 * s); long = h * .92 * math.sin(math.pi * min(1, s * .9 + .12)) ** .6
        for q in (-1, 1):
            t = rng.uniform(.85, 1.15); c = np.array((58, 92, 30)) * rng.uniform(.7, 1.35) + np.array((18, 14, 0)) * s; e = (x + long * .55, h + q * long * t); d.polygon([(x - 4, h), (x + 5, h), e], fill=(*np.clip(c, 0, 255).astype(int), 255))
    d.line([(0, h), (w * 1.95, h)], fill=(128, 124, 60, 255), width=9); return im.resize((w, h), Image.LANCZOS)
def bark(w, h):
    y, x = np.mgrid[0:h, 0:w]; n = nd.gaussian_filter(rng.normal(size=(h, w)), (22, 2.2), mode='wrap'); n /= n.std(); m = nd.gaussian_filter(rng.normal(size=(h, w)), 24, mode='wrap'); m /= m.std(); g = np.clip(.62 + .16 * n + .10 * m, .2, 1); c = np.stack([g * 122, g * 108 + m * 5, g * 88], -1); return Image.fromarray(np.dstack([np.clip(c, 0, 255), np.full((h, w), 255)]).astype(np.uint8), 'RGBA')
atlas = Image.new('RGBA', (SIZE, SIZE)); SLOT = {}
def put(name, im, x, y, pad=6): atlas.paste(im, (x, y)); w, h = im.size; SLOT[name] = ((x + pad) / SIZE, (y + pad) / SIZE, (x + w - pad) / SIZE, (y + h - pad) / SIZE)
put('broad', leaves(330, 512, 512, 40, 17, ((24, 40, 14), (98, 128, 46)), .92), 0, 0); put('fine', leaves(620, 512, 512, 27, 9, ((30, 46, 14), (118, 140, 52)), .9), 512, 0); put('frond', frond(768, 256), 1024, 0); bark(256, 512); SCAN = Path(sys.argv[3]); scan = lambda n: Image.open(SCAN / f'bark_brown_02_{n}.jpg').convert('RGB').resize((512, 512), Image.LANCZOS).crop((128, 0, 384, 512))
put('bark', Image.fromarray(np.clip(np.array(scan('diff')) * .85, 0, 255).astype(np.uint8)).convert('RGBA'), 1792, 0)

class Tree:
    def __init__(self): self.p, self.n, self.t, self.c = [], [], [], []
    def quad(self, q, n, slot, shade, flip=False):
        u0, v0, u1, v1 = SLOT[slot]; t = [(u0, v1), (u1, v1), (u1, v0), (u0, v0)]
        if flip: t = [t[1], t[0], t[3], t[2]]
        for i in (0, 1, 2, 0, 2, 3): self.p.append(q[i]); self.n.append(n[i] if np.ndim(n[0]) else n); self.t.append(t[i]); self.c.append(shade[i] if np.ndim(shade) else shade)
    def limb(self, a, b, r0, r1, sides=5, shade=.8):
        a, b = np.array(a, float), np.array(b, float); d = (b - a) / np.linalg.norm(b - a); u = np.cross(d, (0.31, 0.2, 0.93)); u /= np.linalg.norm(u); v = np.cross(d, u)
        for k in range(sides):
            s, t = 2 * math.pi * k / sides, 2 * math.pi * (k + 1) / sides; o, w = u * math.cos(s) + v * math.sin(s), u * math.cos(t) + v * math.sin(t); self.quad([a + o * r0, a + w * r0, b + w * r1, b + o * r1], [o, w, w, o], 'bark', shade)
    def crown(self, middle, size, n, slot, card, floor=.45):
        """Cards all around a lump, lit as if the lump were round, darker inside and below."""
        m = np.array(middle, float); size = np.array(size, float)
        for k in range(n):
            y = 1 - 2 * (k + .5) / n; a = k * 2.399963; o = np.array([math.sqrt(1 - y * y) * math.cos(a), y, math.sqrt(1 - y * y) * math.sin(a)]); at = m + o * size * rng.uniform(.62, .95); f = o * .8 + rng.normal(0, .45, 3); f /= np.linalg.norm(f); u = np.cross((0, 1, 0), f); u /= np.linalg.norm(u) + 1e-6; v = np.cross(f, u); s = card * rng.uniform(.8, 1.2); roll = rng.uniform(-.5, .5); u, v = u * math.cos(roll) + v * math.sin(roll), v * math.cos(roll) - u * math.sin(roll)
            q = [at - u * s - v * s, at + u * s - v * s, at + u * s + v * s, at - u * s + v * s]; ns = [(p - m) / size + (0, .35, 0) for p in q]; ns = [x / np.linalg.norm(x) for x in ns]; self.quad(q, ns, slot, [float(np.clip(floor + (1 - floor) * ((p - m)[1] / size[1] * .5 + .55), .3, 1.1)) for p in q], rng.random() < .5)
def broad():
    t = Tree(); t.limb((0, -1.2, 0), (.2, 5.5, .1), .52, .34); t.limb((.2, 5.5, .1), (-.1, 9.5, .3), .34, .2)
    for a, r, y, s in ((.3, 2.7, 10.3, 2.5), (2.2, 3, 11.4, 2.7), (4.1, 2.8, 9.9, 2.4), (5.4, 2.2, 12.6, 2.3), (1.2, .4, 13.4, 2.6)): c = (r * math.cos(a), y, r * math.sin(a)); t.limb((.05, 7.6, .2), (c[0] * .8, y - .8, c[2] * .8), .17, .07, 3); t.crown(c, (s, s * .74, s), 13, 'broad', 1.55)
    return t
def slim():
    t = Tree(); t.limb((0, -1, 0), (0, 5, .2), .26, .15, 4); t.limb((0, 5, .2), (.2, 8.6, 0), .15, .06, 4); t.crown((.1, 7.2, .1), (1.9, 2.9, 1.9), 22, 'fine', 1.3); t.crown((.6, 4.7, -.5), (1.4, 1.2, 1.4), 9, 'fine', 1.05); return t
def bush():
    t = Tree(); t.crown((0, .9, 0), (1.5, 1.1, 1.5), 12, 'fine', .95, .5); t.crown((1.3, .6, .7), (.9, .8, .9), 6, 'broad', .8, .5); return t
def palm():
    t = Tree(); P = [np.array((.5 * (k / 5) ** 2 * 2.2, -1 + 10.4 * k / 5, .2 * k / 5)) for k in range(6)]
    for k in range(5): t.limb(P[k], P[k + 1], .24 - .022 * k, .218 - .022 * k, 5, .95)
    top = P[-1]
    for k in range(17):
        a = k * 2.399963; up = .75 - 1.25 * k / 17; d = np.array((math.cos(a), 0, math.sin(a))); side = np.array((-math.sin(a), 0, math.cos(a))); q = top.copy(); long = 1.25; w = .62; u0, v0, u1, v1 = SLOT['frond']; pts = [q]; e = up
        for j in range(3): q = q + (d * math.cos(e) + np.array((0, math.sin(e), 0))) * long; pts.append(q); e -= .52
        for j in range(3):
            f0, f1 = u0 + (u1 - u0) * j / 3, u0 + (u1 - u0) * (j + 1) / 3; n = np.array((d[0] * .3, 1, d[2] * .3)); n /= np.linalg.norm(n); a_, b_ = pts[j], pts[j + 1]; q4 = [a_ - side * w, b_ - side * w, b_ + side * w, a_ + side * w]; tt = [(f0, v1), (f1, v1), (f1, v0), (f0, v0)]
            for i in (0, 1, 2, 0, 2, 3): t.p.append(q4[i]); t.n.append(n); t.t.append(tt[i]); t.c.append(.72 + .3 * (1 - k / 17))
    return t
def picture(t, w, h, axis):
    """What a tree looks like from the side."""
    P = np.array(t.p); half = max(np.abs(P[:, [0, 2]]).max(), 1); top = P[:, 1].max(); X = (P[:, axis] / half * .5 + .5) * w; Yy = h - (P[:, 1] / top) * h; Zz = P[:, 2 - axis]; tex = np.array(atlas).astype(float); img = np.zeros((h, w, 4)); buf = np.full((h, w), -1e9); T = np.array(t.t) * SIZE; C = np.array(t.c); NN = np.array(t.n)
    for k in range(0, len(P), 3):
        x, y, z = X[k:k + 3], Yy[k:k + 3], Zz[k:k + 3]; x0, x1, y0, y1 = max(0, int(x.min())), min(w, int(x.max()) + 2), max(0, int(y.min())), min(h, int(y.max()) + 2)
        if x0 >= x1 or y0 >= y1: continue
        gy, gx = np.mgrid[y0:y1, x0:x1] + .5; D = (y[1] - y[2]) * (x[0] - x[2]) + (x[2] - x[1]) * (y[0] - y[2])
        if abs(D) < 1e-6: continue
        a = ((y[1] - y[2]) * (gx - x[2]) + (x[2] - x[1]) * (gy - y[2])) / D; b = ((y[2] - y[0]) * (gx - x[2]) + (x[0] - x[2]) * (gy - y[2])) / D; c = 1 - a - b; W = np.stack([a, b, c], -1); ins = (W >= 0).all(-1); zz = W @ z; uv = W @ T[k:k + 3]; s = tex[np.clip(uv[..., 1].astype(int), 0, SIZE - 1), np.clip(uv[..., 0].astype(int), 0, SIZE - 1)]; ok = ins & (s[..., 3] > 110) & (zz > buf[y0:y1, x0:x1]); shade = (W @ C[k:k + 3]) * (.72 + .38 * np.clip(W @ NN[k:k + 3, 1], -.4, 1)); v = img[y0:y1, x0:x1]; v[ok] = np.concatenate([np.clip(s[..., :3] * shade[..., None], 0, 255), np.full((*s.shape[:2], 1), 255)], -1)[ok]; q = buf[y0:y1, x0:x1]; q[ok] = zz[ok]
    return Image.fromarray(img.astype(np.uint8), 'RGBA'), half, top
out = {}; y = 540
for i, (name, make) in enumerate((('broad', broad), ('slim', slim), ('palm', palm), ('bush', bush))):
    t = make(); far = Tree()
    for axis in (0, 2):
        im, half, top = picture(t, 480, 700 if name != 'bush' else 340, axis); slot = f'{name}{axis}'; put(slot, im, 8 + 500 * i, y + (axis // 2) * 740, 2); s = np.array((1, 0, 0)) if axis == 0 else np.array((0, 0, 1)); up = np.array((0, top, 0))
        l, r = np.array((-.45, .75, .3)), np.array((.45, .75, -.3)); far.quad([-s * half, s * half, s * half + up, -s * half + up], [s * -.5 + (0, .7, 0), s * .5 + (0, .7, 0), s * .4 + (0, 1, 0), s * -.4 + (0, 1, 0)], slot, 1.0)
    for k, q in ((name, t), (name + 'Far', far)): out[k] = dict(p=np.round(np.array(q.p), 3).ravel().tolist(), n=np.round(np.array(q.n) / np.linalg.norm(np.array(q.n), axis=1)[:, None], 2).ravel().tolist(), t=[round(v, 4) for a in q.t for v in (a[0], 1 - a[1])], c=np.round(q.c, 2).tolist())
    print(name, len(t.p) // 3, 'triangles', round(top, 1), 'm')
# Colour runs on below the transparent part, or edges would turn dark in the distance.
a = np.array(atlas); hole = a[..., 3] < 40; idx = nd.distance_transform_edt(hole, return_distances=False, return_indices=True); a[..., :3] = a[..., :3][tuple(idx)]; Image.fromarray(a).save(A / 'Textures/Trees.png', optimize=True)
# The rest of the set. Light leaves lie on top, so brightness is height; the bark has scans of its own.
h = nd.gaussian_filter(a[..., :3].mean(-1).astype(float), .9); gx, gy = np.gradient(h, axis=1), np.gradient(h, axis=0); nz = np.full_like(h, 26.); l = np.sqrt(gx ** 2 + gy ** 2 + nz ** 2); N = np.stack([-gx / l, gy / l, nz / l], -1) * 127.5 + 127.5
deep = np.clip(1 - (nd.gaussian_filter(h, 7) - h) / 40, .45, 1); O = np.stack([deep * 255, np.clip(190 - (h - h.mean()) * .5, 130, 235), np.zeros_like(h)], -1)
N[0:512, 1792:2048] = np.array(scan('nor')); arm = np.array(scan('arm')); O[0:512, 1792:2048] = arm * (1, 1, 0)
Image.fromarray(N.astype(np.uint8)).save(A / 'Textures/Trees_n.jpg', quality=90); Image.fromarray(O.astype(np.uint8)).save(A / 'Textures/Trees_orm.jpg', quality=88)
(A / 'Data/Trees.json').write_text(json.dumps(out, separators=(',', ':'))); Image.alpha_composite(Image.new('RGBA', atlas.size, (150, 170, 190, 255)), atlas).resize((1000, 1000)).save(sys.argv[2])
