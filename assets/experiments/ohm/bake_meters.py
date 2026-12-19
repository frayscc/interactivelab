"""Shared bench recipe. The upright card UVs are orthographic on the tilted face."""
import math
import subprocess
from mathutils import Vector
import blender_materials as bm
from instrument_materials import prepare_instrument
from classroom_motion import EXCLUDED


def card(tex, name, angle=0, row=None):
    part = bm.find_mesh_by_prefix(name)
    if part.data.users > 1:
        part.data = part.data.copy()
    mesh = part.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name='UVMap')
    uv = mesh.uv_layers.active.data
    up = Vector((0, math.cos(math.radians(angle)), math.sin(math.radians(angle))))
    vertices = [part.matrix_world @ v.co for v in mesh.vertices]
    xs = [v.x for v in vertices]
    ys = [v.dot(up) for v in vertices]
    for loop in mesh.loops:
        i = loop.vertex_index
        u = (xs[i]-min(xs))/(max(xs)-min(xs))
        v = (ys[i]-min(ys))/(max(ys)-min(ys))
        uv[loop.index].uv = (u, (4-row+v)/5 if row is not None else v)
    art = bm.load_packed_image(str(tex / (name+'.png')), 'sRGB')
    mesh.materials.clear()
    mesh.materials.append(bm.make_gltf_pbr_material(name, base_img=art, roughness=0.67))


def bake(folder):
    exp = folder.name
    build = folder / 'build'
    out = build / 'blender'
    tex = out / 'textures'
    tex.mkdir(exist_ok=True, parents=True)
    prepare_instrument(str(build/'sculta'/f'{exp}-sculta.glb'), str(tex), exp,
                       (*EXCLUDED, 'voltage_pane', 'current_pane'))
    subprocess.run(['python3', str(folder.parent / 'ohm' / 'cards.py'), str(tex)], check=True)
    glass = bm.make_gltf_pbr_material('meter_acrylic', base_color=(0.39, 0.55, 0.71), roughness=0.12)
    glass.use_backface_culling = True
    glass.surface_render_method = 'BLENDED'
    bsdf = next(n for n in glass.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Alpha'].default_value = 0.07
    bsdf.inputs['IOR'].default_value = 1.49
    for meter in ('voltage', 'current'):
        card(tex, meter+'_card', 27)
        card(tex, meter+'_strip')
        pane = bm.find_mesh_by_prefix(meter+'_pane')
        pane.data.materials.clear()
        pane.data.materials.append(glass)
    card(tex, 'load_value', row=1 if exp == 'current-voltage' else 0)
    bm.render_studio_verification_shots([
        ('01-hero.png', (0.048,-0.295,0.337), (0,0,0.026), 43),
        ('02-ammeter.png', (-0.006,-0.037,0.178), (-0.006,0.034,0.041), 49),
        ('03-voltmeter.png', (-0.090,-0.037,0.178), (-0.090,0.034,0.041), 49),
        ('04-resistor.png', (-0.124,-0.142,0.118), (-0.083,-0.046,0.024), 50),
        ('05-slide.png', (0.066,-0.154,0.094), (0.018,-0.048,0.030), 51),
        ('06-switch.png', (0.137,-0.124,0.151), (0.078,0.008,0.021), 40)
    ], str(out / 'renders'), hide_prefixes=('schem',))
    bm.export_baked_outputs(str(out / f'{exp}-refined.blend'), str(out / f'{exp}-baked.glb'))
