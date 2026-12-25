# thai.py <rocketbox folder> <work folder> [names...]   The people of Bangkok: atlas + shape for every row of LOOKS, then char.py makes example/Assets/Models/People/<name>.glb
# Get the avatars of LOOKS first with fetch.mjs <rocketbox folder>.
# Colours are worked out in Lab. Every body texture gets a map of the position in space behind each pixel, so stripes, straps, lettering, camouflage and
# tattoos are laid on in metres instead of texture pixels and run on across seams.
import sys, os, json, subprocess, numpy as np, cv2
from pathlib import Path
from PIL import Image
HERE = Path(__file__).resolve().parent; PEOPLE = HERE.parents[1] / 'Assets/Models/People'; BLENDER = os.environ.get('BLENDER', 'C:/Program Files/Blender Foundation/Blender 5.3/blender.exe')
RB, OUT = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(); (OUT / 'bake').mkdir(parents=True, exist_ok=True)
N = 1024
rgb = lambda h: np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255
lab = lambda a: cv2.cvtColor(np.clip(a, 0, 1).astype(np.float32), cv2.COLOR_RGB2LAB)
unlab = lambda a: np.clip(cv2.cvtColor(a.astype(np.float32), cv2.COLOR_LAB2RGB), 0, 1)
step = lambda x, a, b: (lambda k: k * k * (3 - 2 * k))(np.clip((x - a) / (b - a), 0, 1))
blur = lambda a, s: cv2.GaussianBlur(a.astype(np.float32), (0, 0), s)
mix = lambda a, b, k: a + (b - a) * (k[..., None] if k.ndim == 2 else k)

SKIN = {'fair': '#d3a583', 'light': '#c79873', 'golden': '#bc8b64', 'medium': '#b1825e', 'tan': '#a07150', 'brown': '#8a6044'}

# ---------------------------------------------------------------- textures
def picture(name, tag):
    p = next(iter(sorted((RB / name).glob(f'*_{tag}.tga'))), None)
    return None if p is None else Image.open(p)
def load(name, tag, size=N):
    im = picture(name, tag); return None if im is None else np.asarray(im.convert('RGB').resize((size, size), Image.LANCZOS), np.float32) / 255

T, U = np.mgrid[0:N, 0:N].astype(np.float32) / N   # down, across
def ellipse(grow=1.):
    d = np.hypot((U - .5) / .235, (T - .335) / .235) / grow; return step(1 - d, 0, .42)   # the same as mask() in face.py
INNER = step(1.15 - np.hypot((U - .5) / .125, (T - .345) / .12), 0, .25)                 # eyes, nose, mouth: never hair
EYE = np.hypot(U - .2625, T - .931)
LOWER = ((T > .605) & (U < .125)) | ((T > .675) & (U < .215)) | ((T > .83) & (U < .36))                                                          # mouth and eyes

def even(a, m, tone, keep, local=1., flat=None):
    """Skin of colour `tone`: keeps pores, lips and shading, takes away part of the slow differences."""
    L = lab(a); w = m[..., None]; mean = (L * w).sum((0, 1)) / w.sum(); s = 34; low = blur(L * w, s) / (blur(m, s) + 1e-3)[..., None]
    if flat is not None: low = mix(low, blur(L * w, 11) / (blur(m, 11) + 1e-3)[..., None], flat) # towards the collar both parts end in exactly this tone
    t = lab(rgb(tone)[None, None])[0, 0]
    dark = t[0] / mean[0]; f = np.array([dark, .85, .85]); return unlab(t + (L - low) * f * local + (low - mean) * f * (keep if flat is None else keep * (1 - flat)[..., None]))

def hair(a, colour, m, top=1.6):
    L = lab(a)[..., 0]; w = m > .6; med = np.median(L[w]) if w.any() else 20; hi = np.percentile(L[w], 97) if w.any() else 50; t = lab(rgb(colour)[None, None])[0, 0]
    k = np.clip((L - med) / max(hi - med, 5), -1.2, top); o = np.stack([np.clip(t[0] + k * (13 + t[0] * .3), 1, 75), np.full_like(L, t[1]), np.full_like(L, t[2])], -1); return unlab(o)

def head(name, tone, haircol, look_scalp=0):
    a = load(name, 'head_color'); L = lab(a); face = ellipse(.8) * (INNER > .5); ref = np.median(L[(U > .4) & (U < .6) & (T > .36) & (T < .39)][:, 0])
    s = step(L[..., 0], ref * .42, ref * .68); hue = np.degrees(np.arctan2(L[..., 2], L[..., 1])); s *= step(np.hypot(L[..., 1], L[..., 2]), 6, 13); s[LOWER] = 0
    neck = (T > .5) & (T < .86) & (np.abs(U - .5) < .34) & (hue < 85) & (L[..., 0] > ref * .38) & (np.hypot(L[..., 1], L[..., 2]) > 11); s = np.maximum(s, blur(neck, 3) * (T > .5)); solid = s * (T < .87)
    if look_scalp: s *= 1 - look_scalp * step(np.abs(U - .5), .2, .24) * step(-T, -.33, -.28)
    sk = even(a, np.where(L[..., 0] > 8, solid, 0), tone, .8, 1, step(T, .5, .6)); hr = hair(a, haircol, 1 - s)
    # Lips, nostrils and brows stay dark against the skin; the warm shadow of a brown brow becomes the hair colour.
    out = mix(hr, sk, np.maximum(s, INNER * step(L[..., 1], 14, 20) * (L[..., 0] > ref * .3)))
    low = LOWER & ((L[..., 1] > 9) | (EYE < .11) | (L[..., 0] > 55)); out[low] = a[low]; iris = step(-EYE, -.0215, -.0165); white = (EYE < .06) & (iris < .5); e = lab(a); dark = np.stack([e[..., 0] * .42 + 2, 8 + e[..., 0] * .05, 11 + e[..., 0] * .08], -1); out = mix(out, unlab(dark), iris)
    out = np.where(white[..., None], out * np.array([.93, .9, .87]), out)
    return out, s, hr

def heads(look):
    tone, hc = SKIN[look['skin']], HAIR[look.get('hair', 'black')]; base = look['head']; a, s, hr = head(base, tone, hc, look.get('scalp', 0)); n = load(base, 'head_normal'); gear = look.get('gear')
    faces = look.get('faces') or {}; total = sum(faces.values())
    if faces:
        acc, nor, wt = np.zeros_like(a), np.zeros_like(a), np.zeros((N, N), np.float32)
        for f, w in faces.items():
            b, bs, _ = head(f, tone, hc); clear = np.maximum(INNER, step(blur(bs, 5), .72, .95)) * w; acc += b * clear[..., None]; nor += load(f, 'head_normal') * clear[..., None]; wt += clear
        m = ellipse(look.get('grow', 1)) * np.maximum(INNER, step(blur(s, 5), .72, .95)) * np.clip(wt / total * 1.6 - .4, 0, 1) * min(total, 1); wt = np.maximum(wt, 1e-3)[..., None]
        a = mix(a, acc / wt, m); n = mix(n, nor / wt, m)
    if look.get('makeup'):
        L = lab(a); lips = INNER * step(L[..., 1] - blur(L[..., 1], 30), 2, 7) * (np.abs(T - .405) < .03) * (np.abs(U - .5) < .07); L[..., 1] += lips * 11; L[..., 0] -= lips * 3; a = unlab(L)
    if look.get('gray'): # Grey at the temples and mixed in on top.
        g = (1 - s) * (T < .52) * (1 - INNER) * look['gray']; L = lab(a); L[..., 0] = L[..., 0] * (1 - g) + (L[..., 0] * 1.5 + 27) * g; L[..., 1:] *= (1 - g * .8)[..., None]; a = unlab(L)
    if gear: a = gear(a, load(base, 'head_color'), raster(base, '_head')[5])
    return a, n

# ---------------------------------------------------------------- bodies
def raster(name, part):
    """For every pixel of a texture: its triangle's bone and normal, the place in space, and the piece of the layout it belongs to."""
    z = np.load(OUT / 'bake' / f'{name}.npz'); ok = np.char.endswith(z['mat'], part); uv, pos, bone = z['uv'][ok], z['pos'][ok], z['bone'][ok]
    q = np.stack([uv[..., 0] * N, (1 - uv[..., 1]) * N], -1); ids = np.full((N, N), -1, np.int32); pic = np.zeros((N, N), np.int32)
    for i, t in enumerate(q): cv2.fillConvexPoly(pic, np.round(t * 16).astype(np.int32), i + 1, cv2.LINE_8, 4)
    ids = pic - 1; parent = list(range(len(uv))); seen = {}
    def root(i):
        while parent[i] != i: parent[i] = parent[parent[i]]; i = parent[i]
        return i
    for i in range(len(uv)):
        for k in map(tuple, np.round(uv[i], 4)):
            if k in seen: parent[root(i)] = root(seen[k])
            else: seen[k] = i
    r = np.array([root(i) for i in range(len(uv))]); _, r = np.unique(r, return_inverse=True)
    inside = ids >= 0; _, near = cv2.distanceTransformWithLabels((~inside).astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL); ys, xs = np.where(inside); lut = np.zeros(near.max() + 1, np.int64); lut[near[ys, xs]] = ids[ys, xs]; ids = lut[near]
    a, b, c = q[ids, 0], q[ids, 1], q[ids, 2]; p = np.stack([U * N, T * N], -1) + .5; v0, v1, v2 = b - a, c - a, p - a
    den = v0[..., 0] * v1[..., 1] - v1[..., 0] * v0[..., 1]; den = np.where(np.abs(den) < 1e-6, 1e-6, den); w1 = (v2[..., 0] * v1[..., 1] - v1[..., 0] * v2[..., 1]) / den; w2 = (v0[..., 0] * v2[..., 1] - v2[..., 0] * v0[..., 1]) / den
    w1, w2 = np.clip(w1, -.5, 1.5), np.clip(w2, -.5, 1.5); where = (pos[ids, 0] * (1 - w1 - w2)[..., None] + pos[ids, 1] * w1[..., None] + pos[ids, 2] * w2[..., None]).astype(np.float32)
    nor = np.cross(pos[:, 1] - pos[:, 0], pos[:, 2] - pos[:, 0]); nor /= np.linalg.norm(nor, axis=1, keepdims=True) + 1e-9
    return uv, pos, bone, r, ids, where, nor
class Body:
    def __init__(s, name):
        s.name = name; s.c = load(name, 'body_color'); s.heal(BODY.get(name, {}).get('heal', [])); s.n = load(name, 'body_normal')
        uv, pos, bone, r, ids, where3d, nor = raster(name, '_body')
        kinds = []
        for k in range(r.max() + 1):
            p = pos[r == k]; b = bone[r == k]; foot = np.mean([('Foot' in x) or ('Toe' in x) for x in b]); leg = np.mean([('Thigh' in x) or ('Calf' in x) or x == 'Pelvis' for x in b])
            kinds.append(3 if foot > .6 else 2 if leg > .6 and p[..., 2].min() < .8 else 1)
        kinds = np.array(kinds)
        s.pos = where3d
        s.nor = nor[ids]; s.isl = r[ids]; s.kind = kinds[r[ids]]; s.bone = bone[ids]; s.x, s.y, s.z = s.pos[..., 0], s.pos[..., 1], s.pos[..., 2]; s.src = s.c.copy(); s.lab = lab(s.c); s.kind = np.where((s.kind == 1) & (s.z < .3), 3, s.kind)
        s.arm = np.isin(s.bone, ['L UpperArm', 'R UpperArm', 'L Forearm', 'R Forearm']); s.hand = np.char.find(s.bone.astype(str), 'Hand') >= 0; s.hand |= np.char.find(s.bone.astype(str), 'Finger') >= 0
        L, A, B = s.lab[..., 0], s.lab[..., 1], s.lab[..., 2]; hue = np.degrees(np.arctan2(B, A)); ch = np.hypot(A, B)
        sk = (L > 40) & (ch > 13) & (hue > 28) & (hue < 76); s.hue, s.ch, s.L = hue, ch, L; lo, hi, zones = BODY.get(name, {}).get('skin', (28, 76, 'arm hand leg neck foot')).__iter__()
        sk = (L > 40) & (ch > 13) & (hue > lo) & (hue < hi); where = np.zeros((N, N), bool)
        fore = np.isin(s.bone, ['L Forearm', 'R Forearm'])
        for zone in zones.split(): where |= {'arm': s.arm, 'fore': fore, 'hand': s.hand & (s.kind == 1), 'leg': s.kind == 2, 'neck': (s.kind == 1) & (s.z > 1.2) & (np.abs(s.x) < .2), 'foot': s.kind == 3}[zone]
        sk = cv2.morphologyEx((sk & where).astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)); sk = cv2.morphologyEx(sk, cv2.MORPH_CLOSE, np.ones((13, 13), np.uint8)) > 0
        sk |= s.hand & (s.kind == 1) & (L > 30) & (ch > 9) & (hue < 85); s.skin = np.clip(blur(sk, 1.1), 0, 1); s.top = (s.kind == 1) * (1 - s.skin); s.bottom = (s.kind == 2) * (1 - s.skin); s.shoe = (s.kind == 3) * (1 - s.skin)
    def heal(s, boxes):
        m = np.zeros((N, N), np.uint8)
        for x0, y0, x1, y1 in boxes: m[int(y0 * N):int(y1 * N), int(x0 * N):int(x1 * N)] = 255
        if boxes: s.c = cv2.inpaint((s.c * 255).astype(np.uint8), m, 5, cv2.INPAINT_TELEA).astype(np.float32) / 255
    def tone(s, colour):
        m = s.skin * (s.L > 25); s.c = mix(s.c, even(s.src, np.where(m > .5, m, 0), colour, .3, .8, step(s.z, 1.27, 1.36) * (np.abs(s.x) < .2)), s.skin)
    def shade(s, m, gamma=1., ref=60):
        """Folds of the cloth, 1 on average, without the slow part (prints and fading go away)."""
        L = np.maximum(s.shadeL, 1.); w = m > .5; low = blur(L * w, ref) / (blur(w, ref) + 1e-3) if ref else np.median(L[w]); k = np.clip(L / np.maximum(low, 1), s.floor, 1.7); return np.clip(k, 0, 3) ** gamma
    def cloth(s, m, colour, gamma=.8, ref=60, fade=0):
        c = rgb(colour) if isinstance(colour, str) else colour; k = s.shade(m, gamma, ref)[..., None]; k = np.maximum(k, .42 + .42 * c.mean(-1, keepdims=True)); t = c * k
        if fade: # Worn denim: keeps the light thighs and knees.
            low = blur(s.L * (m > .5), 9) / (blur(m > .5, 9) + 1e-3); t = t * (1 + fade * (low / np.median(s.L[m > .5]) - 1))[..., None]
        s.c = mix(s.c, np.clip(t, 0, .97), m)
    def lay(s, m, colour, k=1.):
        s.c = mix(s.c, np.clip(rgb(colour) * np.clip(s.shade(s.kind == 1, .7), .55, 1.25)[..., None], 0, 1) if isinstance(colour, str) else colour, np.clip(m * k, 0, 1).astype(np.float32))
    def print(s, file, cx, cz, w, back=False, within=None, soft=True):
        """Lettering or a picture on the chest or back, `w` metres wide, centred at height cz."""
        im = Image.open(file).convert('RGBA'); h = w * im.height / im.width; im = np.asarray(im.resize((int(w * 1600), int(h * 1600)), Image.LANCZOS), np.float32) / 255; sx = -1 if back else 1
        u = ((s.x - cx) * sx / w + .5) * im.shape[1]; v = (.5 - (s.z - cz) / h) * im.shape[0]; o = cv2.remap(im, u.astype(np.float32), v.astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
        side = (s.nor[..., 1] > .1) if back else (s.nor[..., 1] < -.1); k = o[..., 3] * side * (s.kind == 1) * ~(s.arm | s.hand) * (within if within is not None else 1); s.c = mix(s.c, o[..., :3] * np.clip(s.shade(s.kind == 1, .6), .6, 1.1)[..., None], k)
    def clean(s, boxes):
        L = s.L.copy(); noise = np.random.default_rng(4).normal(0, .4, (N, N))
        for x0, y0, x1, y1 in boxes: # filled with the brightness of the plain cloth around the box
            m = np.zeros((N, N), np.float32); m[int(y0 * N):int(y1 * N), int(x0 * N):int(x1 * N)] = 1; around = (cv2.dilate(m, np.ones((61, 61))) > 0) & (m < 1) & (s.kind == s.kind[int((y0 + y1) / 2 * N), int((x0 + x1) / 2 * N)]) & (s.L > 1.5); med = np.median(s.L[around])
            ok = (around & (s.L > med * .7) & (s.L < med * 1.5)).astype(np.float32); fill = blur(s.L * ok, 26) + med * 1e-3; fill /= blur(ok, 26) + 1e-3; w = blur(m, 4); L = L * (1 - w) + (fill + noise) * w
        s.shadeL = L

# hue range of skin in this texture, and where skin may be; boxes with prints or badges to take away
BODY = {
    'Business_Male_06': dict(skin=(20, 80, 'hand')), 'Male_Adult_14': dict(skin=(20, 80, 'hand')), 'Male_Adult_08': dict(skin=(20, 80, 'hand fore')),
    'Business_Female_03': dict(skin=(35, 64, 'hand leg foot neck')), 'Male_Adult_09': dict(skin=(28, 76, 'arm hand'), heal=[(.08, .73, .135, .835)]), 'Female_Adult_03': dict(skin=(28, 76, 'arm hand neck foot'), heal=[(.25, .355, .335, .45)]), 'Female_Party_02': dict(skin=(28, 80, 'arm hand leg foot'), heal=[(.26, .29, .315, .345)]),
    'Police_Male_01': dict(skin=(20, 85, 'hand')), 'Police_Male_07': dict(skin=(20, 85, 'hand')), 'Male_Adult_07': dict(skin=(20, 85, 'hand')),
}
exec((HERE / 'thai_looks.py').read_text(encoding='utf8'))

# ---------------------------------------------------------------- atlas
W, H, HEAD = 2048, 1024, 752
def atlas(name, look):
    b = Body(look['body']); b.shadeL = b.L; b.floor = look.get('floor', .55)
    if look.get('clean'): b.clean(look['clean'])
    b.tone(SKIN[look['skin']]); look['dress'](b)
    a, n = heads(look); stemb, stemh = [next((RB / look[k]).glob('*_%s_color.tga' % t)).name[:-10] for k, t in (('body', 'body'), ('head', 'head'))]
    extras = []; op = picture(look['head'], 'opacity_color')
    if op is not None: extras.append((stemh.replace('_head', '_opacity'), op))
    for part, colour in (look.get('kit') or {}).items():
        im = next((p for p in (RB / look['body']).glob(f'*_{part}_color.tga')), None); q = np.asarray(Image.open(im).convert('RGB').resize((512, 512)), np.float32) / 255; g = q.mean(-1, keepdims=True); extras.append((stemb.replace('_body', '_' + part), Image.fromarray((np.clip(rgb(colour) * (g / max(np.median(g), .02)) ** .6, 0, 1) * 255).astype('uint8'))))
    color = np.zeros((H, W, 4), np.uint8); color[..., 3] = 255; normal = np.full((H, W, 3), (128, 128, 255), np.uint8); cells = {}; big = lambda x: (np.clip(x, 0, 1) * 255).astype(np.uint8)
    def put(key, box, c, nn=None):
        x0, y0, x1, y1 = box; size = (x1 - x0, y1 - y0); color[y0:y1, x0:x1] = np.asarray(c.convert('RGBA').resize(size, Image.LANCZOS)); cells[key] = [x0 / W, 1 - y1 / H, size[0] / W, size[1] / H]
        if nn is not None: normal[y0:y1, x0:x1] = np.asarray(Image.fromarray(big(nn)).resize(size, Image.LANCZOS))
    put(stemb, (0, 0, 1024, 1024), Image.fromarray(big(b.c)), b.n); put(stemh, (1024, 0, 2048, HEAD if extras else 1024), Image.fromarray(big(a)), n)
    for i, (k, im) in enumerate(extras):
        if k.endswith('_opacity'):
            q = np.asarray(im.convert('RGBA').resize((1024, 512), Image.LANCZOS), np.float32) / 255; vis = q[..., 3] > .4; o = hair(q[..., :3], HAIR[look.get('hair', 'black')], vis.astype(np.float32), .45); solid = blur(vis.astype(np.float32), 1) > .55; o = np.where(solid[..., None], o, o[solid].mean(0)); o = np.clip(o * .9 + .05 * look.get('gray', 0), 0, 1); im = Image.fromarray(big(np.concatenate([o, q[..., 3:]], -1)))
            # Strands in the relief as well: flat strips would shine like foil next to the scanned hair.
            g = np.random.default_rng(2).normal(0, 1, (512, 1024)).astype(np.float32); g = cv2.GaussianBlur(g, (0, 0), sigmaX=4.5, sigmaY=60); d = np.gradient(g / g.std(), axis=1) * 1.3 + np.gradient(blur(lab(q[..., :3])[..., 0], .8), axis=1) * .12; d = np.clip(d, -1.6, 1.6)
            nn = np.stack([-d, 0 * d, np.ones_like(d)], -1); nn = nn / np.linalg.norm(nn, axis=-1, keepdims=True) * .5 + .5
        else: nn = None
        put(k, (1024 + 1024 * i // len(extras), HEAD, 1024 + 1024 * (i + 1) // len(extras), 1024), im, nn)
    pre = OUT / name; Image.fromarray(color).save(f'{pre}_c.webp', quality=look.get('q', 84), alpha_quality=80, method=5, exact=True); Image.fromarray(normal).resize((1024, 512), Image.LANCZOS).save(f'{pre}_n.webp', quality=84, method=5)
    json.dump(cells, open(f'{pre}.json', 'w')); fbx = lambda n: str(RB / n / f'{n}.fbx').replace('\\', '/')
    json.dump(dict(head=fbx(look['head']) if look['head'] != look['body'] else None, faces=[[fbx(f), w] for f, w in (look.get('shape') or look.get('faces') or {}).items() if f != look['head']], **{k: look[k] for k in ('grow', 'tweak', 'girth', 'cut') if k in look}), open(f'{pre}.shape.json', 'w'))
    return fbx(look['body'])

if __name__ == '__main__':
    names = sys.argv[3:] or list(LOOKS); used = {LOOKS[n][k] for n in names for k in ('body', 'head')}; need = [n for n in sorted(used) if not (OUT / 'bake' / f'{n}.npz').exists()]
    if need: subprocess.run([BLENDER, '-b', '--factory-startup', '--python', str(HERE / 'face.py'), '--', 'bake', *sum([[str(RB / n / f'{n}.fbx'), str(OUT / 'bake' / f'{n}.npz')] for n in need], [])], check=True, stdout=subprocess.DEVNULL)
    if any(not (OUT / f'{t}.png').exists() for t in TEXTS): (OUT / 'texts.json').write_text(json.dumps(TEXTS), encoding='utf8'); subprocess.run(['node', str(HERE / 'lettering.mjs'), str(OUT), str(OUT / 'texts.json')], check=True)
    for n in names:
        fbx = atlas(n, LOOKS[n]); PEOPLE.mkdir(exist_ok=True); r = subprocess.run([BLENDER, '-b', '--factory-startup', '--python', str(HERE / 'char.py'), '--', fbx, str(PEOPLE / f'{n}.glb'), str(OUT / n)], capture_output=True, text=True, errors='replace')
        print('\n'.join(x for x in (r.stdout + r.stderr).splitlines() if x.startswith(('FACE', 'WROTE', 'Traceback', '  File', 'Error')) or 'Error' in x)); print(n, round((PEOPLE / f'{n}.glb').stat().st_size / 1e6, 2), 'MB', flush=True)
