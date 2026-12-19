"""Deterministic sound transducer finishes. No camera-space or lighting data."""
import math

import numpy as np

import blender_materials as bm
from instrument_materials import height_to_normal_rgba, save_and_pack_rgba


def paper(folder):
    # Blend short fibres in four directions, plus slightly longer pulping traces.
    rng = np.random.default_rng(20610)
    size = 384
    texture = np.zeros((size, size), np.float32)
    for a, b, length in ((1, 0, 6), (0, 1, 6), (1, 1, 4), (-1, 1, 4), (0, 1, 13)):
        fibres = rng.standard_normal(texture.shape, dtype=np.float32)
        for i in range(length):
            texture += np.roll(fibres, (i*a, i*b), (0, 1)) / math.sqrt(length)
    texture = np.clip(texture / texture.std(), -2.6, 2.6)
    base = (1 + 0.078 * texture[:, :, None]) * np.array([0.29, 0.27, 0.26])
    orm = np.stack((np.ones_like(texture), 0.82 - 0.038 * texture, np.zeros_like(texture)), axis=2)
    return bm.make_gltf_pbr_material(
        "paper_cone", base_img=save_and_pack_rgba(folder, "fibre_color", base, "sRGB"),
        orm_img=save_and_pack_rgba(folder, "fibre_orm", orm, "Non-Color"),
        normal_img=save_and_pack_rgba(folder, "fibre_normal", height_to_normal_rgba(texture, 0.38), "Non-Color"),
        normal_strength=0.54)


def grille(folder):
    # Alternating over/under round warp and weft with dark foam below.
    y, x = np.mgrid[0:256, 0:256].astype(np.float32) / 16
    def wire(u, v, sign):
        distance = (u - np.rint(u)) / 0.195
        crown = np.sqrt(np.maximum(0, 1 - distance ** 2))
        weave = 0.5 + sign * 0.5 * np.cos(np.pi * v) * np.cos(np.pi * np.rint(u))
        return crown * (0.58 + 0.42 * weave)
    ridge = np.maximum(wire(x, y, 1), wire(y, x, -1))
    mask = np.minimum(1, ridge * 2)
    col = (0.053 + 0.20 * mask + 0.42 * ridge)[:, :, None] * np.array([0.96, 0.99, 1.0])
    orm = np.stack((0.48 + mask * 0.52, 0.91 - mask * 0.54, mask * 0.83), axis=2)
    return bm.make_gltf_pbr_material(
        "woven_grille", base_img=save_and_pack_rgba(folder, "grille_color", col, "sRGB"),
        orm_img=save_and_pack_rgba(folder, "grille_orm", orm, "Non-Color"),
        normal_img=save_and_pack_rgba(folder, "grille_normal", height_to_normal_rgba(ridge, 3.0), "Non-Color"),
        normal_strength=0.90)


def finish(obj, key, folder, materials):
    if key not in materials:
        materials[key] = (paper if key == "paper_cone" else grille)(folder)
    mesh = obj.data
    uv = (mesh.uv_layers.active or mesh.uv_layers.new(name="UVMap")).data
    # Project each half of the spherical screen from its own pole. Splitting
    # at the metal band avoids both longitude seams and pinched wires.
    for li, loop in enumerate(mesh.loops):
        point = obj.matrix_world @ mesh.vertices[loop.vertex_index].co
        y, z = point.y - 0.013, point.z - 0.078
        if key == "woven_grille":
            r = math.hypot(y, z)
            scale = 0.026 * math.atan2(r, abs(point.x + 0.012)) / (max(r, 1e-9) * 0.0208)
        else:
            scale = 1.0 / 0.032
        uv[li].uv = ((y-z) * scale * 0.7071 + 2, (y+z) * scale * 0.7071 + 2)
    mesh.materials.clear()
    mesh.materials.append(materials[key])


def cabinet(obj, folder):
    """A separate quarter-cut of the bench's walnut, without the bench AO."""
    import os
    import bpy
    image = bpy.data.images.load(os.path.join(bm.SHARED_PBR_DIR, "walnut", "Diffuse.png"), check_existing=True)
    image = image.copy()
    image.scale(512, 512)
    luminance = np.array(image.pixels[:], dtype=np.float32).reshape(512, 512, 4)[:, :, 1]
    bpy.data.images.remove(image)
    grain = np.clip((luminance - luminance.mean()) / max(luminance.std(), 1e-4), -2.4, 2.4)
    colour = np.array([0.53, 0.315, 0.185]) + np.array([0.054, 0.048, 0.031]) * grain[:, :, None]
    orm = np.stack((np.ones_like(grain), 0.42 - grain * 0.033, np.zeros_like(grain)), axis=2)
    mesh = obj.data
    uv = (mesh.uv_layers.active or mesh.uv_layers.new(name="UVMap")).data
    for poly in mesh.polygons:
        normal = obj.matrix_world.to_3x3() @ poly.normal
        side = max(range(3), key=lambda i: abs(normal[i]))
        for li in poly.loop_indices:
            point = obj.matrix_world @ mesh.vertices[mesh.loops[li].vertex_index].co
            a, b = [(point.z, point.y), (point.z, point.x), (point.y, point.x)][side]
            uv[li].uv = (a * 5.7 + .24, b * 5.7 + .22)
    mesh.materials.clear()
    mesh.materials.append(bm.make_gltf_pbr_material(
        "source_wood", base_img=save_and_pack_rgba(folder, "speaker_walnut", colour, "sRGB"),
        orm_img=save_and_pack_rgba(folder, "speaker_orm", orm, "Non-Color"),
        normal_img=save_and_pack_rgba(folder, "speaker_normal", height_to_normal_rgba(grain, 0.24), "Non-Color"),
        normal_strength=0.45))


def glazing(obj):
    mat = bm.make_gltf_pbr_material("cassette_glass", base_color=(0.28, 0.52, 0.67), roughness=0.12)
    mat.use_backface_culling = True
    mat.surface_render_method = "BLENDED"
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Alpha"].default_value = 0.14
    bsdf.inputs["IOR"].default_value = 1.49
    obj.data.materials.clear()
    obj.data.materials.append(mat)
