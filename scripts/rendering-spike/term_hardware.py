"""Secondary finishes on the bell's existing UVs, in glTF image coordinates.

B and C use identical random streams until the handling pass. Shared and
repeating UVs get statistical finishes by part. The jacket, stamped ends and
plaque have dedicated UVs defined by the electric-bell CAD and bake scripts.
"""

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates


def _field(rng, uv, ny, nx):
    """Smooth periodic variation, approximately unit standard deviation."""
    source = rng.standard_normal((ny, nx), dtype=np.float32)
    return map_coordinates(source, (uv[1] * ny, uv[0] * nx), mode="grid-wrap") * 1.16


def _scuffs(rng, shape, count):
    """Sparse, tapered paired hairlines. Wrap strokes at texture boundaries."""
    h, w = shape
    layer = np.zeros(shape, np.float32)
    t = np.linspace(-1, 1, 100, dtype=np.float32)
    taper = 1 - t * t
    for _ in range(count):
        x, y = rng.random(2) * [w, h]
        a = rng.uniform(-np.pi, np.pi)
        travel = t * rng.uniform(7, 39)
        bow = rng.uniform(-1.7, 1.7) * taper
        for offset, weight in ((0, 1), (rng.uniform(2, 6), 0.32)):
            i = x + travel * np.cos(a) - (bow + offset) * np.sin(a)
            j = y + travel * np.sin(a) + (bow + offset) * np.cos(a)
            index = (np.rint(j).astype(int) % h, np.rint(i).astype(int) % w)
            np.maximum.at(layer, index, taper * weight * rng.uniform(0.45, 1))
    return gaussian_filter(layer, 0.8, mode="wrap") * 1.7


def finish(name, part, rgb, orm, normal, used, rng):
    """Modify float32 sRGB, linear ORM and optional encoded tangent normals in place."""
    rough = orm[..., 1]
    h, w = rough.shape
    v, u = np.indices((h, w), dtype=np.float32)
    u, v = (u + 0.5) / w, (v + 0.5) / h
    jacket = name.startswith("battery_")
    plate = name == "engraved_brass"
    cap = name == "stamped_nickel"
    brass = name.endswith("_brass")
    pvc = name.startswith("wire_insulation")
    resin = "bakelite" in name
    metal = not (jacket or pvc or resin)
    # Protect the plate's dark etched lettering and the silk-screened battery marks.
    keep = 1.0
    if plate:
        keep = np.clip((orm[..., 2] - 0.35) * 3, 0, 1)
    if jacket:
        keep = np.clip((0.77 - rgb[..., 1]) * 8, 0, 1)
        # The dark positive sign is printed on the copper band.
        sign_v = 0.87 if name == "battery_left_mat" else 0.13
        keep *= np.clip((np.hypot(u - 0.5, v - sign_v) - 0.04) * 27, 0, 1)

    # B. Rolling marks on metal, finer extrusion or mould texture on polymers.
    mottling = _field(rng, (u, v), 6, 7)
    speckle = _field(rng, (u, v), h // 4, w // 4)
    if cap:
        radius = np.hypot(u - 0.5, v - 0.5)
        grain = np.sin(407 * radius + 0.35 * mottling)
    elif metal or pvc:
        grain = _field(rng, (u, v), h // 3, 19 if metal else 35)
    else:
        grain = _field(rng, (u, v), 41, 47)
    finish_var = grain * 0.56 + speckle * 0.26 + mottling * 0.18
    if brass or name == "nickel_steel":
        finish_var *= 0.65
    rough += (0.041 if metal else 0.026) * finish_var * keep
    rgb *= 1 + ((0.032 if metal else 0.029) * finish_var * keep)[..., None]
    relief = finish_var * (0.13 if metal else 0.07) * keep
    if jacket:
        # The folded film seam in make_cell_sleeve occupies x = 22..29 at 1K.
        rough += 0.06 * np.exp(-(((u - 0.029) / 0.005) ** 2))
        rough += 0.035 * np.exp(-np.minimum(v, 1 - v) / 0.02)

    if used:
        # C. Different wear rates for moving contacts, handles and fixed fittings.
        sliding = part in ("switch_blade", "switch_contacts")
        grip = part.startswith("binding_posts") or part == "switch_handle"
        tool = part in ("base_corner_screws", "bell_cap_nut") or name == "knurled_brass"
        exposure = 1.0 if sliding or grip or tool else 0.48
        patches = _field(rng, (u, v), 14, 17)
        rubbed = np.clip(0.4 + 0.27 * mottling + 0.14 * patches, 0, 1) * exposure
        deposit = np.clip(0.18 - 0.24 * mottling + 0.13 * patches + 0.1 * speckle, 0, 1)
        if plate:
            edge = np.minimum(np.minimum(u, 1 - u) * 55, np.minimum(v, 1 - v) * 14.8)
            rivet = np.hypot(abs(u - 0.5) * 55 - 24.6, abs(v - 0.5) * 14.8 - 4.9)
            rubbed += 0.5 * np.exp(-edge / 0.32)
            deposit += 0.51 * np.exp(-((rivet - 0.86) ** 2) / 0.20)
        elif jacket:
            # Wear at the rolled shoulders. Most of the jacket stays intact.
            rubbed += 0.72 * np.exp(-np.minimum(v, 1 - v) / 0.023)
            deposit *= 0.4
        elif cap:
            rubbed += 0.62 * np.exp(-((radius - 0.45) ** 2) / 0.0009)
            deposit *= 0.62
        elif part == "battery_holder":
            deposit *= 1.28

        scratch = _scuffs(rng, rough.shape, 62 if sliding or tool else 27)
        scratch *= 0.28 + 0.85 * rubbed
        scratch *= keep
        deposit *= keep * (0.68 if metal else 0.86)
        rubbed *= keep
        if metal:
            # Clean metal glints through interrupted tarnish. Keep AO intact.
            tint = [0.108, 0.152, 0.18] if brass else [0.078, 0.084, 0.095]
            rgb *= 1 - deposit[..., None] * np.asarray(tint, np.float32)
            rgb += (0.055 * rubbed + 0.125 * scratch)[..., None]
            rough += 0.16 * deposit - 0.125 * rubbed - 0.074 * scratch
            orm[..., 2] -= 0.093 * deposit
        else:
            # Pressure-polished grip, sparse pale scuffs and traces of dry dust.
            lift = 0.018 if jacket or pvc else 0.036
            rgb += (lift * deposit + 0.087 * scratch)[..., None]
            rough += 0.099 * deposit - 0.088 * rubbed + 0.066 * scratch
        relief -= 0.34 * scratch

    if normal is not None:
        # Central differences with wrapping. The positive V axis points down.
        for axis, channel in ((1, 0), (0, 1)):
            normal[..., channel] += (0.5 if channel == 0 else -0.5) * (
                np.roll(relief, 1, axis) - np.roll(relief, -1, axis)
            )
        normal -= 0.5
        normal *= 0.5 / np.maximum(np.linalg.norm(normal, axis=2, keepdims=True), 1e-8)
        normal += 0.5
        np.clip(normal, 0, 1, out=normal)
    np.clip(rgb, 0, 1, out=rgb)
    np.clip(rough, 0.13, 0.82, out=rough)
    np.clip(orm[..., 2], 0, 1, out=orm[..., 2])
