"""
InteractiveLab Shared Blender 5.x AAA Weathered PBR & Cycles Baking Library
===========================================================================
Reusable across all physics experiments to guarantee consistent visual quality:
  - Light natural beech/oak baseboard with crisp wood grain + Static-Only AO
  - AAA weathered laboratory metals (antique brass, weathered steel, soft iron,
    blued spring steel, phosphor bronze, lacquered copper coils)
  - Vintage bakelite, matte rubber, porcelain ceramic, red/black PVC wire jackets
  - Studio Cycles verification shot renderer & glTF 2.0 exporter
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


def pack_orm_image(name: str, ao_img, rough_img, metallic_val: float, size: int = 1024, ao_floor: float = 0.40):
    orm = create_image(name, size=size, colorspace="Non-Color")
    n = size * size
    if ao_img is not None:
        ao_px = np.array(ao_img.pixels[:], dtype=np.float32).reshape(n, 4)[:, 0]
        ao_px = np.clip(ao_floor + ao_px * (1.0 - ao_floor), ao_floor, 1.0)
    else:
        ao_px = np.ones(n, dtype=np.float32)

    if rough_img is not None:
        r_px = np.array(rough_img.pixels[:], dtype=np.float32).reshape(n, 4)[:, 0]
    else:
        r_px = np.full(n, 0.36, dtype=np.float32)

    m_px = np.full(n, float(metallic_val), dtype=np.float32)
    out = np.ones((n, 4), dtype=np.float32)
    out[:, 0] = ao_px
    out[:, 1] = np.clip(r_px, 0.08, 0.96)
    out[:, 2] = np.clip(m_px, 0.0, 1.0)
    orm.pixels.foreach_set(out.ravel())
    orm.pack()
    return orm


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


def make_weathered_albedo(name: str, base_rgb, patina_rgb, smudge: np.ndarray, scratch: np.ndarray, tex_dir: str, size: int = 512):
    out = np.ones((size, size, 4), dtype=np.float32)
    w_pat = np.clip((smudge - 0.35) * 1.15, 0.0, 0.72)
    w_scr = np.clip((scratch - 0.78) * 2.2, 0.0, 0.35)
    for c in range(3):
        val = base_rgb[c] * (1.0 - w_pat) + patina_rgb[c] * w_pat + w_scr * 0.09
        out[:, :, c] = np.clip(val, 0.008, 0.96)
    img = create_image(name, size=size, colorspace="sRGB")
    img.pixels.foreach_set(out.ravel())
    save_image(img, tex_dir, f"{name}.png")
    img.pack()
    return img


def make_normal_from_height(name: str, height: np.ndarray, tex_dir: str, strength: float = 0.30):
    size = height.shape[0]
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nx, ny, nz = -dx, -dy, np.ones_like(height)
    norm = np.sqrt(nx * nx + ny * ny + nz * nz)
    out = np.ones((size, size, 4), dtype=np.float32)
    out[:, :, 0] = np.clip(0.5 + 0.5 * (nx / norm), 0.0, 1.0)
    out[:, :, 1] = np.clip(0.5 + 0.5 * (ny / norm), 0.0, 1.0)
    out[:, :, 2] = np.clip(0.5 + 0.5 * (nz / norm), 0.5, 1.0)
    img = create_image(name, size=size, colorspace="Non-Color")
    img.pixels.foreach_set(out.ravel())
    save_image(img, tex_dir, f"{name}.png")
    img.pack()
    return img


def make_weathered_orm(
    name: str,
    smudge: np.ndarray,
    fine: np.ndarray,
    r_min: float,
    r_max: float,
    metallic: float,
    tex_dir: str,
    ao_depth: float = 0.14,
):
    size = smudge.shape[0]
    combined = np.clip(smudge * 0.68 + fine * 0.32, 0.0, 1.0)
    out = np.ones((size, size, 4), dtype=np.float32)
    out[:, :, 0] = np.clip(1.0 - (1.0 - smudge) * ao_depth, 0.72, 1.0)
    out[:, :, 1] = np.clip(r_min + combined * (r_max - r_min), 0.10, 0.96)
    out[:, :, 2] = np.clip(metallic * (1.0 - np.clip(smudge - 0.55, 0.0, 0.45) * 0.28), 0.0, 0.96)
    img = create_image(name, size=size, colorspace="Non-Color")
    img.pixels.foreach_set(out.ravel())
    save_image(img, tex_dir, f"{name}.png")
    img.pack()
    return img


def assign_aaa_weathered_pbr_library(tex_dir: str):
    """Assign InteractiveLab's unified weathered PBR materials to all matching material slots."""
    print("[Blender Shared] Generating AAA weathered PBR material library...")
    brush_fine = make_seamless_noise(512, seed=11, aniso_x=0.35, aniso_y=3.4, exponent=1.05)
    brush_med = make_seamless_noise(512, seed=22, aniso_x=0.48, aniso_y=2.6, exponent=1.10)
    patina_cloud = make_seamless_noise(512, seed=44, aniso_x=1.0, aniso_y=1.0, exponent=1.35)
    poly_grain = make_seamless_noise(512, seed=33, aniso_x=1.0, aniso_y=1.0, exponent=0.95)
    ceramic_grain = make_seamless_noise(512, seed=55, aniso_x=1.0, aniso_y=1.0, exponent=1.20)
    magnet_hammer = make_seamless_noise(512, seed=77, aniso_x=1.0, aniso_y=1.0, exponent=0.82)
    magnet_micro = make_seamless_noise(512, seed=88, aniso_x=1.0, aniso_y=1.0, exponent=0.55)

    nrm_brushed = make_normal_from_height("lib_brushed_metal_nrm", brush_fine * 0.7 + patina_cloud * 0.3, tex_dir, strength=0.30)
    nrm_steel = make_normal_from_height("lib_weathered_steel_nrm", brush_med * 0.65 + patina_cloud * 0.35, tex_dir, strength=0.36)
    nrm_poly = make_normal_from_height("lib_vintage_bakelite_nrm", poly_grain * 0.6 + patina_cloud * 0.4, tex_dir, strength=0.22)
    nrm_magnet_paint = make_normal_from_height("lib_magnet_enamel_nrm", magnet_micro * 0.55 + magnet_hammer * 0.45, tex_dir, strength=0.42)

    col_brass = make_weathered_albedo("lib_col_aged_brass", (0.76, 0.54, 0.18), (0.48, 0.32, 0.10), patina_cloud, brush_fine, tex_dir)
    col_steel = make_weathered_albedo("lib_col_aged_steel", (0.46, 0.49, 0.54), (0.28, 0.30, 0.33), patina_cloud, brush_med, tex_dir)
    col_iron = make_weathered_albedo("lib_col_soft_iron", (0.31, 0.34, 0.38), (0.18, 0.19, 0.21), patina_cloud, brush_med, tex_dir)
    col_silicon = make_weathered_albedo("lib_col_silicon_steel", (0.20, 0.22, 0.26), (0.11, 0.12, 0.14), patina_cloud, brush_med, tex_dir)
    col_blued = make_weathered_albedo("lib_col_blued_steel", (0.055, 0.095, 0.165), (0.030, 0.048, 0.080), patina_cloud, brush_fine, tex_dir)
    col_bakelite = make_weathered_albedo("lib_col_bakelite", (0.026, 0.025, 0.027), (0.048, 0.045, 0.044), patina_cloud, poly_grain, tex_dir)
    col_ceramic = make_weathered_albedo("lib_col_porcelain", (0.76, 0.73, 0.65), (0.58, 0.54, 0.46), patina_cloud, ceramic_grain, tex_dir)
    col_pole_red = make_weathered_albedo("lib_col_magnet_red", (0.62, 0.072, 0.068), (0.40, 0.042, 0.042), magnet_hammer, brush_fine, tex_dir)
    col_pole_blue = make_weathered_albedo("lib_col_magnet_blue", (0.052, 0.225, 0.680), (0.030, 0.135, 0.450), magnet_hammer, brush_fine, tex_dir)

    orm_silicon = make_weathered_orm("lib_orm_silicon_steel", patina_cloud, brush_med, 0.34, 0.54, 0.86, tex_dir, 0.18)
    orm_soft_iron = make_weathered_orm("lib_orm_soft_iron", patina_cloud, brush_med, 0.28, 0.48, 0.88, tex_dir, 0.16)
    orm_blued = make_weathered_orm("lib_orm_blued_spring", patina_cloud, brush_fine, 0.24, 0.42, 0.88, tex_dir, 0.14)
    orm_msteel = make_weathered_orm("lib_orm_machined_steel", patina_cloud, brush_fine, 0.24, 0.44, 0.90, tex_dir, 0.14)
    orm_chrome = make_weathered_orm("lib_orm_chrome", patina_cloud, brush_fine, 0.15, 0.28, 0.94, tex_dir, 0.10)
    orm_silver = make_weathered_orm("lib_orm_silver_contact", patina_cloud, brush_fine, 0.18, 0.30, 0.92, tex_dir, 0.10)
    orm_brass = make_weathered_orm("lib_orm_aged_brass", patina_cloud, brush_fine, 0.24, 0.46, 0.90, tex_dir, 0.16)
    orm_knurl = make_weathered_orm("lib_orm_knurled_brass", patina_cloud, brush_med, 0.28, 0.50, 0.88, tex_dir, 0.20)
    orm_bronze = make_weathered_orm("lib_orm_phosphor_bronze", patina_cloud, brush_fine, 0.26, 0.42, 0.89, tex_dir, 0.14)
    orm_copper = make_weathered_orm("lib_orm_copper", patina_cloud, brush_fine, 0.22, 0.38, 0.90, tex_dir, 0.14)
    orm_bakelite = make_weathered_orm("lib_orm_bakelite", patina_cloud, poly_grain, 0.34, 0.56, 0.0, tex_dir, 0.16)
    orm_crimson = make_weathered_orm("lib_orm_crimson_bakelite", patina_cloud, poly_grain, 0.26, 0.44, 0.0, tex_dir, 0.12)
    orm_rubber = make_weathered_orm("lib_orm_rubber", patina_cloud, poly_grain, 0.70, 0.90, 0.0, tex_dir, 0.18)
    orm_wire_pvc = make_weathered_orm("lib_orm_wire_pvc", patina_cloud, poly_grain, 0.48, 0.68, 0.0, tex_dir, 0.14)
    orm_ceramic = make_weathered_orm("lib_orm_porcelain", patina_cloud, ceramic_grain, 0.26, 0.44, 0.0, tex_dir, 0.14)
    orm_magnet_paint = make_weathered_orm("lib_orm_magnet_enamel", magnet_hammer, magnet_micro, 0.30, 0.52, 0.22, tex_dir, 0.16)

    library = {
        "silicon_steel": make_gltf_pbr_material("silicon_steel", base_img=col_silicon, orm_img=orm_silicon, normal_img=nrm_steel, normal_strength=0.35, uv_scale=(2.5, 2.5)),
        "soft_iron": make_gltf_pbr_material("soft_iron", base_img=col_iron, orm_img=orm_soft_iron, normal_img=nrm_steel, normal_strength=0.34, uv_scale=(2.0, 2.0)),
        "blued_spring_steel": make_gltf_pbr_material("blued_spring_steel", base_img=col_blued, orm_img=orm_blued, normal_img=nrm_brushed, normal_strength=0.28, uv_scale=(2.0, 2.0)),
        "machined_steel": make_gltf_pbr_material("machined_steel", base_img=col_steel, orm_img=orm_msteel, normal_img=nrm_brushed, normal_strength=0.30, uv_scale=(2.0, 2.0)),
        "polished_chrome": make_gltf_pbr_material("polished_chrome", base_color=(0.82, 0.84, 0.86), orm_img=orm_chrome, normal_img=nrm_brushed, normal_strength=0.10, uv_scale=(2.0, 2.0)),
        "silver_contact": make_gltf_pbr_material("silver_contact", base_color=(0.86, 0.87, 0.88), orm_img=orm_silver, normal_img=None),
        "machined_brass": make_gltf_pbr_material("machined_brass", base_img=col_brass, orm_img=orm_brass, normal_img=nrm_brushed, normal_strength=0.30, uv_scale=(2.0, 2.0)),
        "knurled_brass": make_gltf_pbr_material("knurled_brass", base_img=col_brass, orm_img=orm_knurl, normal_img=nrm_steel, normal_strength=0.36, uv_scale=(2.5, 2.5)),
        "phosphor_bronze": make_gltf_pbr_material("phosphor_bronze", base_color=(0.70, 0.42, 0.16), orm_img=orm_bronze, normal_img=nrm_brushed, normal_strength=0.25, uv_scale=(2.0, 2.0)),
        "copper_cap": make_gltf_pbr_material("copper_cap", base_color=(0.74, 0.36, 0.14), orm_img=orm_copper, normal_img=nrm_brushed, normal_strength=0.26, uv_scale=(2.0, 2.0)),
        "real_coil_jumper": make_gltf_pbr_material("real_coil_jumper", base_color=(0.74, 0.34, 0.13), orm_img=orm_copper, normal_img=None),
        "schematic_copper": make_gltf_pbr_material("schematic_copper", base_color=(0.82, 0.39, 0.16), orm_img=orm_copper, normal_img=None),
        "bakelite_black": make_gltf_pbr_material("bakelite_black", base_img=col_bakelite, orm_img=orm_bakelite, normal_img=nrm_poly, normal_strength=0.24, uv_scale=(2.5, 2.5)),
        "crimson_bakelite": make_gltf_pbr_material("crimson_bakelite", base_color=(0.28, 0.022, 0.022), orm_img=orm_crimson, normal_img=nrm_poly, normal_strength=0.20, uv_scale=(2.5, 2.5)),
        "matte_rubber": make_gltf_pbr_material("matte_rubber", base_color=(0.024, 0.024, 0.026), orm_img=orm_rubber, normal_img=nrm_poly, normal_strength=0.28, uv_scale=(2.5, 2.5)),
        "porcelain_ceramic": make_gltf_pbr_material("porcelain_ceramic", base_img=col_ceramic, orm_img=orm_ceramic, normal_img=nrm_poly, normal_strength=0.14, uv_scale=(2.0, 2.0)),
        "wire_insulation_red": make_gltf_pbr_material("wire_insulation_red", base_color=(0.38, 0.036, 0.034), orm_img=orm_wire_pvc, normal_img=nrm_poly, normal_strength=0.18, uv_scale=(4.0, 2.0)),
        "wire_insulation_black": make_gltf_pbr_material("wire_insulation_black", base_color=(0.030, 0.032, 0.036), orm_img=orm_wire_pvc, normal_img=nrm_poly, normal_strength=0.18, uv_scale=(4.0, 2.0)),
        "wire_ferrule_beige": make_gltf_pbr_material("wire_ferrule_beige", base_color=(0.58, 0.49, 0.36), orm_img=orm_wire_pvc, normal_img=None),
        "schematic_wire": make_gltf_pbr_material("schematic_wire", base_color=(0.10, 0.13, 0.18), metallic=0.12, roughness=0.42),
        "pole_blue": make_gltf_pbr_material("pole_blue", base_img=col_pole_blue, orm_img=orm_magnet_paint, normal_img=nrm_magnet_paint, normal_strength=0.34, uv_scale=(3.2, 3.2)),
        "pole_red": make_gltf_pbr_material("pole_red", base_img=col_pole_red, orm_img=orm_magnet_paint, normal_img=nrm_magnet_paint, normal_strength=0.34, uv_scale=(3.2, 3.2)),
    }

    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        for i, slot in enumerate(obj.data.materials):
            if slot is None:
                continue
            key = slot.name.split(".")[0]
            if key in library:
                if not obj.data.uv_layers:
                    smart_unwrap_mesh(obj, angle_deg=64.0, margin=0.015)
                obj.data.materials[i] = library[key]

    return patina_cloud, nrm_brushed


def bake_light_wood_baseboard(board_obj, hidden_dynamic_objs, tex_dir: str, mat_name: str = "walnut_wood"):
    """Bake standard light natural classroom beech/oak wooden baseboard with crisp grain & Static-Only AO."""
    print("[Blender Shared] Baking light natural beech/oak baseboard + static-only AO (1024x1024)...")
    smart_unwrap_mesh(board_obj, angle_deg=52.0, margin=0.018)

    wal_diff = load_pbr_image("walnut/Diffuse.png", "sRGB")
    wal_rough = load_pbr_image("walnut/Rough.png", "Non-Color")
    wal_nrm = load_pbr_image("walnut/nor_gl.png", "Non-Color")

    proc = bpy.data.materials.new("proc_light_wood")
    proc.use_nodes = True
    nt = proc.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (3.4, 3.4, 3.4)
    nt.links.new(coord.outputs["Object"], mapping.inputs["Vector"])

    t_diff = nt.nodes.new("ShaderNodeTexImage")
    t_diff.image = wal_diff
    t_diff.projection = "BOX"
    t_diff.projection_blend = 0.25
    nt.links.new(mapping.outputs["Vector"], t_diff.inputs["Vector"])

    noise_pat = nt.nodes.new("ShaderNodeTexNoise")
    noise_pat.inputs["Scale"].default_value = 9.0
    noise_pat.inputs["Detail"].default_value = 6.0
    noise_pat.inputs["Roughness"].default_value = 0.62
    nt.links.new(coord.outputs["Object"], noise_pat.inputs["Vector"])

    hue = nt.nodes.new("ShaderNodeHueSaturation")
    hue.inputs["Hue"].default_value = 0.506
    hue.inputs["Saturation"].default_value = 0.78
    hue.inputs["Value"].default_value = 1.42
    nt.links.new(t_diff.outputs["Color"], hue.inputs["Color"])

    birch_tint = nt.nodes.new("ShaderNodeMix")
    birch_tint.data_type = "RGBA"
    birch_tint.blend_type = "MULTIPLY"
    birch_tint.inputs["Factor"].default_value = 0.85
    birch_tint.inputs["B"].default_value = (0.86, 0.64, 0.36, 1.0)
    nt.links.new(hue.outputs["Color"], birch_tint.inputs["A"])

    pat_range = nt.nodes.new("ShaderNodeMapRange")
    pat_range.inputs["From Min"].default_value = 0.20
    pat_range.inputs["From Max"].default_value = 0.80
    pat_range.inputs["To Min"].default_value = 0.86
    pat_range.inputs["To Max"].default_value = 1.04
    nt.links.new(noise_pat.outputs["Fac"], pat_range.inputs["Value"])

    patina_mix = nt.nodes.new("ShaderNodeMix")
    patina_mix.data_type = "RGBA"
    patina_mix.blend_type = "MULTIPLY"
    patina_mix.inputs["Factor"].default_value = 0.80
    nt.links.new(birch_tint.outputs["Result"], patina_mix.inputs["A"])
    nt.links.new(pat_range.outputs["Result"], patina_mix.inputs["B"])
    nt.links.new(patina_mix.outputs["Result"], bsdf.inputs["Base Color"])

    t_rgh = nt.nodes.new("ShaderNodeTexImage")
    t_rgh.image = wal_rough
    t_rgh.projection = "BOX"
    t_rgh.projection_blend = 0.25
    nt.links.new(mapping.outputs["Vector"], t_rgh.inputs["Vector"])

    r_mix = nt.nodes.new("ShaderNodeMix")
    r_mix.data_type = "FLOAT"
    r_mix.inputs["Factor"].default_value = 0.28
    nt.links.new(t_rgh.outputs["Color"], r_mix.inputs["A"])
    nt.links.new(noise_pat.outputs["Fac"], r_mix.inputs["B"])

    r_map = nt.nodes.new("ShaderNodeMapRange")
    r_map.inputs["From Min"].default_value = 0.18
    r_map.inputs["From Max"].default_value = 0.82
    r_map.inputs["To Min"].default_value = 0.32
    r_map.inputs["To Max"].default_value = 0.60
    nt.links.new(r_mix.outputs["Result"], r_map.inputs["Value"])
    nt.links.new(r_map.outputs["Result"], bsdf.inputs["Roughness"])

    t_nrm = nt.nodes.new("ShaderNodeTexImage")
    t_nrm.image = wal_nrm
    t_nrm.projection = "BOX"
    t_nrm.projection_blend = 0.25
    nt.links.new(mapping.outputs["Vector"], t_nrm.inputs["Vector"])
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 0.58
    nt.links.new(t_nrm.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    board_obj.data.materials.clear()
    board_obj.data.materials.append(proc)

    for o in hidden_dynamic_objs:
        o.hide_render = True

    col_img = create_image("lightwood_basecolor", 1024, "sRGB")
    nrm_img = create_image("lightwood_normal", 1024, "Non-Color")
    rgh_img = create_image("lightwood_rough", 1024, "Non-Color")
    ao_img = create_image("lightwood_ao", 1024, "Non-Color")

    bake_pass_on_material(board_obj, proc, "DIFFUSE", col_img)
    bake_pass_on_material(board_obj, proc, "NORMAL", nrm_img)
    bake_pass_on_material(board_obj, proc, "ROUGHNESS", rgh_img)

    ao_world = bpy.data.worlds.new("AO_World")
    ao_world.use_nodes = True
    ao_world.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
    bpy.context.scene.world = ao_world
    bpy.context.scene.cycles.samples = 28
    bake_pass_on_material(board_obj, proc, "AO", ao_img)
    bpy.context.scene.cycles.samples = 24

    for o in hidden_dynamic_objs:
        o.hide_render = False

    orm_img = pack_orm_image("lightwood_orm", ao_img, rgh_img, 0.0, 1024, ao_floor=0.40)
    save_image(col_img, tex_dir, "lightwood_basecolor.png")
    save_image(nrm_img, tex_dir, "lightwood_normal.png")
    save_image(orm_img, tex_dir, "lightwood_orm.png")
    col_img.pack()
    nrm_img.pack()
    orm_img.pack()

    final_mat = make_gltf_pbr_material(
        mat_name, base_img=col_img, orm_img=orm_img, normal_img=nrm_img, normal_strength=0.62
    )
    board_obj.data.materials.clear()
    board_obj.data.materials.append(final_mat)


def bake_aged_copper_coils(coil_objs, smudge_field, brush_nrm, tex_dir: str):
    """Bake rich lacquered burnt-copper enamel coils with deep inter-turn AO."""
    valid = [o for o in coil_objs if o is not None]
    if not valid:
        return
    print("[Blender Shared] Baking aged enameled copper coils with crevice AO (1024x1024)...")
    primary = valid[0]
    smart_unwrap_mesh(primary, angle_deg=66.0, margin=0.015)
    for other in valid[1:]:
        if other.data != primary.data:
            smart_unwrap_mesh(other, angle_deg=66.0, margin=0.015)

    ao_img = create_image("copper_ao", 1024, "Non-Color")
    tmp_mat = bpy.data.materials.new("tmp_copper_ao")
    tmp_mat.use_nodes = True
    primary.data.materials.clear()
    primary.data.materials.append(tmp_mat)

    bpy.context.scene.cycles.samples = 24
    bake_pass_on_material(primary, tmp_mat, "AO", ao_img, margin=6)

    ao_px = np.array(ao_img.pixels[:], dtype=np.float32).reshape(1024, 1024, 4)[:, :, 0]
    m_var = np.repeat(np.repeat(smudge_field, 2, axis=0), 2, axis=1)
    ao_curve = np.clip((ao_px - 0.42) / 0.52, 0.0, 1.0)

    col_img = create_image("copper_basecolor", 1024, "sRGB")
    col = np.ones((1024, 1024, 4), dtype=np.float32)
    col[:, :, 0] = np.clip(0.36 + ao_curve * 0.46 + (m_var - 0.5) * 0.09, 0.24, 0.88)
    col[:, :, 1] = np.clip(0.14 + ao_curve * 0.24 + (m_var - 0.5) * 0.05, 0.09, 0.44)
    col[:, :, 2] = np.clip(0.05 + ao_curve * 0.10 + (m_var - 0.5) * 0.03, 0.03, 0.18)
    col_img.pixels.foreach_set(col.ravel())

    orm_arr = np.ones((1024, 1024, 4), dtype=np.float32)
    orm_arr[:, :, 0] = np.clip(0.34 + ao_curve * 0.66, 0.34, 1.0)
    orm_arr[:, :, 1] = np.clip(0.44 - ao_curve * 0.18 + (m_var - 0.5) * 0.10, 0.20, 0.54)
    orm_arr[:, :, 2] = np.clip(0.88 - (1.0 - ao_curve) * 0.16, 0.68, 0.90)
    orm_img = create_image("copper_orm", 1024, "Non-Color")
    orm_img.pixels.foreach_set(orm_arr.ravel())

    save_image(col_img, tex_dir, "copper_basecolor.png")
    save_image(orm_img, tex_dir, "copper_orm.png")
    col_img.pack()
    orm_img.pack()

    copper_mat = make_gltf_pbr_material(
        "enameled_copper", base_img=col_img, orm_img=orm_img, normal_img=brush_nrm, normal_strength=0.28
    )
    for o in valid:
        o.data.materials.clear()
        o.data.materials.append(copper_mat)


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
