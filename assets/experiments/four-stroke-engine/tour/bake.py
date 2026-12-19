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
        if name == 'engine_cast' and obj.name.startswith(('i4_window', 'i4_liner')):
            name = 'engine_bore'
        if name not in finishes:
            old = next(node for node in original.node_tree.nodes if node.type == 'BSDF_PRINCIPLED')
            colour = tuple(old.inputs['Base Color'].default_value)[:3]
            rough = old.inputs['Roughness'].default_value
            metal = old.inputs['Metallic'].default_value
            # A bore shares its input swatch with the block but has a honed finish.
            if name != 'engine_bore':
                original.name = 'cad_' + name
            enamel = name in ('car_paint', 'engine_red')
            gloss = name in ('car_glass', 'car_lamp', 'car_red')
            forged = metal > .55 and name not in ('engine_cast', 'engine_iron')
            if name.startswith('engine_'):
                rough = {'engine_cast':.51,'engine_alloy':.29, 'engine_stainless':.33,
                         'engine_bore':.30,'engine_red':.403, 'engine_black':.5,'engine_iron':.42}.get(name,rough)
            orm = normal = None
            if not gloss:
                field = machining if forged else casting
                variation = (.25 if name.startswith('engine_') else .085 if enamel else .16) * (.72 * field + .28 * haze - .5)
                orm = np.ones((n, n, 3), dtype=np.float32)
                orm[:, :, 1] = np.clip(rough + variation, .07, .94)
                orm[:, :, 2] = metal
                orm = im.save_and_pack_rgba(str(textures), name + '_orm', orm, 'Non-Color')
                normal = maps['satin' if forged else 'casting']
            mat = bm.make_gltf_pbr_material(name, base_color=colour, roughness=rough, metallic=metal,
                                            orm_img=orm, normal_img=normal,
                                            normal_strength=.10 if name=='engine_bore' else .31 if name=='engine_cast' else .22 if name=='engine_red' else .035 if enamel else .18 if forged else .26)
            mat.use_backface_culling = True
            bsdf = next(node for node in mat.node_tree.nodes if node.type == 'BSDF_PRINCIPLED')
            if enamel:
                bsdf.inputs['Coat Weight'].default_value = .18 if name=='engine_red' else .66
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


# Bake finish variation into the mesh corners. Visibility is local to each
# rigid assembly. A rotating piston cannot leave its outline in a bore, nor
# can the removable shell darken the cutaway once the shell has faded.
def finish_vertices():
    from math import cos, sin, sqrt
    from mathutils.bvhtree import BVHTree
    bpy.context.view_layer.update()
    sets = {}
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH' or not obj.active_material.name.startswith('engine_'):
            continue
        root = obj
        while root.parent is not None:
            root = root.parent
        name = root.name
        key = 'case' if name.startswith('realistic_engine_') else name
        sets.setdefault(key, []).append(obj)

    # Cosine-weighted low-discrepancy hemisphere. Ray length is in metres.
    rays = []
    for j in range(40):
        d = (j + .5) / 40
        rays.append(Vector((sqrt(d)*cos(j*2.399963), sqrt(d)*sin(j*2.399963), sqrt(1-d))))
    for key, group in sets.items():
        coords, faces = [], []
        for obj in group:
            offset = len(coords)
            coords.extend(obj.matrix_world @ v.co for v in obj.data.vertices)
            faces.extend([idx+offset for idx in f.vertices] for f in obj.data.polygons)
        tree = BVHTree.FromPolygons(coords, faces)
        radius = .062 if key == 'case' else .017
        for obj in group:
            mesh = obj.data
            mat = obj.active_material
            bsdf = next(n for n in mat.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
            base = bsdf.inputs['Base Color']
            if not base.is_linked:
                attr = mat.node_tree.nodes.new('ShaderNodeVertexColor')
                attr.layer_name = 'Finish'
                mat.node_tree.links.new(attr.outputs['Color'],base)
            pigment = Vector(base.default_value[:3])
            colours = mesh.color_attributes.new(name='Finish',type='BYTE_COLOR',domain='CORNER')
            m = obj.matrix_world
            rotation = m.to_3x3().inverted().transposed()
            xyz = [m @ v.co for v in mesh.vertices]
            cache = {}
            normals = [n.vector.copy() for n in mesh.corner_normals]
            section = obj.name.startswith(('i4_liner_', 'i4_deck_', 'i4_window_', 'i4_header_'))
            for loop in mesh.loops:
                i = loop.vertex_index
                n = (rotation @ normals[loop.index]).normalized()
                # Reuse samples at corners with identical position and normal.
                cache_key = (i, *(round(t,3) for t in n))
                if cache_key not in cache:
                    p = xyz[i]
                    origin = p + n*.00065
                    orient = n.to_track_quat('Z','Y')
                    occlusion = 0
                    for ray in rays:
                        dist = tree.ray_cast(origin,orient @ ray,radius)[3]
                        if dist is not None:
                            occlusion += (1-dist/radius)**.75
                    shade = (1-.89*occlusion/len(rays))**1.85
                    if obj.name.startswith(('i4_block','i4_cap','i4_case','i4_pan','i4_bell','i4_timing')):
                        # Large machined faces span multiple recessed edges.
                        # Bound corner shading so it cannot blacken the whole panel.
                        shade = max(.52, shade)
                    tone = pigment.copy()
                    if section and abs(n.y)>.999 and abs(p.y+1.32)<.00015:
                        # Section paint only on the saw faces of the liner.
                        tone = Vector((.71,.046,.013))
                    elif mat.name == 'engine_bronze':
                        # Heat tint fades from violet-brown at the hot flange
                        # to warm stainless at the formed collector.
                        u = (abs(p.y+1.32)-.11) + .572-p.z
                        heat = max(0,min(1,1-u/.22))
                        tone = tone.lerp(Vector((.42,.222,.080)),.85*heat)
                        tone = tone.lerp(Vector((.138,.096,.157)),max(0,(heat-.55)*2.1))
                    elif mat.name=='engine_stainless':
                        tone *= .76+.16*sin(113*p.z)
                    elif mat.name == 'engine_cast':
                        tone *= .93+.06*cos(p.z*58+p.x*28)
                    elif mat.name=='engine_red':
                        tone *= .89+.11*max(n.z,0)
                    cache[cache_key] = (*[max(.001,x*shade) for x in tone],1)
                colours.data[loop.index].color=cache[cache_key]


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
        ('03-engine.png', (-.272, -.510, .345), (0, 0, .118), 40),
        ('05-cover.png', (.174, -.209, .501), (0, 0, .135), 47),
        ('06-accessories.png', (-.318, -.248, .185), (-.036, -.037, .100), 39),
    ], (car,))
    stage(.48, (0, -1.32, .180), [
        ('04-inline-four.png', (-.144, -.485, .244), (0, 0, .124), 42),
    ], (car, 'realistic_engine_', 'moving_accessory_', 'moving_section_window'))
    for root, original in roots.items():
        root.matrix_world = original
    bpy.context.view_layer.update()


def bake(out):
    im.enable_cycles_gpu_if_available(28)
    bpy.context.scene.view_settings.exposure = -1.05
    bm.import_sculta_glb(str(out / 'tour-sculta.glb'))
    make_finishes(out)
    finish_vertices()
    proofs(out)
    bm.export_baked_outputs(str(out / 'tour.blend'), str(out / 'tour-baked.glb'))


if __name__ == '__main__':
    bake(Path(sys.argv[sys.argv.index('--') + 1]))
