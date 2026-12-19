"""Generate glTF PBR channels at source UVs. All lengths below refer to the bell's CAD in mm."""

import json
import sys
import zlib
from pathlib import Path
import numpy as np
from PIL import Image
from term_hardware import finish

DIR = Path("assets/experiments/electric-bell/build/rendering-spike/finish")
TAU = np.float32(np.pi * 2)


def sat(x):
    return np.clip(x, 0.0, 1.0)


def gauss(x):
    return np.exp(-x * x)


def smooth(x):
    x = sat(x)
    return x * x * (3 - 2 * x)


def tint(rgb, weight, delta):
    rgb += weight[..., None] * np.array(delta, dtype="f")


def emboss(normal, height):
    # GLTF V runs downwards. The green normal channel points towards negative image Y.
    dy, dx = np.gradient(height)
    normal[:, :, 0] -= 0.5 * dx
    normal[:, :, 1] += 0.5 * dy


class Surface:
    def __init__(self, rgb, orm, normal, rng):
        self.rgb, self.orm, self.normal, self.rng = rgb, orm, normal, rng
        self.h, self.w = rgb.shape[:2]
        v, u = np.ogrid[: self.h, : self.w]
        self.u, self.v = (u.astype("f") + 0.5) / self.w, (v.astype("f") + 0.5) / self.h

    def grain(self, sx=1, sy=None):
        # Band-limited noise at different physical scales. Seed is independent per part.
        sy = sy or sx
        a = self.rng.standard_normal(
            (max(2, round(self.h / sy)), max(2, round(self.w / sx))), dtype=np.float32
        )
        if a.shape == (self.h, self.w):
            return a
        return np.asarray(
            Image.fromarray(a).resize((self.w, self.h), Image.Resampling.BICUBIC)
        )

    def strokes(self, groups):
        # Short, tapered marks in UV-pixel coordinates. A slight curl, pressure falloff
        # and broken line weight avoid the appearance of uniformly engraved hairlines.
        field = np.zeros((self.h, self.w), dtype="f")
        rng = self.rng
        for x, y, n, spread, angle, length, width in groups:
            for _ in range(n):
                a = angle + rng.normal(0, 0.18)
                c, s = np.cos(a), np.sin(a)
                cx, cy = rng.normal([x, y], spread)
                extent = rng.uniform(0.25, 1.15) * length * 0.5
                w = rng.uniform(0.5, 1.25) * width
                r = int(extent + 4 * w + 3)
                i, j = max(0, int(cy) - r), max(0, int(cx) - r)
                k, l = min(self.h, int(cy) + r), min(self.w, int(cx) + r)
                if i >= k or j >= l:
                    continue
                yy, xx = np.ogrid[i:k, j:l]
                u, v = xx - cx, yy - cy
                f = (c * u + s * v) / extent
                p = (c * v - s * u) - rng.normal(0, 0.035) * extent * f * f
                stroke = gauss(p / w) * sat(1 - f * f) ** 0.48 * rng.uniform(0.25, 1)
                field[i:k, j:l] += stroke
        return sat(field * (0.86 + 0.19 * self.grain(2)))

    def polished_brass(self, used):
        # The bell GLB's outer UV radius includes arc-length correction for the skirt.
        x, y = (self.u - 0.5) / 0.475, (self.v - 0.5) / 0.475
        r = np.hypot(x, y)
        a = np.arctan2(y, x)
        shell = (r <= 1.01).astype("f")
        variation = self.grain(58) * 0.62 + self.grain(18) * 0.31 + self.grain(5) * 0.16
        fine = self.grain()
        # Small tool-feed variations with occasional partial runs at raised ridges.
        phase = r * 119 + 0.14 * np.sin(42 * r) + 0.042 * np.cos(2 * a + 12 * r)
        ring = np.cos(TAU * phase)
        polish = smooth(0.35 + self.grain(67) * 0.55)
        groove = gauss((phase - np.floor(phase) - 0.49) / 0.15) * polish
        rub = self.strokes(
            [
                (235, 404, 6, 27, 1.86, 85, 0.73),
                (657, 268, 5, 24, 0.43, 58, 0.66),
                (749, 692, 7, 24, -0.92, 87, 0.6),
                (305, 723, 7, 46, 0.66, 68, 0.65),
            ]
        )
        rough = self.orm[:, :, 1]
        # Flatten overly broad highlight on the skirt but leave the rolled lip satin.
        rough += shell * (
            -0.018
            + 0.014 * variation
            + 0.009 * fine
            + 0.044 * groove
            + 0.009 * ring
            + 0.10 * rub
        )
        tint(
            self.rgb,
            shell * (variation + 0.23 * ring + fine * 0.12),
            (0.017, 0.021, 0.019),
        )
        tint(self.rgb, groove + rub, (-0.026, -0.039, -0.038))
        height = (0.023 * ring - 0.065 * groove - 0.28 * rub + 0.012 * fine) * shell
        if used:
            oxide = (
                self.grain(74) * 0.5
                + self.grain(26) * 0.32
                + self.grain(9) * 0.23
                + self.grain(2) * 0.14
            )
            # 5.7 mm washer, CAD outer radius 29.2 mm, 28.4 mm axial envelope.
            collar = gauss((r - 0.146 - 0.006 * variation) / 0.043)
            bead = gauss((r - 0.961) / 0.039)
            patch = smooth(0.39 + 0.51 * oxide + 0.075 * variation)
            film = (
                (0.055 + 0.153 * patch + 0.17 * bead + 0.48 * collar)
                * sat(0.74 + 0.34 * oxide + 0.14 * fine)
                * shell
            )
            # Hammer impact at 27 mm height, on the -Z side of the moving dome.
            land = 0.72 * 29.015 / 29.2 + 0.28 * 16 / 28.4
            impact = gauss((x + 0.028) / 0.036) * gauss((y + land) / 0.012)
            scratches = self.strokes(
                [
                    (354, 364, 8, 36, 0.69, 126, 0.95),
                    (247, 662, 5, 15, 2.45, 73, 0.8),
                    (819, 576, 5, 20, 1.3, 74, 0.87),
                    (593, 804, 4, 20, -0.12, 114, 0.75),
                    (536, 441, 4, 23, -0.41, 60, 0.94),
                    (452, 180, 7, 10, 0.8, 47, 0.6),
                    (490, 102, 4, 12, 0.04, 36, 0.72),
                ]
            )
            # A broken, partly buffed oil transfer at the shoulder. Only roughness,
            # not albedo, carries the ridge pattern. No complete stamped print.
            px, py = x - 0.53, y - 0.29
            d = np.hypot(px + 0.38 * py + 0.017, py * 1.4 + 0.15 * px * px)
            pad = (
                gauss((d - 0.18) / 0.12)
                * gauss((px - 0.08) / 0.132)
                * smooth(0.36 + 0.48 * variation + 0.24 * self.grain(10))
            )
            oil = pad * (0.42 + 0.58 * gauss(np.sin(d * 185 + 0.35 * variation) * 1.5))
            wipe = (
                gauss((r - 0.74) / 0.14)
                * smooth(0.5 + np.sin(a * 3.7 + 0.1) * 0.59)
                * (0.5 + 0.23 * variation)
            )
            tint(self.rgb, film, (-0.20, -0.245, -0.175))
            tint(self.rgb, impact + 0.47 * scratches, (0.084, 0.091, 0.105))
            self.orm[:, :, 2] -= 0.095 * film + 0.024 * oil
            rough += (
                0.158 * film
                + 0.122 * oil
                - 0.083 * impact
                - 0.044 * wipe
                + 0.21 * scratches
            )
            height += -0.52 * scratches - 0.045 * film + 0.016 * impact
        rough[:] = np.clip(rough, 0.135, 0.58)
        emboss(self.normal, height)

    def walnut_wood(self, used):
        x, z = (self.u - 0.5) * 256 / 0.95, (self.v - 0.3425) * 164 / 0.635
        top = smooth((0.668 - self.v) * 155)
        gr = self.grain(51, 2.6) * 0.67 + self.grain(13, 1.2) * 0.46
        pores = smooth((-self.grain(8, 1.4) - 1.04) * 1.1)
        # The board has independent strips for veneer, plywood and underside.
        tint(self.rgb, top * gr, (0.024, 0.020, 0.017))
        tint(self.rgb, top * pores, (-0.066, -0.063, -0.055))
        rough = self.orm[:, :, 1]
        rough += top * (pores * 0.1 + 0.022 * gr + 0.017 * self.grain(71))
        h = top * (0.035 * gr - 0.108 * pores)
        if used:
            cloud = self.grain(43) * 0.54 + self.grain(12) * 0.31 + self.grain(2) * 0.15
            edges = np.minimum(128 - np.abs(x), 82 - np.abs(z))
            rounded = gauss((edges - 1.1) / 3)
            grip = gauss((x + 124) / 7) * gauss((z + 8) / 39) + gauss(
                (x - 123) / 7
            ) * gauss((z - 15) / 35)
            # Finish dulls around static ferrules and retains a little dirt in the recesses.
            dirt = np.zeros_like(cloud)
            for cx, cz, radius in [
                (i, j, 3.6) for i in (-116.5, 116.5) for j in (-70.5, 70.5)
            ] + [
                (-100.8, 60.5, 5.5),
                (-87.2, 60.5, 5.5),
                (-94, -44, 5.5),
                (-74, -8.5, 5.5),
                (36, 60.5, 5.5),
            ]:
                dist = np.hypot(x - cx, z - cz)
                dirt += gauss((dist - radius) / 1.32) * sat(0.78 + 0.5 * cloud)
            ox = np.maximum(abs(x - 76.5) - 27.5, 0)
            oz = np.maximum(abs(z - 62.5) - 7.4, 0)
            dirt += gauss(np.hypot(ox, oz) / 0.98) * sat(0.54 + 0.4 * cloud)
            # Occasional small dents on exposed carrying edges, along grain.
            marks = self.strokes(
                [
                    (1844, 485, 6, 63, 1.23, 56, 1.3),
                    (460, 1253, 5, 31, 0.25, 98, 1.24),
                    (1264, 353, 5, 53, -0.52, 118, 1.14),
                    (727, 187, 7, 38, -0.28, 64, 1.0),
                    (162, 833, 5, 54, 1.35, 82, 1.13),
                    (1198, 1206, 6, 32, 0.48, 44, 0.88),
                ]
            )
            dents = smooth((self.grain(3, 1.7) - 2.3) * 2.7) * sat(
                0.055 + 0.9 * rounded + 0.31 * grip
            )
            fade = top * (rounded * (0.48 + 0.22 * cloud) + grip * 0.32)
            tint(self.rgb, fade, (0.076, 0.068, 0.049))
            tint(
                self.rgb,
                top * (dirt + 0.81 * dents + 0.46 * marks),
                (-0.136, -0.134, -0.108),
            )
            tint(self.rgb, top * cloud, (0.011, 0.013, 0.013))
            rough += top * (0.123 * dirt + 0.101 * marks + 0.16 * dents) - 0.088 * fade
            h -= top * (0.32 * marks + 0.56 * dents)
        # Top/edge boundaries already lie on separate UV islands. Break up the
        # unnaturally identical ply stripes with cross-cut end grain and variable glue.
        side = (self.u > 0.49) & (self.v > 0.68)
        layer = (0.96 - self.v) * 36
        cross = np.floor(layer).astype(int) % 2
        streak = self.grain(4, 22) * 0.5 + self.grain(11, 5) * 0.5
        fleck = self.grain(2, 9) * 0.66 + self.grain(6, 20) * 0.34
        irregular = side * (0.058 * streak + 0.038 * fleck)
        tint(self.rgb, side * cross, (0.059, 0.064, 0.052))
        tint(self.rgb, side * (1 - cross), (-0.014, -0.021, -0.012))
        tint(self.rgb, irregular, (1, 0.86, 0.72))
        h += 0.8 * irregular
        if used:
            nick = side * smooth((-fleck - 1.15) * 2.7) * smooth((streak + 0.16) * 1.34)
            tint(self.rgb, nick, (-0.121, -0.101, -0.087))
            h -= 0.22 * nick
        emboss(self.normal, h)

    def enameled_copper(self, used):
        # Follow the existing 44-turn helix, including its baked wobble and winding direction.
        u = self.u
        v = sat((0.94 - self.v) / 0.9)
        turns = (
            v * 44
            + u
            + 0.055 * np.sin(u * TAU * 2 + v * 11)
            + 0.035 * np.cos(u * TAU * 3 - v * 7)
        )
        f = turns % 1
        course = self.rng.normal(0, 1, 48).astype("f")[np.floor(turns).astype(int)]
        grain = self.grain(60, 2) * 0.4 + self.grain(42) * 0.5
        gap = gauss((np.minimum(f, 1 - f)) / 0.123)
        tint(self.rgb, 0.62 * course + grain - 0.79 * gap, (0.045, 0.029, 0.012))
        self.orm[:, :, 1] += 0.021 * course + 0.018 * grain + 0.028 * gap
        # Both windings share one texture atlas in the production GLB.
        height = -0.22 * gap + 0.023 * grain
        if used:
            rim = gauss(v / 0.086) + gauss((v - 1) / 0.079)
            dust = (
                (0.18 + 0.72 * rim)
                * (0.32 + 0.68 * gap)
                * gauss((u - 0.5) / 0.236)
                * sat(0.62 + 0.32 * self.grain(5))
            )
            rub = self.strokes(
                [(479, 733, 6, 36, 0.71, 37, 0.87), (614, 221, 4, 7, 0.35, 46, 0.93)]
            )
            tint(self.rgb, dust, (0.092, 0.085, 0.082))
            self.orm[:, :, 1] += 0.15 * dust + 0.21 * rub
            self.orm[:, :, 2] -= 0.21 * dust + 0.05 * rub
            height -= 0.13 * rub
        emboss(self.normal, height)

    def cast_iron_core(self, used):
        # UVs repeat along both arms, so use small-scale relief only.
        scale = self.grain(7) * 0.55 + self.grain(2) * 0.5
        pits = smooth((-self.grain(2.1) - 1.51) * 2.1)
        layer = 0.6 * scale - 0.82 * pits
        tint(self.rgb, layer, (0.045, 0.043, 0.041))
        self.orm[:, :, 1] += 0.054 * pits - 0.034 * scale
        if used:
            film = smooth((self.grain(17) * 0.5 + scale * 0.48 - 0.19) * 1.14)
            tint(self.rgb, film, (0.049, 0.021, 0.004))
            self.orm[:, :, 1] += 0.078 * film
            self.orm[:, :, 2] -= 0.16 * film
        emboss(self.normal, -0.29 * pits + 0.05 * scale)


def process(job, key, mode):
    maps = job["maps"]

    def load(channel):
        if channel not in maps:
            return None
        return np.array(Image.open(DIR / maps[channel]).convert("RGB"), dtype="f") / 255

    rgb, orm, normal = map(load, ("BaseColor", "MetallicRoughness", "Normal"))
    if rgb is None:
        f = np.array(job["factor"], dtype="f")
        rgb = np.empty_like(orm)
        rgb[:] = np.where(f <= 0.0031308, 12.92 * f, 1.055 * f ** (1 / 2.4) - 0.055)
    assert rgb.shape == orm.shape and (normal is None or normal.shape == rgb.shape)
    rng = np.random.default_rng(zlib.crc32(key.encode()))
    if job["hero"]:
        getattr(Surface(rgb, orm, normal, rng), job["name"])(mode == "C")
    else:
        finish(job["name"], job["part"], rgb, orm, normal, mode == "C", rng)
    if normal is not None:
        nn = normal * 2 - 1
        normal = 0.5 + 0.5 * nn / np.maximum(
            np.linalg.norm(nn, axis=2, keepdims=True), 1e-5
        )
    for label, data in zip(
        ("BaseColor", "MetallicRoughness", "Normal"), (rgb, orm, normal)
    ):
        if data is None:
            continue
        assert np.isfinite(data).all()
        raw = np.rint(sat(data) * 255).astype("uint8")
        Image.fromarray(raw).save(DIR / f"{mode}-{key}-{label}.png", compress_level=2)


if __name__ == "__main__":
    for key, job in json.loads((DIR / "jobs.json").read_text()).items():
        if len(sys.argv) == 2 or key in sys.argv[2:]:
            process(job, key, sys.argv[1])
