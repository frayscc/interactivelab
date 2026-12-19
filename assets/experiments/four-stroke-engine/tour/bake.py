"""PBR finishes and scaled studio proofs for the full-size four-cylinder scene."""
from pathlib import Path
import sys

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / 'shared'))
import blender_materials as bm
import instrument_materials as im


def make_finishes(out):
    # All material colours arrive in linear space from the Sculta export.
    # Reuse seamless fields across PBR channels to keep the entry asset small.
    textures = out / 'textures'
    textures.mkdir(exist_ok=True)
    n = 128
    casting = bm.make_seamless_noise(n, 228, exponent=.56)
    machining = bm.make_seamless_noise(n, 682, aniso_x=18, exponent=1.15)
    haze = bm.make_seamless_noise(n, 903, exponent=1.34)
    maps = {}
    for name, field in (('casting', casting), ('satin', machining)):
        maps[name] = im.save_and_pack_rgba(
            str(textures), name + '_normal',
            im.height_to_normal_rgba(field), 'Non-Color')
    finishes = {}
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        original = obj.active_material
        name = original.name.removeprefix('cad_').split('.')[0]
        if name not in finishes:
            old = next(node for node in original.node_tree.nodes if node.type == 'BSDF_PRINCIPLED')
            colour = tuple(old.inputs['Base Color'].default_value)[:3]
            rough = old.inputs['Roughness'].default_value
            metal = old.inputs['Metallic'].default_value
            original.name = 'cad_' + name
            enamel = name in ('car_paint', 'engine_red')
            gloss = name in ('car_glass', 'car_lamp', 'car_red')
            forged = metal > .55 and name != 'engine_cast'
            orm = normal = None
            if not gloss:
                field = machining if forged else casting
                variation = (.085 if enamel else .16) * (.72 * field + .28 * haze - .5)
                orm = np.ones((n, n, 3), dtype=np.float32)
                orm[:, :, 1] = np.clip(rough + variation, .07, .94)
                orm[:, :, 2] = metal
                orm = im.save_and_pack_rgba(str(textures), name + '_orm', orm, 'Non-Color')
                normal = maps['satin' if forged else 'casting']
            mat = bm.make_gltf_pbr_material(name, base_color=colour, roughness=rough, metallic=metal,
                                            orm_img=orm, normal_img=normal,
                                            normal_strength=.035 if enamel else .18 if forged else .26)
            mat.use_backface_culling = True
            bsdf = next(node for node in mat.node_tree.nodes if node.type == 'BSDF_PRINCIPLED')
            if enamel:
                bsdf.inputs['Coat Weight'].default_value = .66
                bsdf.inputs['Coat Roughness'].default_value = .16
            if name == 'car_glass':
                # The canopy is a single smoked envelope; avoid drawing its far side twice.
                mat.surface_render_method = 'BLENDED'
                bsdf.inputs['Alpha'].default_value = .93
            if name in ('car_lamp', 'car_red'):
                bsdf.inputs['Emission Color'].default_value = (*colour, 1.)
                bsdf.inputs['Emission Strength'].default_value = .8 if name == 'car_lamp' else .24
            finishes[name] = mat
        obj.active_material = finishes[name]
        if name not in ('car_glass', 'car_lamp', 'car_red'):
            im.unwrap_milled_faces(obj)
            # Classroom machining is authored at 14 mm. A larger pitch prevents
            # speckling on the body in the wide-angle approach.
            pitch = .42 if name.startswith('car_') else .092
            for point in obj.data.uv_layers.active.data:
                point.uv *= .014 / pitch


def proofs(out):
    # Scale the inspection subject, not the studio. The shared studio is
    # calibrated for 30 cm objects. Restore all CAD pivots before delivery.
    roots = {o: o.matrix_world.copy() for o in bpy.context.scene.objects if o.parent is None}

    def stage(factor, centre, shots, hide=()):
        for root, original in roots.items():
            root.scale = original.to_scale() * factor
            root.location = (original.translation - Vector(centre)) * factor
        bm.render_studio_verification_shots(shots, str(out / 'renders'), hide_prefixes=hide)

    car = 'realistic_car_'
    stage(.072, (0, 0, 0), [
        ('01-vehicle.png', (.286, -.394, .178), (0, -.02, .045), 42),
        ('02-rear.png', (-.39, .327, .165), (0, .017, .047), 43),
    ])
    stage(.39, (0, -1.32, .155), [
        ('03-engine.png', (-.228, -.516, .313), (0, 0, .118), 40),
    ], (car,))
    stage(.48, (0, -1.32, .180), [
        ('04-inline-four.png', (-.144, -.485, .244), (0, 0, .124), 42),
    ], (car, 'realistic_engine_', 'moving_section_window'))
    for root, original in roots.items():
        root.matrix_world = original
    bpy.context.view_layer.update()


def bake(out):
    im.enable_cycles_gpu_if_available(28)
    bpy.context.scene.view_settings.exposure = -1.05
    bm.import_sculta_glb(str(out / 'tour-sculta.glb'))
    make_finishes(out)
    proofs(out)
    bm.export_baked_outputs(str(out / 'tour.blend'), str(out / 'tour-baked.glb'))


if __name__ == '__main__':
    bake(Path(sys.argv[sys.argv.index('--') + 1]))
