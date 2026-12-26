"""Packs CC0 scans from Poly Haven (<id>_diff, _nor, _arm, _disp.jpg in one folder) into the maps the game uses.
Usage: python surfaces.py <folder with the scans> <Assets/Textures>

For the ground, walls and roads, beside the colour (_c) and the normals with roughness (_n) that are there already:
  HeightLand/OcclusionLand.png   displacement and ambient occlusion of grass, sand, rock and forest floor in red, green, blue and alpha
  HeightTown/OcclusionTown.png   the same of asphalt, paving, plaster and gravel
  Forest_n.jpg, Gravel_n.jpg     normal x, normal y, roughness
For all models, one set each in Surfaces/: <Name>_c = colour, _n = normal x, normal y, roughness, _d = occlusion, displacement, metal"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image
S, T = map(Path, sys.argv[1:3])
def load(id, map_, size, mode='RGB'):
    im = Image.open(S / f'{id}_{map_}.jpg')
    if mode == 'L' and im.mode.startswith('I'): a = np.asarray(im, np.float32); im = Image.fromarray((a / max(a.max(), 1) * 255).astype('uint8'))
    return np.asarray(im.convert(mode).resize((size, size), Image.LANCZOS), np.float32) / 255
def even(h):
    """Uses the whole range, without letting single stones decide it."""
    a, b = np.percentile(h, (0.5, 99.5)); return np.clip((h - a) / max(b - a, 1e-4), 0, 1)
def save(a, p, **k): p.parent.mkdir(exist_ok=True); Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype('uint8')).save(p, **k); print(p.name, p.stat().st_size // 1024, 'KB')
JPG = dict(quality=90, subsampling=0)
for name, ids in dict(Land=('leafy_grass', 'sand_01', 'rock_face_03', 'forest_leaves_02'), Town=('asphalt_02', 'gravel_concrete_03', 'painted_plaster_wall', 'gravel_floor_02')).items():
    # Alpha never gets to 0, where browsers lose the other three.
    h = np.dstack([even(load(i, 'disp', 512, 'L')) for i in ids]); o = np.dstack([load(i, 'arm', 512)[..., 0] for i in ids])
    save(h * .92 + .08, T / f'Height{name}.png', optimize=True); save(o * .92 + .08, T / f'Occlusion{name}.png', optimize=True)
for name, id in dict(Forest='forest_leaves_02', Gravel='gravel_floor_02').items():
    n = load(id, 'nor', 1024); n[..., 2] = load(id, 'arm', 1024)[..., 1]; save(n, T / f'{name}_n.jpg', **JPG)
for name, id in dict(Paint='green_metal_rust', Metal='rusty_metal_04', Leather='brown_leather', Fabric='cotton_jersey', Bark='bark_brown_02', Concrete='painted_plaster_wall', Rock='mossy_rock', Wood='brown_planks_08').items():
    a = load(id, 'arm', 512); n = load(id, 'nor', 512); n[..., 2] = a[..., 1]
    save(load(id, 'diff', 512), T / f'Surfaces/{name}_c.jpg', quality=88); save(n, T / f'Surfaces/{name}_n.jpg', **JPG)
    save(np.dstack([a[..., 0], even(load(id, 'disp', 512, 'L')), a[..., 2]]), T / f'Surfaces/{name}_d.jpg', **JPG)
