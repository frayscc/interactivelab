"""Classroom electroscope with clear protective panes."""
import sys
from pathlib import Path
folder = Path(__file__).resolve().parent
sys.path.insert(0, str(folder.parents[1] / "shared"))
import blender_materials as bm
from instrument_materials import prepare_instrument
from classroom_motion import EXCLUDED


def bake(folder, shots, clear):
    exp = folder.name
    out = folder / "build" / "blender"
    textures = out / "textures"
    textures.mkdir(exist_ok=True, parents=True)
    prepare_instrument(str(out.parent / "sculta" / f"{exp}-sculta.glb"), str(textures), exp, EXCLUDED)
    for name, color, opacity in clear:
        mat = bm.make_gltf_pbr_material("clear_" + name, base_color=color, roughness=0.115)
        mat.use_backface_culling = True
        mat.surface_render_method = "BLENDED"
        surface = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        surface.inputs["Alpha"].default_value = opacity
        surface.inputs["IOR"].default_value = 1.5
        mesh = bm.find_mesh_by_prefix(name)
        mesh.data.materials.clear()
        mesh.data.materials.append(mat)
    bm.render_studio_verification_shots(shots, str(out / "renders"), hide_prefixes=("schem",))
    bm.export_baked_outputs(str(out / f"{exp}-refined.blend"), str(out / f"{exp}-baked.glb"))


if __name__ == "__main__":
    bake(folder, [
        ("01-pair.png", (0.14,-0.486,0.222), (0,0,0.079), 45),
        ("02-foils.png", (0.066,-0.128,0.060), (0.065,0.01,0.07), 42),
        ("03-probe.png", (-0.162,-0.16,0.233), (-0.063,0,0.146), 58),
        ("04-connector.png", (0.110,-0.227,0.227), (0,0.01,0.151), 48),
    ], [("windows", (0.32,0.63,0.78), 0.078)])
