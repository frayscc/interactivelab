from pathlib import Path
import sys
import subprocess

EXP = Path(__file__).resolve().parent
sys.path[:0] = [str(EXP.parents[1] / "shared"), str(EXP.parent / "ohm")]
import blender_materials as bm
from bake_meters import card
from classroom_motion import EXCLUDED
from instrument_materials import prepare_instrument

out = EXP / 'build' / 'blender'
tex = out / 'textures'
tex.mkdir(exist_ok=True, parents=True)
prepare_instrument(str(EXP / 'build' / 'sculta' / f'{EXP.name}-sculta.glb'), str(tex), EXP.name, (*EXCLUDED, 'current_pane'))
subprocess.run(['python3', str(EXP.parent / 'ohm' / 'cards.py'), str(tex)], check=True)
card(tex, 'current_card', 27)
card(tex, 'current_strip')
card(tex, 'load_value', row=0)
for part, color, alpha in [
    ('current_pane',(0.39,0.55,0.71),0.07),
    ('tank_glass',(0.32,0.62,0.76),0.21),
    ('tank_fluid',(0.85,0.42,0.035),0.55),
]:
    material = bm.make_gltf_pbr_material(part+'_finish', base_color=color, roughness=0.14)
    material.use_backface_culling = True
    material.surface_render_method = 'BLENDED'
    bsdf = next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Alpha'].default_value = alpha
    mesh = bm.find_mesh_by_prefix(part)
    mesh.data.materials.clear()
    mesh.data.materials.append(material)
bm.render_studio_verification_shots([
    ("01-hero.png", (0.206,-0.405,0.291), (0,0,0.050), 42),
    ("02-sender.png", (-0.014,-0.184,0.139), (-0.023,-0.03,0.111), 53),
    ("03-float.png", (-0.149,-0.174,0.13), (-0.096,-0.03,0.059), 43),
    ("04-meter.png", (-0.006,-0.037,0.178), (-0.006,0.034,0.041), 49),
    ("05-protection.png", (0.044,-0.187,0.123), (0.016,-0.053,0.029), 55),
], str(out / 'renders'), hide_prefixes=('schem',))
bm.export_baked_outputs(str(out / f'{EXP.name}-refined.blend'), str(out / f'{EXP.name}-baked.glb'))
