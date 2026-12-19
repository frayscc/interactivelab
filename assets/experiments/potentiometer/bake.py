from pathlib import Path
import sys

EXP = Path(__file__).resolve().parent
sys.path.insert(0, str(EXP.parents[1] / "shared"))
import blender_materials as bm
from classroom_motion import EXCLUDED
from instrument_materials import prepare_instrument

out = EXP / 'build' / 'blender'
tex = out / 'textures'
tex.mkdir(exist_ok=True, parents=True)
prepare_instrument(str(EXP / 'build' / 'sculta' / f'{EXP.name}-sculta.glb'), str(tex), EXP.name, EXCLUDED)
bm.render_studio_verification_shots([
    ("01-hero.png", (0.062,-0.302,0.338), (0,0,0.022), 43),
    ("02-knob.png", (-0.126,-0.085,0.137), (-0.067,0.020,0.033), 53),
    ("03-player.png", (0.107,-0.091,0.175), (0.069,0.02,0.029), 49),
    ("04-joints.png", (-0.071,-0.118,0.085), (-0.067,-0.027,0.022), 56),
], str(out / "renders"), hide_prefixes=("schem",))
bm.render_studio_verification_shots([
    ("05-wiper.png", (-0.061,-0.007,0.18), (-0.067,0.020,0.022), 55),
], str(out / 'renders'), hide_prefixes=('schem','moving_knob','moving_hood'))
bm.export_baked_outputs(str(out / f'{EXP.name}-refined.blend'), str(out / f'{EXP.name}-baked.glb'))
