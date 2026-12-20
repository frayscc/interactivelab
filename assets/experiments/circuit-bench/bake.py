"""Build a single mesh library. Linked copies keep reused appliances byte-identical."""
from pathlib import Path
import subprocess
import sys
import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parents[1] / 'shared'), str(HERE.parent / 'ohm')]
import blender_materials as bm
from bake_meters import card
from instrument_materials import (
    enable_cycles_gpu_if_available, hidden_for_bake,
    assign_benchmark_material_library, apply_upright_battery_sleeves,
    apply_etched_nameplate, bake_benchmark_plywood_baseboard,
)

build = HERE / 'build'
out = build / 'blender'
tex = out / 'textures'
tex.mkdir(parents=True, exist_ok=True)


def group(name):
    node = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(node)
    return node


def instance(source, dest, dx, dy):
    original = bpy.data.objects[source]
    target = group(dest)
    target.parent = kit
    target.location = original.location + Vector((dx / 1000, dy / 1000, 0))
    for part in original.children:
        clone = part.copy()
        clone.parent = target
        bpy.context.scene.collection.objects.link(clone)


def glass(name, parts, opacity, roughness):
    mat = bm.make_gltf_pbr_material(name, base_color=(0.43, 0.6, 0.72), roughness=roughness)
    mat.use_backface_culling = True
    mat.surface_render_method = "BLENDED"
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Alpha'].default_value = opacity
    bsdf.inputs['IOR'].default_value = 1.49
    for key in parts:
        obj = bpy.data.objects[key]
        obj.data.materials.clear()
        obj.data.materials.append(mat)


enable_cycles_gpu_if_available(samples=48)
bm.import_sculta_glb(str(build / 'sculta' / 'circuit-bench-sculta.glb'))
subprocess.run(['python3', str(HERE / 'labels.py'), str(tex)], check=True)
# Reference circuits use drawn terminals driven from the same wiring state.
# The shared switch and rheostat include symbols for a static diagram only.
for obj in list(bpy.context.scene.objects):
    if obj.name.startswith('schem'):
        bpy.data.objects.remove(obj, do_unlink=True)
# Reversible lead on the left-hand post of the two-cell pack.
bpy.data.objects['battery_pigtail_black'].parent = group('realistic_two_cell_link')
# Exclude every interchangeable appliance and cable from both board AO
# and the common Cycles indirect-light atlas. Only the board assembly stays.
carrier = group('realistic_load_shoe')
for key in ('load_base', 'load_seats', 'load_red', 'load_black', 'load_fasteners'):
    bpy.data.objects[key].parent = carrier
kit = group('moving_kit')
for obj in list(bpy.context.scene.objects):
    if not obj.parent and obj != kit and obj.name != 'realistic_baseboard':
        obj.parent = kit
bpy.context.view_layer.update()
assign_benchmark_material_library(str(tex))
bake_benchmark_plywood_baseboard(bpy.data.objects['base_board'], list(kit.children_recursive), str(tex))
apply_etched_nameplate(bpy.data.objects['nameplate'], str(tex))
cells = bpy.data.objects
apply_upright_battery_sleeves(cells['battery_cell_right_body'], cells['battery_cell_left_body'], str(tex))
# Both forward-facing cells are identical. Keep the meter cards orthographic.
cells['third_body'].data = cells['battery_cell_right_body'].data
cells['third_body'].location = Vector((-0.0308, 0, 0))
for meter in ('voltage', 'current'):
    card(tex, meter + '_card', 27)
    card(tex, meter + '_strip')
card(tex, 'load_value')
card(tex, 'sample_ruler')
glass('meter_acrylic', ['voltage_pane', 'current_pane'], 0.07, 0.12)
glass('thin_borosilicate', ['lamp_envelope'], 0.115, 0.09)
glass('pressed_glass', ['lamp_stem'], 0.42, 0.19)

bpy.context.view_layer.update()
bm.export_baked_outputs(str(out / 'circuit-bench-refined.blend'), str(out / 'circuit-bench-baked.glb'))

# Duplicate only for the two-branch preview. Each lesson instances its own
# appliances at the same offsets, sharing materials, geometry and pivots.
for source in ('realistic_lamp1', 'lamp1_glass', 'lamp1_filament'):
    instance(source, source.replace('1', '2'), 101, 0)
for i, dx in ((1, -165), (2, -64)):
    for base in ('realistic_switch', 'switch_lever'):
        instance(base, base + str(i), dx, 51)

bpy.context.view_layer.update()
bpy.context.scene.cycles.use_auto_tile = True
bpy.context.scene.cycles.tile_size = 256
bpy.context.scene.view_settings.exposure = -0.85


def preview(groups, shots):
    visible = {'realistic_battery', 'realistic_cells', 'realistic_switch', 'switch_lever', *groups}
    hidden = [obj for root in kit.children if root.name not in visible
              for obj in (root, *root.children_recursive)]
    with hidden_for_bake(hidden):
        bm.render_studio_verification_shots(shots, str(out / 'renders'), hide_prefixes=())


lamps = ['realistic_lamp1', 'lamp1_glass', 'lamp1_filament']
meters = ['realistic_current', 'moving_current', 'realistic_voltage', 'moving_voltage']
preview(['realistic_third_cell', 'realistic_rheostat', 'rheostat_wiper', *meters, *lamps], [
    ('01-measurement.png', (0.032,-0.291,0.352), (0,0,0.025), 43),
    ('02-lamp.png', (-0.040,-0.132,0.079), (-0.083,-0.043,0.032), 49),
    ('03-series.png', (0.124,-0.065,0.142), (0.070,0.033,0.023), 54),
])
preview(['realistic_two_cell_link', 'realistic_lamp2', 'lamp2_glass', 'lamp2_filament',
         'realistic_switch1', 'realistic_switch2', 'switch_lever1', 'switch_lever2', *lamps], [
    ('04-branches.png', (-0.048,-0.285,0.309), (0,0,0.025), 44),
])
preview(['realistic_two_cell_link', 'realistic_load_shoe', 'realistic_sample', 'moving_sample', 'sample_wire'], [
    ('05-sample.png', (-0.120,-0.134,0.111), (-0.083,-0.043,0.022), 50),
])
preview(['realistic_two_cell_link', 'realistic_device_shoe', 'realistic_motor', 'moving_motor'], [
    ('06-motor.png', (-0.137,-0.140,0.113), (-0.083,-0.043,0.029), 54),
])
