"""Cycles light transport for the common apparatus, using the bell D rig."""
import bpy
import json
import math
import os
import subprocess
import sys
from pathlib import Path
import numpy as np
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'assets/shared'))
from instrument_materials import enable_cycles_gpu_if_available
from light_atlas import glb_meshes, merge_for_bake

exp = sys.argv[-1]
folder = ROOT / 'assets/experiments' / exp / 'build/bounce'
source = folder / 'decoded.glb'
size = int(os.environ.get('LIGHT_SIZE', 1536))
samples = int(os.environ.get('LIGHT_SAMPLES', 128))
python = os.environ.get("TERM_PYTHON", str(ROOT / 'assets/experiments/electric-bell/build/rendering-spike/venv/bin/python'))
rig = json.loads((ROOT / 'scripts/rendering-spike/term.json').read_text())
enable_cycles_gpu_if_available(samples)
scene = bpy.context.scene
scene.cycles.seed = 21
scene.cycles.use_adaptive_sampling = False
scene.cycles.use_denoising = False
scene.cycles.sample_clamp_indirect = 8
scene.cycles.max_bounces = 6
bpy.ops.import_scene.gltf(filepath=str(source), merge_vertices=False)
original = glb_meshes(source)
static, excluded, arrays = {}, [], {}
moving = ('moving_', 'switch_lever', 'reset_spring', 'lamp_green_bulb', 'lamp_red_bulb',
          'magnet_assembly', 'conductor_rod', 'rheostat_wiper', 'battery_polarity_unit', 'schem')
def moving_object(obj):
    while obj:
        if obj.name.startswith(moving):
            return True
        obj = obj.parent
    return False
for obj in list(scene.objects):
    if obj.type != 'MESH':
        continue
    name = obj.name
    assert name in original, name
    # The diffuse proxy would turn the transparent bearing ears opaque.
    if moving_object(obj) or name == 'bearing_forks':
        excluded.append(name)
        bpy.data.objects.remove(obj, do_unlink=True)
        continue
    static[name] = obj
    pos, idx = original[name]
    xyz = pos[:, [0, 2, 1]] * np.array([1, -1, 1], dtype='f')
    coords = np.empty(len(obj.data.vertices)*3, dtype='f')
    obj.data.vertices.foreach_get('co', coords)
    vertices = np.empty(len(obj.data.loops), dtype=np.int32)
    obj.data.loops.foreach_get('vertex_index', vertices)
    # No approximation or nearest vertex remapping across sharp edges.
    assert np.allclose(xyz[idx.flatten()], coords.reshape(-1,3)[vertices], atol=2e-7, rtol=0), name
    arrays[name+'-position'] = np.ascontiguousarray((xyz @ np.array(obj.matrix_world,dtype='f')[:3,:3].T)*1000)
    arrays[name+'-index'] = idx
assert set(static) | set(excluded) == set(original)
assert 'switch_blade' in excluded and 'base_board' in static
arrays['names'] = np.array(sorted(static))
np.savez(folder / 'triangles.npz', **arrays)
subprocess.run([python,str(ROOT/'scripts/rendering-spike/hybrid-atlas.py'),str(folder),str(size)],check=True)
atlas = json.loads((folder/'uv.json').read_text())
layout = json.loads((folder/'layout.json').read_text())
target = bpy.data.images.new('Indirect',width=size,height=size,float_buffer=True,alpha=False)
target.colorspace_settings.name='Non-Color'
info = merge_for_bake(static, atlas, scene, target)
proxy = bpy.context.object
scene.render.bake.margin = layout['bakeMargin']
scene.render.bake.margin_type = 'EXTEND'
scene.render.bake.use_clear = True
world = scene.world = bpy.data.worlds.new('Classroom')
world.use_nodes = True
tree = world.node_tree
hdr = tree.nodes.new('ShaderNodeTexEnvironment')
hdr.image = bpy.data.images.load(str(ROOT / rig['hdr'].lstrip('/')))
tree.links.new(hdr.outputs['Color'],tree.nodes['Background'].inputs['Color'])
tree.nodes['Background'].inputs['Strength'].default_value = rig['env']
for key in ['key','fill']:
    conf = rig[key]
    sun = bpy.data.lights.new(key, type='SUN')
    sun.energy = conf['intensity']
    sun.angle = 2 * math.atan(0.19)
    sun.color = [((v / 255 + 0.055) / 1.055) ** 2.4 for v in bytes.fromhex(conf['color'][1:])]
    obj = bpy.data.objects.new(key,sun)
    scene.collection.objects.link(obj)
    x,y,z = conf['position']
    obj.rotation_euler = (-Vector((x,-z,y))).to_track_quat('-Z','Y').to_euler()
bpy.ops.mesh.primitive_plane_add(size=1.8,location=(0,0,-0.0036))
paper = bpy.data.materials.new('Neutral paper reflector')
paper.diffuse_color=(0.49,0.51,0.53,1)
bpy.context.object.data.materials.append(paper)
bpy.ops.object.select_all(action='DESELECT')
proxy.select_set(True)
bpy.context.view_layer.objects.active=proxy
def bake(layer):
    bpy.ops.object.bake(type='DIFFUSE',pass_filter={layer},uv_layer='Indirect')
    rgba = np.empty(size*size*4, dtype='f')
    target.pixels.foreach_get(rgba)
    rgb=rgba.reshape(size,size,4)[:,:,:3]
    assert np.isfinite(rgb).all() and rgb.max()>0.001
    return rgb

indirect = bake('INDIRECT')
# Only the sky contributes to this pass. Both suns remain live in WebGL.
for lamp in scene.objects:
    if lamp.type=='LIGHT':
        lamp.data.energy=0
        lamp.hide_render=True
sky = bake('DIRECT')
np.rint(32*np.log2(1+np.clip(indirect+sky,0,3.9)*64)).astype('uint8').tofile(folder/'irradiance.rgb')
report=dict(info,size=size,samples=samples,seed=21,excluded=sorted(excluded),
            device=scene.cycles.device,env=rig['env'],indirectMax=float(indirect.max()),skyMax=float(sky.max()))
(folder/'report.json').write_text(json.dumps(report))
