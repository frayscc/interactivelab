"""
InteractiveLab shared Blender 5.x PBR and Cycles utilities
Instrument-specific finishes live in instrument_materials.py.
"""

import math
import os
import bpy
import numpy as np
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SHARED_PBR_DIR = os.path.join(ROOT, "assets", "shared", "pbr")
STUDIO_HDRI_PATH = os.path.join(SHARED_PBR_DIR, "studio_small_09_1k.hdr")


def reset_cycles_scene(samples: int = 24):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 6
    scene.cycles.glossy_bounces = 4
    transforms = [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items]
    scene.view_settings.view_transform = "AgX" if "AgX" in transforms else "Filmic"
    scene.view_settings.exposure = 0.0


def import_sculta_glb(glb_path: str):
    if not os.path.exists(glb_path):
        raise FileNotFoundError(f"Missing Sculta GLB: {glb_path}")
    bpy.ops.import_scene.gltf(filepath=glb_path)
    print(f"[Blender Shared] Imported {glb_path} ({len(bpy.data.objects)} objects)")


def load_pbr_image(rel_path: str, colorspace: str = "sRGB"):
    full = os.path.join(SHARED_PBR_DIR, rel_path)
    img = bpy.data.images.load(full, check_existing=True)
    img.colorspace_settings.name = colorspace
    return img


def load_packed_image(abs_path: str, colorspace: str = "sRGB"):
    img = bpy.data.images.load(abs_path, check_existing=True)
    img.colorspace_settings.name = colorspace
    img.pack()
    return img


def get_objects_under_ancestor(ancestor_prefix: str):
    result = []
    for obj in bpy.data.objects:
        cur = obj
        while cur is not None:
            if cur.name.startswith(ancestor_prefix):
                result.append(obj)
                break
            cur = cur.parent
    return result


def find_mesh_by_prefix(prefix: str):
    for obj in bpy.data.objects:
        if obj.type == "MESH" and obj.name.startswith(prefix):
            return obj
    return None


def set_active_and_select(obj, others=None):
    bpy.ops.object.select_all(action="DESELECT")
    if others:
        for o in others:
            o.select_set(True)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def smart_unwrap_mesh(obj, angle_deg: float = 62.0, margin: float = 0.018):
    set_active_and_select(obj)
    if not obj.data.uv_layers:
        obj.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(
        angle_limit=math.radians(angle_deg),
        island_margin=margin,
        correct_aspect=True,
        scale_to_bounds=True,
    )
    bpy.ops.object.mode_set(mode="OBJECT")


def create_image(name: str, size: int = 1024, colorspace: str = "sRGB"):
    img = bpy.data.images.new(name=name, width=size, height=size, alpha=False, float_buffer=False)
    img.colorspace_settings.name = colorspace
    return img


def save_image(img, out_dir: str, filename: str):
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, filename)
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    return path


def bake_pass_on_material(obj, mat, bake_type: str, img, margin: int = 8):
    nodes = mat.node_tree.nodes
    tex_node = nodes.new("ShaderNodeTexImage")
    tex_node.image = img
    nodes.active = tex_node
    tex_node.select = True

    set_active_and_select(obj)
    scene = bpy.context.scene
    scene.render.bake.margin = margin
    scene.render.bake.use_selected_to_active = False

    if bake_type == "DIFFUSE":
        scene.render.bake.use_pass_direct = False
        scene.render.bake.use_pass_indirect = False
        scene.render.bake.use_pass_color = True
        bpy.ops.object.bake(type="DIFFUSE")
    elif bake_type == "ROUGHNESS":
        bpy.ops.object.bake(type="ROUGHNESS")
    elif bake_type == "NORMAL":
        scene.render.bake.normal_space = "TANGENT"
        bpy.ops.object.bake(type="NORMAL")
    elif bake_type == "AO":
        bpy.ops.object.bake(type="AO")
    else:
        bpy.ops.object.bake(type=bake_type)

    nodes.remove(tex_node)


def make_gltf_pbr_material(
    name: str,
    base_img=None,
    base_color=None,
    orm_img=None,
    normal_img=None,
    metallic: float = 0.0,
    roughness: float = 0.38,
    normal_strength: float = 0.65,
    uv_scale=(1.0, 1.0),
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    uv_out = None
    if uv_scale != (1.0, 1.0):
        tc = nt.nodes.new("ShaderNodeTexCoord")
        mp = nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = (uv_scale[0], uv_scale[1], 1.0)
        nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])
        uv_out = mp.outputs["Vector"]

    if base_img is not None:
        tex_col = nt.nodes.new("ShaderNodeTexImage")
        tex_col.image = base_img
        if uv_out:
            nt.links.new(uv_out, tex_col.inputs["Vector"])
        nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])
    elif base_color is not None:
        bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)

    if orm_img is not None:
        tex_orm = nt.nodes.new("ShaderNodeTexImage")
        tex_orm.image = orm_img
        if uv_out:
            nt.links.new(uv_out, tex_orm.inputs["Vector"])
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(tex_orm.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

        gltf_group = bpy.data.node_groups.get("glTF Material Output")
        if gltf_group is None:
            gltf_group = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
            gltf_group.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
        ao_node = nt.nodes.new("ShaderNodeGroup")
        ao_node.node_tree = gltf_group
        nt.links.new(sep.outputs["Red"], ao_node.inputs["Occlusion"])
    else:
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness

    if normal_img is not None:
        tex_n = nt.nodes.new("ShaderNodeTexImage")
        tex_n.image = normal_img
        if uv_out:
            nt.links.new(uv_out, tex_n.inputs["Vector"])
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = normal_strength
        nt.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def make_seamless_noise(size: int, seed: int, aniso_x: float = 1.0, aniso_y: float = 1.0, exponent: float = 1.15):
    rng = np.random.default_rng(seed)
    white = rng.normal(0.0, 1.0, (size, size)).astype(np.float32)
    fft = np.fft.rfft2(white)
    fy = np.fft.fftfreq(size)[:, None]
    fx = np.fft.rfftfreq(size)[None, :]
    r = np.sqrt((fx * aniso_x) ** 2 + (fy * aniso_y) ** 2) + 1e-4
    filt = 1.0 / (r ** exponent)
    filt[0, 0] = 0.0
    field = np.fft.irfft2(fft * filt, s=(size, size)).astype(np.float32)
    p5, p95 = np.percentile(field, [4, 96])
    return np.clip((field - p5) / max(p95 - p5, 1e-5), 0.0, 1.0)


def render_studio_verification_shots(shots, render_dir: str, hide_prefixes=("schematic_only", "schematic_coils")):
    """Render standardized AAA studio Cycles verification shots."""
    os.makedirs(render_dir, exist_ok=True)
    print(f"[Blender Shared] Rendering {len(shots)} Cycles verification shots -> {render_dir}")
    scene = bpy.context.scene

    hidden = []
    for pref in hide_prefixes:
        hidden.extend(get_objects_under_ancestor(pref))
    for o in hidden:
        o.hide_render = True

    world = bpy.data.worlds.new("InteractiveLab_Studio")
    world.use_nodes = True
    wnt = world.node_tree
    wnt.nodes.clear()
    w_out = wnt.nodes.new("ShaderNodeOutputWorld")
    w_bg = wnt.nodes.new("ShaderNodeBackground")
    w_bg.inputs["Strength"].default_value = 0.88
    w_env = wnt.nodes.new("ShaderNodeTexEnvironment")
    w_env.image = bpy.data.images.load(STUDIO_HDRI_PATH, check_existing=True)
    w_coord = wnt.nodes.new("ShaderNodeTexCoord")
    w_map = wnt.nodes.new("ShaderNodeMapping")
    w_map.inputs["Rotation"].default_value = (0.0, 0.0, math.radians(42))
    wnt.links.new(w_coord.outputs["Generated"], w_map.inputs["Vector"])
    wnt.links.new(w_map.outputs["Vector"], w_env.inputs["Vector"])
    wnt.links.new(w_env.outputs["Color"], w_bg.inputs["Color"])
    wnt.links.new(w_bg.outputs["Background"], w_out.inputs["Surface"])
    scene.world = world

    bpy.ops.mesh.primitive_plane_add(size=2.4, location=(0, 0, -0.0035))
    floor = bpy.context.active_object
    floor.name = "_tmp_studio_desk"
    floor.data.materials.append(make_gltf_pbr_material("_tmp_desk_mat", base_color=(0.78, 0.77, 0.75), metallic=0.0, roughness=0.84))

    bpy.ops.object.light_add(type="AREA", location=(0.24, -0.22, 0.28))
    key = bpy.context.active_object
    key.data.energy = 11.5
    key.data.size = 0.32
    key.data.color = (1.0, 0.95, 0.87)
    key.rotation_euler = (math.radians(38), math.radians(32), 0)

    bpy.ops.object.light_add(type="AREA", location=(-0.26, 0.20, 0.18))
    rim = bpy.context.active_object
    rim.data.energy = 6.5
    rim.data.size = 0.28
    rim.data.color = (0.84, 0.92, 1.0)
    rim.rotation_euler = (math.radians(-46), math.radians(-42), 0)

    bpy.ops.object.camera_add()
    cam = bpy.context.active_object
    cam.data.clip_start = 0.005
    cam.data.clip_end = 10.0
    scene.camera = cam

    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.cycles.samples = 28
    scene.cycles.use_denoising = True

    for fname, loc, tgt, lens in shots:
        cam.location = Vector(loc)
        cam.rotation_euler = (Vector(tgt) - cam.location).to_track_quat("-Z", "Y").to_euler()
        cam.data.lens = lens
        scene.render.filepath = os.path.join(render_dir, fname)
        bpy.ops.render.render(write_still=True)
        print(f"  [render] saved {fname}")

    for tmp in (floor, key, rim, cam):
        bpy.data.objects.remove(tmp, do_unlink=True)
    for o in hidden:
        o.hide_render = False


def export_baked_outputs(out_blend: str, out_glb: str):
    os.makedirs(os.path.dirname(out_blend), exist_ok=True)
    os.makedirs(os.path.dirname(out_glb), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=out_blend)
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        use_selection=False,
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_tangents=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
    )
    print(f"[Blender Shared] Exported {out_glb} ({os.path.getsize(out_glb) / 1024.0:.1f} KB)")
