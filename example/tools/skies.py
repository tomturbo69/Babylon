"""Paints what shiny things reflect when no photograph fits. Assets/Textures/IblNight.hdr: a dark sky, the moon and the haze over the
city. IblRain.hdr: a closed cover of cloud.  Run from the example folder: python tools/skies.py"""
import numpy as np

W, H = 256, 128
v, u = np.mgrid[0:H, 0:W]
up = np.pi / 2 - (v + 0.5) / H * np.pi            # height above the horizon
turn = (u + 0.5) / W * 2 * np.pi - np.pi          # the game turns the picture to where the moon stands
d = np.stack([np.sin(turn) * np.cos(up), np.sin(up), np.cos(turn) * np.cos(up)], -1)

h = np.clip(np.sin(up), 0, 1)[..., None]
sky = np.array([0.20, 0.17, 0.30]) * (1 - h) ** 1.5 + np.array([0.050, 0.065, 0.14])
haze = np.array([0.62, 0.34, 0.30]) * np.exp(-h * 9)
rng = np.random.default_rng(1980)
# Lit windows and neon along the skyline.
lights = np.zeros((H, W, 3))
colours = np.array([[1.0, 0.62, 0.30], [1.0, 0.25, 0.55], [0.25, 0.80, 1.0], [1.0, 0.80, 0.55]])
for _ in range(260):
    lights[rng.integers(H // 2 - 9, H // 2), rng.integers(0, W)] += colours[rng.integers(0, 4)] * rng.uniform(1, 5)
ground = np.array([0.15, 0.10, 0.095]) * np.ones((H, W, 3))
picture = np.where(up[..., None] > 0, sky + haze + lights, ground)

moon = np.array([0, np.sin(0.9), np.cos(0.9)])
away = np.arccos(np.clip(d @ moon, -1, 1))[..., None]
picture = picture + np.array([1.0, 0.97, 0.92]) * 85 * np.exp(-(away / 0.035) ** 2) + np.array([0.6, 0.68, 0.9]) * 0.5 * np.exp(-away * 5)
# As much light as the photograph of the dusk gives, or the shadows would jump when night falls.
picture = picture * 1.5

# A rainy day: an even lid of cloud, brighter overhead, with large soft shapes in it.
cloud = np.zeros((H, W))
for size, weight in ((4, 0.5), (8, 0.3), (16, 0.2)):
    knots = rng.random((size + 1, size * 2 + 1)); knots[:, -1] = knots[:, 0]
    y, x = v / H * size, u / W * size * 2
    j, i = y.astype(int), x.astype(int)
    fy, fx = (t * t * (3 - 2 * t) for t in (y - j, x - i))
    cloud += weight * ((knots[j, i] * (1 - fx) + knots[j, i + 1] * fx) * (1 - fy) + (knots[j + 1, i] * (1 - fx) + knots[j + 1, i + 1] * fx) * fy)
rain = np.where(up[..., None] > 0, np.array([0.80, 0.86, 0.94]) * (0.62 + 0.35 * h + 0.45 * (cloud[..., None] - 0.5)), np.array([0.26, 0.26, 0.26]))


def save(name, picture):
    m = picture.max(-1)
    e = np.ceil(np.log2(m)).astype(int)
    rgbe = np.concatenate([np.clip(picture / np.exp2(e)[..., None] * 256, 0, 255), (e + 128)[..., None]], -1).astype(np.uint8)
    with open(f'Assets/Textures/{name}.hdr', 'wb') as f:
        f.write(b'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y %d +X %d\n' % (H, W))
        for row in rgbe:
            f.write(bytes([2, 2, W >> 8, W & 255]))
            for c in range(4):
                for k in range(0, W, 128):
                    part = row[k:k + 128, c]
                    f.write(bytes([len(part)]) + part.tobytes())
    weight = np.cos(up)
    print(name, 'mean', (picture * weight[..., None]).sum((0, 1)) / weight.sum())


save('IblNight', picture)
save('IblRain', rain)
