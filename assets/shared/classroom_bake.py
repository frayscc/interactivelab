"""Common CAD → PBR → Cycles review → glTF sequence for classroom kits."""
from pathlib import Path

import blender_materials as bm
from instrument_materials import prepare_instrument
from classroom_motion import EXCLUDED


def transparent_mounts():
    # The two paths must remain visible through the same polycarbonate mounts
    # as in the original swinging-coil experiment.
    clear = bm.make_gltf_pbr_material("clear_polycarbonate", base_color=(0.45, 0.73, 0.81), roughness=0.13)
    clear.use_backface_culling = True
    clear.surface_render_method = "BLENDED"
    surface = next(n for n in clear.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    surface.inputs["Alpha"].default_value = 0.135
    surface.inputs["IOR"].default_value = 1.5
    for part in ("coil_insulators", "bearing_forks"):
        obj = bm.find_mesh_by_prefix(part)
        obj.data.materials.clear()
        obj.data.materials.append(clear)


def bake(folder, shots, *, rotary=False):
    exp = folder.name
    build = folder / "build"
    out = build / "blender"
    textures = out / "textures"
    textures.mkdir(exist_ok=True, parents=True)
    prepare_instrument(str(build / "sculta" / f"{exp}-sculta.glb"), str(textures), exp, EXCLUDED)
    if rotary:
        transparent_mounts()
    bulb = bm.find_mesh_by_prefix("lamp_green_bulb")
    if bulb:
        bulb.data.materials.clear()
        bulb.data.materials.append(bm.make_gltf_pbr_material(
            "glass_green_lamp", base_color=(0.06, 0.44, 0.16), roughness=0.14))
    bm.render_studio_verification_shots(shots, str(out / "renders"), hide_prefixes=("schem",))
    bm.export_baked_outputs(str(out / f"{exp}-refined.blend"), str(out / f"{exp}-baked.glb"))
