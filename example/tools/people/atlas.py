# atlas.py <rb/files/Name> <materials,comma> <out prefix> [look]   Body left, head top right, everything else below it.
import sys, json, numpy as np
from pathlib import Path
from PIL import Image
src, mats, out, *look = sys.argv[1:]; src = Path(src); W, H = 2048, 1024
stems = mats.split(','); color = Image.new('RGBA', (W, H), (0, 0, 0, 255)); normal = Image.new('RGB', (W, H), (128, 128, 255)); cells = {}
extra = [m for m in stems if not m.endswith(('_body', '_head'))]
def art(m, tag):
    p = src / f"{m.replace('equpiment', 'equipment')}_{tag}.tga"
    return Image.open(p) if p.exists() else None
def dress(im, look):
    a = np.asarray(im.convert('RGB'), np.float32) / 255; l = a.mean(-1, keepdims=True); mx, mn = a.max(-1, keepdims=True), a.min(-1, keepdims=True); sat = (mx - mn) / (mx + 1e-3)
    y = np.linspace(0, 1, a.shape[0])[:, None, None]; x = np.linspace(0, 1, a.shape[1])[None, :, None]
    purple = np.clip((sat - .22) * 6, 0, 1) * (a[..., 2:] > a[..., 1:2] * 1.15)
    skin = (y > .83) & ((x < .25) | (x > .74)) & (a[..., :1] > .25)
    cloth = np.clip(l * 2.6 + .52, 0, .93) * np.array([1, .975, .93])
    shirt = np.clip(l * 1.9, 0, 1) * np.array([.25, .95, .92])
    shoes = (y > .85) & ~skin & (((x > .22) & (x < .38)) | ((x > .62) & (x < .78)))
    r = np.where(purple > .5, shirt, cloth); r = np.where(shoes, np.clip(l * 2.2 + .35, 0, .9) * np.array([1, .95, .86]), r); r = np.where(skin, a, r)
    return Image.fromarray((np.clip(r, 0, 1) * 255).astype('uint8'))
for m in stems:
    if m.endswith('_body'): box = (0, 0, 1024, 1024)
    elif m.endswith('_head'): box = (1024, 0, 2048, 640 if extra else 1024)
    else: i, n = extra.index(m), len(extra); box = (1024 + 1024 * i // n, 640, 1024 + 1024 * (i + 1) // n, 1024)
    size = (box[2] - box[0], box[3] - box[1]); c, n_ = art(m, 'color'), art(m, 'normal')
    if c is None: print('no colour for', m); c = Image.new('RGBA', (8, 8), (90, 90, 90, 255))
    if look and m.endswith('_body'): c = dress(c, look[0])
    color.paste(c.convert('RGBA').resize(size, Image.LANCZOS), box[:2])
    if n_: normal.paste(n_.convert('RGB').resize(size, Image.LANCZOS), box[:2])
    cells[m] = [box[0] / W, 1 - box[3] / H, size[0] / W, size[1] / H]
color.save(out + '_c.webp', quality=86, alpha_quality=80, method=5); normal.resize((1024, 512), Image.LANCZOS).save(out + '_n.webp', quality=88, method=5)
json.dump(cells, open(out + '.json', 'w'))
