"""Paints Assets/Textures/IblNight.hdr, what shiny things reflect at night: a dark sky, the moon and the haze over the city.
Run from the example folder: python tools/nightsky.py"""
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

m = picture.max(-1)
e = np.ceil(np.log2(m)).astype(int)
rgbe = np.concatenate([np.clip(picture / np.exp2(e)[..., None] * 256, 0, 255), (e + 128)[..., None]], -1).astype(np.uint8)
with open('Assets/Textures/IblNight.hdr', 'wb') as f:
    f.write(b'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y %d +X %d\n' % (H, W))
    for row in rgbe:
        f.write(bytes([2, 2, W >> 8, W & 255]))
        for c in range(4):
            for k in range(0, W, 128):
                part = row[k:k + 128, c]
                f.write(bytes([len(part)]) + part.tobytes())
weight = np.cos(up)
print('mean', (picture * weight[..., None]).sum((0, 1)) / weight.sum())
