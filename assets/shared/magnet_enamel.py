"""Baked enamel for extruded Sculta magnet poles.

Round only the real outer edges, then generate a wear mask from their metric
distance. Surface detail lives on the mesh in GLB so it follows a reversed
horseshoe. There is no baked illumination or moving-object occlusion here.
"""

import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector

import blender_materials as bm
from instrument_materials import height_to_normal_rgba, save_and_pack_rgba


def rounded_pole(obj):
    mesh = obj.data
    if mesh.has_custom_normals:
        bm.set_active_and_select(obj)
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    geom = bmesh.new()
    geom.from_mesh(mesh)
    # glTF splits hard normals. Weld before beveling, otherwise each triangle
    # bevels separately. Dissolve only coplanar diagonals, preserving the arcs.
    bmesh.ops.remove_doubles(geom, verts=geom.verts[:], dist=0.000001)
    geom.normal_update()
    if not all(e.is_manifold for e in geom.edges):
        raise ValueError(f"Non-manifold Sculta pole {obj.name}")
    flat = [e for e in geom.edges if e.calc_face_angle() < 0.005]
    bmesh.ops.dissolve_edges(geom, edges=flat, use_verts=False)
    geom.normal_update()
    edges = [e for e in geom.edges if e.calc_face_angle_signed() > math.radians(25)]
    segments = np.array([[v.co[:] for v in e.verts] for e in edges], dtype=np.float32) * 1000
    bmesh.ops.bevel(geom, geom=edges, offset=0.00054, segments=3,
                    affect="EDGES", profile=0.50, clamp_overlap=True)
    geom.normal_update()
    if not all(e.is_manifold for e in geom.edges):
        raise ValueError(f"Bevel opened a seam on {obj.name}")
    for face in geom.faces:
        face.smooth = True
    for e in geom.edges:
        e.smooth = True
    # Preserve broad planar faces without flattening the thin highlight
    # along each rolled edge. Compute before triangulation to ignore diagonals.
    geom.verts.index_update()
    normals = []
    for v in geom.verts:
        normal = sum((f.normal * f.calc_area() for f in v.link_faces), Vector())
        normals.append(normal.normalized()[:])
    bmesh.ops.triangulate(geom, faces=[f for f in geom.faces if len(f.verts) > 4])
    geom.to_mesh(mesh)
    geom.free()
    mesh.update()
    bm.smart_unwrap_mesh(obj, angle_deg=48.0, margin=0.015)
    mesh.normals_split_custom_set_from_vertices(normals)
    return segments


def atlas_points(mesh, size):
    """Rasterize the positions for all UV islands, then extend a gutter for mipmaps."""
    uv = mesh.uv_layers.active.data
    xyz = np.zeros((size, size, 3), dtype=np.float32)
    valid = np.zeros((size, size), dtype=bool)
    for tri in mesh.loop_triangles:
        coords = np.array([uv[i].uv[:] for i in tri.loops], dtype=np.float32) * size - 0.5
        a, b, c = coords
        x0, y0 = np.maximum(0, np.ceil(coords.min(0)).astype(int))
        x1, y1 = np.minimum(size, 1 + np.floor(coords.max(0)).astype(int))
        if x1 <= x0 or y1 <= y0:
            continue
        x, y = np.arange(x0, x1, dtype=np.float32) - a[0], np.arange(y0, y1, dtype=np.float32)[:, None] - a[1]
        bx, by = b - a
        cx, cy = c - a
        area = bx * cy - by * cx
        if abs(area) < 1e-6:
            continue
        s, t = (x * cy - y * cx) / area, (y * bx - x * by) / area
        hit = (s >= 0) & (t >= 0) & (s + t <= 1)
        p, q, r = np.array([mesh.vertices[i].co[:] for i in tri.vertices], dtype=np.float32) * 1000
        xyz[y0:y1, x0:x1][hit] = p + (q - p) * s[hit, None] + (r - p) * t[hit, None]
        valid[y0:y1, x0:x1] |= hit
    if valid.mean() < 0.20:
        raise ValueError("Pole UV packing failed")
    used = valid.copy()
    for _ in range(6):
        for shift, axis in ((1, 0), (-1, 0), (1, 1), (-1, 1)):
            add = np.roll(valid, shift, axis) & ~valid
            xyz[add] = np.roll(xyz, shift, axis)[add]
            valid[add] = True
    return xyz, used


def edge_distance(xyz, lines):
    dist_sq = np.full(xyz.shape[:2], 25.0, dtype=np.float32)
    x, y, z = xyz.transpose(2, 0, 1).copy()
    for a, b in lines:
        dx, dy, dz = x - a[0], y - a[1], z - a[2]
        u, v, w = b - a
        t = np.clip((dx * u + dy * v + dz * w) / (u*u + v*v + w*w), 0, 1)
        d = (dx - t * u)**2 + (dy - t * v)**2 + (dz - t * w)**2
        np.minimum(dist_sq, d, out=dist_sq)
    return np.sqrt(dist_sq)


def mottling(xyz, spacing, rng):
    """Continuous 3D value noise, shared across UV seams and bevels."""
    grid = rng.random((64, 64, 64), dtype=np.float32)
    p = xyz.transpose(2, 0, 1) / spacing
    index = np.floor(p).astype(np.int32)
    d = p - np.floor(p)
    dx, dy, dz = d * d * (3 - 2 * d)
    x, y, z = index % 64
    out = np.zeros_like(dx)
    for i in (0, 1):
        for j in (0, 1):
            base = grid[(x + i) % 64, (y + j) % 64, z]
            top = grid[(x + i) % 64, (y + j) % 64, (z + 1) % 64]
            out += (base * (1 - dz) + top * dz) * (dx if i else 1 - dx) * (dy if j else 1 - dy)
    return out


def scuff_marks(used, rng):
    """A few short, tapered bundles where magnets rub the bench or a clamp."""
    size = len(used)
    mask = np.zeros_like(used, dtype=np.float32)
    ys, xs = np.nonzero(used)
    for index in rng.integers(len(xs), size=45):
        x, y = xs[index], ys[index]
        y0, y1 = max(0, y - 35), min(size, y + 35)
        x0, x1 = max(0, x - 35), min(size, x + 35)
        dy, dx = np.mgrid[y0:y1, x0:x1]
        theta = rng.uniform(0, np.pi)
        u = (dx - x) * math.cos(theta) + (dy - y) * math.sin(theta)
        v = (dy - y) * math.cos(theta) - (dx - x) * math.sin(theta)
        for _ in range(rng.integers(1, 4)):
            run = np.clip(1.0 - np.abs(u) / rng.uniform(6, 33), 0, 1)
            w = v + rng.normal(0, 1.5) + u * rng.uniform(-0.06, 0.06)
            scar = np.exp(-(w / rng.uniform(0.40, 0.84))**2)
            mask[y0:y1, x0:x1] += run * scar * rng.uniform(0.45, 1.0)
    return np.clip(mask, 0, 1)


def finish_pole(obj, tex_dir, key):
    if key not in ("pole_red", "pole_blue"):
        raise ValueError(f"Unexpected pole material {key}")
    size = 640
    is_red = key == "pole_red"
    seed = (301 if is_red else 890) + int(round(obj.dimensions.y * 1000))
    rng = np.random.default_rng(seed)
    edges = rounded_pole(obj)
    xyz, used = atlas_points(obj.data, size)
    d = edge_distance(xyz, edges)
    handling = mottling(xyz, 7.1, rng)
    pits = mottling(xyz, 1.35, rng)
    grit = mottling(xyz, 0.46, rng)
    scuff = scuff_marks(used, rng)
    # The continuous paint wears thin first. Only a fraction of high spots
    # expose steel, with a worn primer transition at the chip boundaries.
    wear = np.clip(1.0 - d / 1.75, 0, 1)
    rub = wear * (0.15 + 0.85 * handling)
    damage = 0.52 * wear + 0.38 * pits + 0.19 * grit + 0.21 * handling + 0.44 * scuff
    bare = np.clip((damage - 0.905) * 15.0, 0, 1)
    primer = np.clip((damage - 0.84) * 16.0, 0, 1) - bare
    chip = np.mean(bare[used])
    print(f"[Magnet] {obj.name}, exposed steel {chip:.2%}, UV coverage {used.mean():.1%}")
    paint = np.array((0.775, 0.138, 0.126) if is_red else (0.116, 0.320, 0.691), dtype=np.float32)
    film = 0.971 + 0.115 * (handling - 0.5) + 0.045 * (pits - 0.5) + 0.018 * (grit - 0.5)
    col = paint * film[..., None] + (rub * 0.067 + scuff * 0.14)[..., None]
    steel = (0.51 + 0.22 * grit)[..., None] * np.array((1.0, 0.99, 0.93), dtype=np.float32)
    col = col * (1 - primer - bare)[..., None] + primer[..., None] * (0.37, 0.32, 0.27) + bare[..., None] * steel
    orm = np.ones((size, size, 4), dtype=np.float32)
    rough = 0.38 + 0.122 * (handling - 0.5) + 0.066 * (grit - 0.5) - 0.094 * rub + 0.17 * scuff
    orm[:, :, 1] = np.clip(rough + 0.13 * primer - 0.055 * bare, 0.18, 0.65)
    orm[:, :, 2] = 0.025 + 0.885 * bare
    relief = 0.072 * pits + 0.054 * grit - 0.16 * scuff - 0.18 * primer - 0.34 * bare
    normal = height_to_normal_rgba(relief, strength=1.3)
    name = key + "_enamel"
    mat = bm.make_gltf_pbr_material(
        name,
        base_img=save_and_pack_rgba(tex_dir, name + "_col", col, "sRGB"),
        orm_img=save_and_pack_rgba(tex_dir, name + "_orm", orm, "Non-Color"),
        normal_img=save_and_pack_rgba(tex_dir, name + "_nrm", normal, "Non-Color"),
        normal_strength=0.82,
    )
    obj.data.materials.clear()
    obj.data.materials.append(mat)
