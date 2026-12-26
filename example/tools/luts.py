"""Makes the colour tables of the game, one for each light. Usage: python luts.py <Assets/Textures>"""
import sys
from pathlib import Path
import numpy as np
N = 25; T = Path(sys.argv[1]) / 'Luts'; T.mkdir(exist_ok=True)
a = np.linspace(0, 1, N); b, g, r = np.meshgrid(a, a, a, indexing='ij'); C = np.stack([r, g, b], -1).reshape(-1, 3)
luma = lambda c: (c @ (.2126, .7152, .0722))[:, None]
step = lambda e0, e1, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - e0) / (e1 - e0), 0, 1))
def grade(name, saturation, shadows, lights, contrast=.0, fade=.0, greens=0., skin=0.):
    c = C.copy(); y = luma(c)
    # An S curve like film, that leaves black and white where they are.
    c = c + contrast * (step(0, 1, c) - c); y = luma(c)
    # Split toning: one tint for the dark parts, another for the bright ones, brightness kept.
    for tint, w in ((shadows, 1 - step(0, .55, y)), (lights, step(.4, 1, y))):
        t = np.array(tint, float); t /= t @ (.2126, .7152, .0722); c = c * (1 + (t - 1) * w * (1 - step(.93, 1, y)))
    y = luma(c); mx = c.max(1, keepdims=True); mn = c.min(1, keepdims=True); s = (mx - mn) / np.maximum(mx, 1e-4)
    # Pale colours gain more than strong ones, so nothing turns to neon.
    c = y + (c - y) * (1 + saturation * (1 - .7 * s))
    # Digital greens lean towards olive, as on film.
    green = np.clip(c[:, 1:2] - np.maximum(c[:, :1], c[:, 2:]), 0, 1); c = c + green * greens * np.array([.55, -.18, -.12])
    c = fade * np.array([.9, 1., 1.15]) * (1 - c) ** 3 + c
    c = np.clip(c, 0, 1)
    (T / f'{name}.cube').write_text(f'TITLE "{name}"\nLUT_3D_SIZE {N}\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n' + '\n'.join('%.4f %.4f %.4f' % tuple(v) for v in c) + '\n')
grade('Day', .14, (.93, 1., 1.10), (1.045, 1.0, .93), .22, .010, .55)
grade('Dusk', .10, (.95, .99, 1.12), (1.10, .985, .86), .20, .014, .6)
grade('Night', .08, (.90, 1.0, 1.14), (1.06, 1.0, .90), .12, .006, .4)
grade('Rain', -.16, (.94, 1., 1.08), (.98, 1.0, 1.02), .12, .018, .5)
