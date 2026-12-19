from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "shared"))
import blender_materials as bm
from instrument_materials import prepare_instrument
from classroom_motion import EXCLUDED


def bake(folder):
    exp = folder.name
    out = folder / 'build' / 'blender'
    textures = out / 'textures'
    textures.mkdir(exist_ok=True, parents=True)
    prepare_instrument(str(out.parent / 'sculta' / (exp + '-sculta.glb')), str(textures), exp, EXCLUDED)
    pair = exp == 'engine-comparison'
    x = -0.063 if pair else 0
    for p in ('gd' if pair else 'g'):
        obj = bm.find_mesh_by_prefix(p + '_gas')
        mat = bm.make_gltf_pbr_material('charge_' + p, base_color=(0.09, 0.47, 0.93), roughness=0.5)
        mat.use_backface_culling = True
        mat.surface_render_method = 'BLENDED'
        bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        bsdf.inputs['Alpha'].default_value = 0.33
        obj.data.materials.clear()
        obj.data.materials.append(mat)
    import bpy
    bpy.context.scene.cycles.use_auto_tile = True
    bpy.context.scene.cycles.tile_size = 256
    shots = [
        ('01-overview.png', (0.105, -0.465, 0.222), (0, 0, 0.089), 43),
        ('02-head.png', (x-0.026, -0.126, 0.175), (x, 0, 0.152), 46),
        ('03-linkage.png', (x+0.028, -0.156, 0.090), (x, 0, 0.079), 45),
        ('04-rings.png', (x+0.032, -0.101, 0.126), (x, 0, 0.129), 55),
        ('05-injector.png', (0.084, -0.112, 0.182), (0.063, 0, 0.161), 47) if pair else
        ('05-flywheel.png', (0.113, 0.19, 0.122), (0, 0.01, 0.071), 55),
    ]
    bm.render_studio_verification_shots(shots, str(out / 'renders'), hide_prefixes=('schem',))
    bm.export_baked_outputs(str(out / (exp + '-refined.blend')), str(out / (exp + '-baked.glb')))


if __name__ == '__main__':
    bake(HERE)
