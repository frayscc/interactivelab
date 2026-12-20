"""Shared physical materials, printed instrument faces and Cycles checks."""
from pathlib import Path
import runpy
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / 'shared'))
import bpy
import blender_materials as bm
from instrument_materials import prepare_instrument
from classroom_motion import EXCLUDED

apply_card = runpy.run_path(str(HERE.parent / "joule-resistance" / "bake.py"))["apply_card"]


def clear(name, parts, rgb, alpha, roughness=0.11):
    mat = bm.make_gltf_pbr_material(name, base_color=rgb, roughness=roughness)
    mat.use_backface_culling = True
    mat.surface_render_method = "BLENDED"
    surface = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    surface.inputs["Alpha"].default_value = alpha
    surface.inputs["IOR"].default_value = 1.47
    for name in parts:
        obj = bm.find_mesh_by_prefix(name)
        obj.data.materials.clear()
        obj.data.materials.append(mat)


def bake(folder):
    exp = folder.name
    out = folder / 'build' / 'blender'
    tex = out / 'textures'
    tex.mkdir(exist_ok=True, parents=True)
    prepare_instrument(str(out.parent / "sculta" / f"{exp}-sculta.glb"), str(tex), exp, EXCLUDED)
    subprocess.run(["python3", str(HERE / 'labels.py'), str(tex), exp], check=True)

    def print_face(name):
        apply_card(bm.find_mesh_by_prefix(name), tex / f"{name}.png")

    if exp == 'diffusion':
        for name in ('solid_plate', 'liquid_plate', 'gas_plate', 'cold_plate', 'hot_plate'):
            print_face(name)
        clear('beaker_glass', ['cold_glass','hot_glass','ink_tubes'], (0.48,0.74,0.86),0.105)
        clear('clean_water', ['cold_liquid','hot_liquid'], (0.11,0.52,0.77),0.25)
        clear('blue_ink', ['ink_column','ink_drops'], (0.012,0.054,0.33),0.94)
        clear('clear_vessel', ['lower_jar', 'upper_jar', 'column_body'], (0.43, 0.65, 0.73), 0.105)
        clear('dye', ['column_blue'], (0.005, 0.16, 0.76), 0.83)
        clear('pure_water', ['column_clear'], (0.49, 0.76, 0.89), 0.23)
        clear('red_gas_mix', ['red_gas'], (0.44, 0.08, 0.013), 0.75, 0.98)
        clear('clear_air', ['air_gas'], (0.71, 0.74, 0.8), 0.01, 0.98)
        shots = [
            ('01-hero.png', (0.092, -0.44, 0.208), (0, 0, 0.058), 47),
            ('02-press.png', (-0.132, -0.196, 0.128), (-0.087, 0, 0.068), 51),
            ('03-liquid.png', (0.055, -0.18, 0.125), (0, 0, 0.068), 49),
            ('04-gas.png', (0.142, -0.203, 0.103), (0.087, 0, 0.069), 48),
        ]
    if exp == 'lead-cohesion':
        print_face('mass_plate')
        shots = [
            ('01-hero.png', (0.112, -0.49, 0.226), (0, 0, 0.084), 46),
            ('02-lap.png', (-0.100, -0.176, 0.150), (-0.034, 0, 0.120), 52),
            ('03-slugs.png', (0.068, -0.146, 0.120), (0, 0, 0.124), 58),
            ('04-hook.png', (0.136, -0.193, 0.082), (0.039, 0, 0.052), 55),
        ]
    if exp == 'water-adhesion':
        print_face('dial_card')
        clear('liquid', ['liquid_pool'], (0.023, 0.36, 0.61), 0.61)
        clear('wet_glass', ['plate'], (0.21, 0.55, 0.62), 0.36)
        clear('lens', ['dial_lens'], (0.56, 0.71, 0.78), 0.068)
        clear('raised_water', ['meniscus'], (0.018, 0.31, 0.55), 0.75)
        shots = [
            ('01-hero.png', (0.121, -0.55, 0.23), (0, 0, 0.102), 45),
            ('02-dial.png', (-0.021, -0.163, 0.138), (-0.021, 0, 0.138), 55),
            ('03-plate.png', (-0.134, -0.215, 0.090), (-0.021, 0, 0.056), 49),
            ('04-spring.png', (0.006, -0.085, 0.160), (-0.014, 0, 0.153), 58),
        ]
    bpy.context.scene.cycles.use_auto_tile = True
    bpy.context.scene.cycles.tile_size = 256
    if exp == 'diffusion':
        # Two mutually exclusive trays occupy the same bench.
        bm.render_studio_verification_shots(shots, str(out / 'renders'), hide_prefixes=('moving_ink_',))
        other = tuple(o.name for o in bpy.context.scene.objects if not o.parent
                      and not o.name.startswith(('moving_ink_', 'realistic_baseboard')))
        bm.render_studio_verification_shots([
            ('05-ink.png',(0.053,-0.405,0.195),(0,0,0.069),44),
            ('06-pipette.png',(0.094,-0.121,0.115),(0.058,0,0.100),47)
        ],str(out / 'renders'),hide_prefixes=other)
    else:
        bm.render_studio_verification_shots(shots, str(out / 'renders'), hide_prefixes=("schem", "moving_film"))
    bm.export_baked_outputs(str(out / f"{exp}-refined.blend"), str(out / f"{exp}-baked.glb"))
