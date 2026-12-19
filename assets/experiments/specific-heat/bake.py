from pathlib import Path
import runpy
import subprocess
import sys

folder = Path(__file__).resolve().parent
sys.path.insert(0, str(folder.parents[1] / 'shared'))
import blender_materials as bm
from instrument_materials import prepare_instrument
from classroom_motion import EXCLUDED

apply_card = runpy.run_path(str(folder.parent / 'joule-resistance' / 'bake.py'))['apply_card']
out = folder / 'build' / 'blender'
textures = out / 'textures'
textures.mkdir(exist_ok=True, parents=True)
prepare_instrument(str(out.parent / 'sculta' / 'specific-heat-sculta.glb'), str(textures), folder.name, EXCLUDED)
subprocess.run(['python3', str(folder / 'cards.py'), str(textures)], check=True)
for name in ('water_scale','oil_scale','power_fascia','water_tag','oil_tag'):
    apply_card(bm.find_mesh_by_prefix(name), textures / ('therm.png' if name.endswith('_scale') else name+'.png'))
for prefix, rgb, alpha in [
    ('glass',(0.48,0.74,0.86),0.105), ('stem',(0.51,0.78,0.86),0.095),
    ('oil_liquid',(0.98,0.47,0.024),0.40), ('water_liquid',(0.11,0.52,0.77),0.25),
]:
    mat = bm.make_gltf_pbr_material('clear_'+prefix, base_color=rgb, roughness=0.09)
    mat.use_backface_culling = True
    mat.surface_render_method = 'BLENDED'
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Alpha'].default_value = alpha
    for name in ([prefix] if '_' in prefix else ['water_'+prefix,'oil_'+prefix]):
        obj = bm.find_mesh_by_prefix(name)
        obj.data.materials.clear()
        obj.data.materials.append(mat)
shots = [
    ('01-trial.png',(0.056,-0.445,0.203),(0,0,0.064),45),
    ('02-oil.png',(0.105,-0.166,0.103),(0.076,0,0.058),46),
    ('03-heater.png',(-0.145,-0.111,0.071),(-0.076,0,0.042),48),
    ('04-thermometer.png',(-0.076,-0.112,0.081),(-0.076,-0.01,0.081),49),
    ('05-terminals.png',(0,-0.095,0.14),(0,0,0.032),49),
]
bm.render_studio_verification_shots(shots, str(out / 'renders'), hide_prefixes=('schem',))
bm.export_baked_outputs(str(out / 'specific-heat-refined.blend'), str(out / 'specific-heat-baked.glb'))
