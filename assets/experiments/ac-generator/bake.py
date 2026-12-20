"""Cycles review of the same generator with three interchangeable loads."""
from pathlib import Path
import sys

EXP = Path(__file__).resolve().parent
sys.path.insert(0, str(EXP.parents[1] / "shared"))
import blender_materials as bm
from instrument_materials import prepare_instrument
from classroom_motion import EXCLUDED
from classroom_bake import transparent_mounts

out = EXP / 'build' / 'blender'
tex = out / 'textures'
tex.mkdir(exist_ok=True, parents=True)
prepare_instrument(str(out.parent / 'sculta' / 'ac-generator-sculta.glb'), str(tex), EXP.name, EXCLUDED)
transparent_mounts()
for prefix, rgb, alpha in [('lamp_green_bulb', (0.06,0.44,0.16), 1),
                            ('r_lens',(0.86,0.016,0.034),0.53), ('g_lens',(0.02,0.56,0.18),0.53),
                            ('g_die',(0.03,0.32,0.09),1)]:
    mat = bm.make_gltf_pbr_material('glass_green_lamp' if prefix == 'lamp_green_bulb' else prefix + '_resin',
                                    base_color=rgb, roughness=0.14)
    if alpha < 1:
        mat.use_backface_culling = True
        mat.surface_render_method = 'BLENDED'
        next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Alpha'].default_value = alpha
    mesh = bm.find_mesh_by_prefix(prefix)
    # Sculta instances both diodes. Unlink the tinted lens and chip only.
    if mesh.data.users > 1:
        mesh.data = mesh.data.copy()
    mesh.data.materials.clear()
    mesh.data.materials.append(mat)
lamp = ('moving_lamp','lamp_green_bulb')
meter = ('moving_galvanometer','moving_pointer')
led = ('moving_diodes','moving_red','moving_green')
bm.render_studio_verification_shots([
    ("01-hero.png", (0.042, -0.344, 0.290), (-0.002, 0.002, 0.034), 45),
    ("02-collector.png", (-0.022, -0.111, 0.085), (-0.042, -0.0365, 0.054), 52),
    ("03-rotor.png", (-0.023, -0.087, 0.181), (-0.042, 0.010, 0.054), 50),
    ("04-lamp.png", (0.117, -0.050, 0.094), (0.076, 0.036, 0.036), 56),
],str(out/'renders'),hide_prefixes=('schem',)+meter+led)
bm.render_studio_verification_shots([
    ("05-meter.png", (0.088, -0.050, 0.138), (0.076, 0.036, 0.036), 51),
],str(out/'renders'),hide_prefixes=('schem',)+lamp+led)
bm.render_studio_verification_shots([
    ("06-led.png", (0.093, -0.065, 0.101), (0.076, 0.036, 0.031), 55),
],str(out/'renders'),hide_prefixes=('schem',)+lamp+meter)
bm.export_baked_outputs(str(out/'ac-generator-refined.blend'), str(out/'ac-generator-baked.glb'))
