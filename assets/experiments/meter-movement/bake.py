"""Studio recipe for the enlarged DC meter movement."""
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parents[1] / 'shared')]
import bpy
import blender_materials as bm
from classroom_motion import EXCLUDED
from instrument_materials import (enable_cycles_gpu_if_available, assign_benchmark_material_library,
                                  bake_benchmark_plywood_baseboard, apply_etched_nameplate)

out = HERE / 'build' / 'blender'
textures = out / 'textures'
textures.mkdir(parents=True, exist_ok=True)
enable_cycles_gpu_if_available(samples=48)
bm.import_sculta_glb(str(HERE / 'build' / 'sculta' / 'meter-movement-sculta.glb'))
subprocess.run(['python3', str(HERE / 'cards.py'), str(textures)], check=True)
hidden = [o for root in (*EXCLUDED, 'schem') for o in bm.get_objects_under_ancestor(root)]
assign_benchmark_material_library(str(textures))
bake_benchmark_plywood_baseboard(bm.find_mesh_by_prefix('base_board'), hidden, str(textures))
apply_etched_nameplate(bm.find_mesh_by_prefix('nameplate'), str(textures))

for name in ('dial', 'terminal_card'):
    part = bpy.data.objects[name]
    mesh = part.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name='UVMap')
    uv = mesh.uv_layers.active.data
    coords = [part.matrix_world @ v.co for v in mesh.vertices]
    xmin, xmax = min(v.x for v in coords), max(v.x for v in coords)
    ymin, ymax = min(v.y for v in coords), max(v.y for v in coords)
    for loop in mesh.loops:
        point = coords[loop.vertex_index]
        uv[loop.index].uv = ((point.x-xmin)/(xmax-xmin), 0.5+0.5*(point.y-ymin)/(ymax-ymin))
    mesh.materials.clear()
    image = bm.load_packed_image(str(textures / (name + '.png')), 'sRGB')
    mesh.materials.append(bm.make_gltf_pbr_material(name+'_art', base_img=image, roughness=0.70))

bm.render_studio_verification_shots([
    ('01-dial.png', (0.010,-0.170,0.435), (0,0,0.039), 43),
    ('02-hairspring.png', (-0.025,-0.090,0.165), (0,-0.032,0.057), 54),
    ('03-airgap.png', (0.045,-0.059,0.142), (0.016,-0.032,0.044), 49),
    ('04-bridge.png', (-0.084,-0.158,0.138), (0,-0.034,0.045), 46),
    ('05-contacts.png', (0.117,-0.124,0.128), (0.096,-0.046,0.023), 47)
], str(out / 'renders'), hide_prefixes=('moving_multiplier',))
bm.export_baked_outputs(str(out / 'meter-movement-refined.blend'), str(out / 'meter-movement-baked.glb'))
