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
prepare_instrument(str(EXP / 'build' / 'sculta' / f'{EXP.name}-sculta.glb'), str(tex), EXP.name, EXCLUDED)
subprocess.run(['python3', str(EXP / 'legends.py'), str(tex)], check=True)
knobs = ['kilo','hundred','ten','unit']
for knob in knobs:
    card(tex, knob+'_mark')
    card(tex, knob+'_legend')
bm.render_studio_verification_shots([
    ("01-hero.png", (0.042,-0.232,0.399), (0,0,0.026), 43),
    ("02-dials.png", (-0.018,-0.042,0.216), (0,0.022,0.044), 43),
    ("03-post.png", (-0.06,-0.126,0.153), (-0.022,-0.043,0.046), 45),
], str(out / 'renders'), hide_prefixes=('schem',))
bm.render_studio_verification_shots([
    ("04-contact.png", (-0.041,-0.077,0.125), (-0.031,-0.016,0.033), 52),
    ("05-open.png", (0.029,-0.099,0.340), (0,0,0.020), 43),
], str(out / 'renders'), hide_prefixes=('schem','moving_case','moving_lid','shared_marks',*[f'moving_{z}_wheel' for z in knobs]))
bm.export_baked_outputs(str(out / f'{EXP.name}-refined.blend'), str(out / f'{EXP.name}-baked.glb'))
