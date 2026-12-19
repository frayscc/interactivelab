"""Recreate the V8 linear radiance panels as an equirectangular Radiance HDR.
Run in Blender Python (numpy supplied). HDR is in Three Y-up convention.
"""

import numpy as np
from pathlib import Path

OUT = Path("assets/experiments/electric-bell/build/rendering-spike")
W, H = 1024, 512
u, v = np.meshgrid((np.arange(W) + 0.5) / W, (np.arange(H) + 0.5) / H)
phi = (u - 0.5) * 2 * np.pi
lat = (0.5 - v) * np.pi
directions = np.stack(
    (np.cos(lat) * np.cos(phi), np.sin(lat), np.cos(lat) * np.sin(phi)), axis=-1
)
colors = np.broadcast_to([0.1, 0.103, 0.108], (H, W, 3)).copy()
distance = np.full((H, W), np.inf)
for position, size, rgb, diffuse in [
    ((-4.6, 6.8, -3.8), (6, 4.5), (6.6, 6.4, 6.1), True),
    ((5.8, 2.5, 3.6), (3.8, 6.5), (1.55, 1.6, 1.64), True),
    ((0, 8, 3.7), (7.5, 3.8), (0.72, 0.73, 0.75), True),
    ((0, -5, 0), (18, 18), (0.3, 0.27, 0.23), False),
]:
    p = np.array(position, dtype=float)
    normal = -p / np.linalg.norm(p)
    right = np.cross([0.0, 1.0, 0.0], normal)
    if np.linalg.norm(right) < 1.0e-10:
        right = np.array([1.0, 0.0, 0.0])
    else:
        right /= np.linalg.norm(right)
    up = np.cross(normal, right)
    dot = directions @ normal
    with np.errstate(divide="ignore", invalid="ignore"):
        t = (p @ normal) / dot
    local = directions * t[..., None] - p
    x = (local @ right) / size[0] + 0.5
    y = (local @ up) / size[1] + 0.5
    mask = (t > 0) & (t < distance) & (x >= 0) & (x <= 1) & (y >= 0) & (y <= 1)
    edge = np.minimum(np.minimum(x, 1 - x), np.minimum(y, 1 - y))
    e = np.clip(edge / 0.065, 0, 1)
    brightness = (
        e * e * (3 - 2 * e) * (0.88 + 0.12 * np.sin(np.pi * x))
        if diffuse
        else np.ones_like(x)
    )
    colors[mask] = np.array(rgb) * brightness[mask, None]
    distance[mask] = t[mask]
max_channel = np.max(colors, axis=-1)
_, exponent = np.frexp(max_channel)
scale = np.ldexp(np.ones_like(max_channel), 8 - exponent)
rgbe = np.concatenate(
    (
        np.clip(colors * scale[..., None], 0, 255).astype(np.uint8),
        (exponent + 128).astype(np.uint8)[..., None],
    ),
    axis=-1,
)
# Standard Radiance RLE with literal spans, to support all readers.
with open(OUT / "studio-v8.hdr", "wb") as file:
    file.write(f"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y {H} +X {W}\n".encode())
    for row in rgbe:
        file.write(bytes([2, 2, W >> 8, W & 255]))
        for channel in range(4):
            for i in range(0, W, 128):
                block = row[i : i + 128, channel]
                file.write(bytes([len(block)]))
                file.write(block.tobytes())
