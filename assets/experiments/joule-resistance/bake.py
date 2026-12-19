"""Paired air thermoscopes. The two experiments share an identical scale."""
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "shared"))
import bpy
import blender_materials as bm
from instrument_materials import prepare_instrument
from classroom_motion import EXCLUDED


def apply_card(obj, source):
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv = mesh.uv_layers.active.data
    xs = [v.co.x for v in mesh.vertices]
    zs = [v.co.z for v in mesh.vertices]
    x0, x1, z0, z1 = min(xs), max(xs), min(zs), max(zs)
    for face in mesh.polygons:
        for index in face.loop_indices:
            co = mesh.vertices[mesh.loops[index].vertex_index].co
            uv[index].uv = ((co.x - x0) / (x1 - x0), (co.z - z0) / (z1 - z0))
    obj.data.materials.clear()
    obj.data.materials.append(bm.make_gltf_pbr_material(
        obj.name + "_ink", base_img=bm.load_packed_image(str(source), "sRGB"), roughness=0.51))


def bake(folder):
    exp = folder.name
    out = folder / "build" / "blender"
    textures = out / "textures"
    textures.mkdir(exist_ok=True, parents=True)
    prepare_instrument(str(out.parent / "sculta" / f"{exp}-sculta.glb"), str(textures), exp, EXCLUDED)
    subprocess.run(["python3", str(HERE / "cards.py"), str(textures), exp], check=True)
    for name in ("scale_card", "jar_tag_l", "jar_tag_r", "shunt_tag"):
        obj = bm.find_mesh_by_prefix(name)
        if obj:
            apply_card(obj, textures / (name + ".png"))
    for key, parts, opacity in [
        ("clear_polycarbonate_jars", ("jar_walls",), 0.065),
        ("clear_polycarbonate_tubes", ("glass_left", "glass_right", "glass_lips"), 0.11),
    ]:
        mat = bm.make_gltf_pbr_material(key, base_color=(0.35, 0.64, 0.74), roughness=0.095)
        mat.use_backface_culling = True
        mat.surface_render_method = "BLENDED"
        surface = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        surface.inputs["Alpha"].default_value = opacity
        surface.inputs["IOR"].default_value = 1.47
        for name in parts:
            obj = bm.find_mesh_by_prefix(name)
            obj.data.materials.clear()
            obj.data.materials.append(mat)
    dye = bm.make_gltf_pbr_material("blue_manometer_fluid", base_color=(0.002, 0.235, 0.55), roughness=0.19)
    for name in ("bends", "left_air", "left_open", "right_air", "right_open"):
        obj = bm.find_mesh_by_prefix("liquid_" + name)
        obj.data.materials.clear()
        obj.data.materials.append(dye)
    shots = [
        ("01-hero.png", (0.097, -0.442, 0.236), (0.0, 0.0, 0.057), 46),
        ("02-scale.png", (0, -0.186, 0.083), (0, 0.025, 0.078), 39),
        ("03-heater.png", (-0.110, -0.146, 0.080), (-0.067, 0.012, 0.057), 47),
        ("04-circuit.png", (0.109, -0.175, 0.240), (0.065, 0.005, 0.054), 44),
        ("05-power.png", (-0.130, -0.188, 0.154), (-0.088, -0.035, 0.024), 51),
    ]
    # Limit peak renderer allocation on unified-memory devices.
    bpy.context.scene.cycles.use_auto_tile = True
    bpy.context.scene.cycles.tile_size = 256
    bm.render_studio_verification_shots(shots, str(out / "renders"), hide_prefixes=("schem",))
    bm.export_baked_outputs(str(out / f"{exp}-refined.blend"), str(out / f"{exp}-baked.glb"))


if __name__ == "__main__":
    bake(HERE)
