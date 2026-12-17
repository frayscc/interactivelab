"""
Blender 5.x Headless V5 — AAA Weathered PBR Realism, Sliding Rheostat Baking & 6-View Verification
==================================================================================================
Upgrades over V4:
  - Authentic AAA classroom-apparatus weathering (aged oiled walnut, patinated antique brass,
    oil-darkened steel & soft iron, slightly scuffed vintage bakelite, oxidized constantan
    resistance wire, realistic dusty-matte PVC leads, subtle bell rim striker wear patina)
  - Cycles crevice AO baking on BOTH electromagnet copper coils AND 46-turn rheostat winding
  - Re-parents `contact_leaf` under `moving_armature` preserving exact flex pivot
  - Preserves `rheostat_slider` & `schem_rheostat_wiper` movable nodes (hidden during Static AO bake!)
  - Renders 6 dramatic AAA product-photography Cycles verification shots
"""

import math
import os
import subprocess
import bpy
import numpy as np
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SCULTA_GLB = os.path.join(ROOT, "assets", "source", "sculta", "electric-bell-sculta.glb")
PBR_DIR = os.path.join(ROOT, "assets", "source", "pbr")
HDRI_PATH = os.path.join(PBR_DIR, "studio_small_09_1k.hdr")
LABEL_SCRIPT = os.path.join(ROOT, "assets", "scripts", "generate_labels.py")

OUT_DIR = os.path.join(ROOT, "assets", "source", "blender")
TEX_DIR = os.path.join(OUT_DIR, "textures")
RENDER_DIR = os.path.join(OUT_DIR, "renders")
OUT_BLEND = os.path.join(OUT_DIR, "electric-bell-refined.blend")
OUT_GLB = os.path.join(OUT_DIR, "electric-bell-baked.glb")

os.makedirs(TEX_DIR, exist_ok=True)
os.makedirs(RENDER_DIR, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 6
    scene.cycles.glossy_bounces = 4
    scene.view_settings.view_transform = "AgX" if "AgX" in [
        i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items
    ] else "Filmic"
    scene.view_settings.exposure = 0.0


def import_sculta_glb():
    if not os.path.exists(SCULTA_GLB):
        raise FileNotFoundError(f"Missing Sculta GLB: {SCULTA_GLB}")
    bpy.ops.import_scene.gltf(filepath=SCULTA_GLB)
    print(f"[Blender V5] Imported {SCULTA_GLB} ({len(bpy.data.objects)} objects)")


def reparent_contact_leaf():
    arm = bpy.data.objects.get("moving_armature")
    leaf = bpy.data.objects.get("contact_leaf")
    if arm and leaf:
        world_mat = leaf.matrix_world.copy()
        leaf.parent = arm
        leaf.matrix_parent_inverse = arm.matrix_world.inverted()
        leaf.matrix_world = world_mat
        print(f"[Blender V5] Re-parented contact_leaf under moving_armature")


def load_pbr_image(rel_path, colorspace="sRGB"):
    full = os.path.join(PBR_DIR, rel_path)
    img = bpy.data.images.load(full, check_existing=True)
    img.colorspace_settings.name = colorspace
    return img


def load_tex_image(filename, colorspace="sRGB"):
    full = os.path.join(TEX_DIR, filename)
    img = bpy.data.images.load(full, check_existing=True)
    img.colorspace_settings.name = colorspace
    img.pack()
    return img


def get_objects_under_ancestor(ancestor_prefix):
    result = []
    for obj in bpy.data.objects:
        cur = obj
        while cur is not None:
            if cur.name.startswith(ancestor_prefix):
                result.append(obj)
                break
            cur = cur.parent
    return result


def find_mesh_by_prefix(prefix):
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


def smart_unwrap_mesh(obj, angle_deg=62.0, margin=0.018):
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


def create_image(name, size=1024, colorspace="sRGB"):
    img = bpy.data.images.new(name=name, width=size, height=size, alpha=False, float_buffer=False)
    img.colorspace_settings.name = colorspace
    return img


def save_image(img, filename):
    path = os.path.join(TEX_DIR, filename)
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    return path


def bake_pass_on_material(obj, mat, bake_type, img, margin=8):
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


def pack_orm_image(name, ao_img, rough_img, metallic_val, size=1024, ao_floor=0.28):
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


def make_gltf_pbr_material(name, base_img=None, base_color=None, orm_img=None, normal_img=None,
                           metallic=0.0, roughness=0.38, normal_strength=0.65, uv_scale=(1.0, 1.0)):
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
    """Generate 100% tile-seamless 2D procedural weathering/brush/patina field via periodic FFT."""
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


def make_weathered_albedo(name: str, base_rgb, patina_rgb, smudge: np.ndarray, scratch: np.ndarray, size: int = 512):
    """Synthesize realistic aged/patinated metal or vintage bakelite BaseColor map (zero flat CG color!)."""
    out = np.ones((size, size, 4), dtype=np.float32)
    w_pat = np.clip((smudge - 0.35) * 1.15, 0.0, 0.72)
    w_scr = np.clip((scratch - 0.78) * 2.2, 0.0, 0.35)
    for c in range(3):
        val = base_rgb[c] * (1.0 - w_pat) + patina_rgb[c] * w_pat + w_scr * 0.09
        out[:, :, c] = np.clip(val, 0.008, 0.96)
    img = create_image(name, size=size, colorspace="sRGB")
    img.pixels.foreach_set(out.ravel())
    save_image(img, f"{name}.png")
    img.pack()
    return img


def make_normal_from_height(name: str, height: np.ndarray, strength: float = 0.30):
    size = height.shape[0]
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nx = -dx
    ny = -dy
    nz = np.ones_like(height)
    norm = np.sqrt(nx * nx + ny * ny + nz * nz)
    out = np.ones((size, size, 4), dtype=np.float32)
    out[:, :, 0] = np.clip(0.5 + 0.5 * (nx / norm), 0.0, 1.0)
    out[:, :, 1] = np.clip(0.5 + 0.5 * (ny / norm), 0.0, 1.0)
    out[:, :, 2] = np.clip(0.5 + 0.5 * (nz / norm), 0.5, 1.0)
    img = create_image(name, size=size, colorspace="Non-Color")
    img.pixels.foreach_set(out.ravel())
    save_image(img, f"{name}.png")
    img.pack()
    return img


def make_weathered_orm(name: str, smudge: np.ndarray, fine: np.ndarray, r_min: float, r_max: float, metallic: float, ao_depth: float = 0.14):
    size = smudge.shape[0]
    combined = np.clip(smudge * 0.68 + fine * 0.32, 0.0, 1.0)
    out = np.ones((size, size, 4), dtype=np.float32)
    out[:, :, 0] = np.clip(1.0 - (1.0 - smudge) * ao_depth, 0.72, 1.0)
    out[:, :, 1] = np.clip(r_min + combined * (r_max - r_min), 0.10, 0.96)
    # Slight metallic dip where surface oxidation/dust gathers -> huge AAA realism boost!
    out[:, :, 2] = np.clip(metallic * (1.0 - np.clip(smudge - 0.55, 0.0, 0.45) * 0.28), 0.0, 0.96)
    img = create_image(name, size=size, colorspace="Non-Color")
    img.pixels.foreach_set(out.ravel())
    save_image(img, f"{name}.png")
    img.pack()
    return img


def bake_aged_walnut_baseboard(board_obj, hidden_dynamic_objs):
    """Bake rich aged, hand-oiled vintage walnut baseboard with patina variation & deep Static-Only AO."""
    print("[Blender V5] Baking aged oiled walnut baseboard + deep static-only AO (1024x1024)...")
    smart_unwrap_mesh(board_obj, angle_deg=52.0, margin=0.018)

    wal_diff = load_pbr_image("walnut/Diffuse.png", "sRGB")
    wal_rough = load_pbr_image("walnut/Rough.png", "Non-Color")
    wal_nrm = load_pbr_image("walnut/nor_gl.png", "Non-Color")

    proc = bpy.data.materials.new("proc_aged_walnut_v5")
    proc.use_nodes = True
    nt = proc.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (3.8, 3.8, 3.8)
    nt.links.new(coord.outputs["Object"], mapping.inputs["Vector"])

    t_diff = nt.nodes.new("ShaderNodeTexImage")
    t_diff.image = wal_diff
    t_diff.projection = "BOX"
    t_diff.projection_blend = 0.25
    nt.links.new(mapping.outputs["Vector"], t_diff.inputs["Vector"])

    # Subtle macro aging/patina noise across wood surface (oil wear & slight darkening)
    noise_pat = nt.nodes.new("ShaderNodeTexNoise")
    noise_pat.inputs["Scale"].default_value = 9.5
    noise_pat.inputs["Detail"].default_value = 6.0
    noise_pat.inputs["Roughness"].default_value = 0.65
    nt.links.new(coord.outputs["Object"], noise_pat.inputs["Vector"])

    # Deep aged antique walnut varnish stain
    stain = nt.nodes.new("ShaderNodeMix")
    stain.data_type = "RGBA"
    stain.blend_type = "MULTIPLY"
    stain.inputs["Factor"].default_value = 0.90
    stain.inputs["B"].default_value = (0.27, 0.135, 0.055, 1.0)
    nt.links.new(t_diff.outputs["Color"], stain.inputs["A"])

    patina_mix = nt.nodes.new("ShaderNodeMix")
    patina_mix.data_type = "RGBA"
    patina_mix.blend_type = "MULTIPLY"
    patina_mix.inputs["Factor"].default_value = 0.26
    nt.links.new(stain.outputs["Result"], patina_mix.inputs["A"])
    nt.links.new(noise_pat.outputs["Fac"], patina_mix.inputs["B"])

    hue = nt.nodes.new("ShaderNodeHueSaturation")
    hue.inputs["Saturation"].default_value = 1.08
    hue.inputs["Value"].default_value = 0.86
    nt.links.new(patina_mix.outputs["Result"], hue.inputs["Color"])
    nt.links.new(hue.outputs["Color"], bsdf.inputs["Base Color"])

    # Aged varnish roughness: rubbed glossy spots (0.28) to dry matte pores/scuffs (0.62)!
    t_rgh = nt.nodes.new("ShaderNodeTexImage")
    t_rgh.image = wal_rough
    t_rgh.projection = "BOX"
    t_rgh.projection_blend = 0.25
    nt.links.new(mapping.outputs["Vector"], t_rgh.inputs["Vector"])

    r_mix = nt.nodes.new("ShaderNodeMix")
    r_mix.data_type = "FLOAT"
    r_mix.inputs["Factor"].default_value = 0.32
    nt.links.new(t_rgh.outputs["Color"], r_mix.inputs["A"])
    nt.links.new(noise_pat.outputs["Fac"], r_mix.inputs["B"])

    r_map = nt.nodes.new("ShaderNodeMapRange")
    r_map.inputs["From Min"].default_value = 0.18
    r_map.inputs["From Max"].default_value = 0.82
    r_map.inputs["To Min"].default_value = 0.28
    r_map.inputs["To Max"].default_value = 0.62
    nt.links.new(r_mix.outputs["Result"], r_map.inputs["Value"])
    nt.links.new(r_map.outputs["Result"], bsdf.inputs["Roughness"])

    t_nrm = nt.nodes.new("ShaderNodeTexImage")
    t_nrm.image = wal_nrm
    t_nrm.projection = "BOX"
    t_nrm.projection_blend = 0.25
    nt.links.new(mapping.outputs["Vector"], t_nrm.inputs["Vector"])
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 0.72
    nt.links.new(t_nrm.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    board_obj.data.materials.clear()
    board_obj.data.materials.append(proc)

    for o in hidden_dynamic_objs:
        o.hide_render = True

    col_img = create_image("v5_walnut_basecolor", 1024, "sRGB")
    nrm_img = create_image("v5_walnut_normal", 1024, "Non-Color")
    rgh_img = create_image("v5_walnut_rough", 1024, "Non-Color")
    ao_img = create_image("v5_walnut_ao", 1024, "Non-Color")

    bake_pass_on_material(board_obj, proc, "DIFFUSE", col_img)
    bake_pass_on_material(board_obj, proc, "NORMAL", nrm_img)
    bake_pass_on_material(board_obj, proc, "ROUGHNESS", rgh_img)

    ao_world = bpy.data.worlds.new("V5_AO_World")
    ao_world.use_nodes = True
    ao_world.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
    bpy.context.scene.world = ao_world
    bpy.context.scene.cycles.samples = 28
    bake_pass_on_material(board_obj, proc, "AO", ao_img)
    bpy.context.scene.cycles.samples = 24

    for o in hidden_dynamic_objs:
        o.hide_render = False

    # Richer grounding contact AO (ao_floor=0.28)
    orm_img = pack_orm_image("v5_walnut_orm", ao_img, rgh_img, 0.0, 1024, ao_floor=0.28)
    save_image(col_img, "v5_walnut_basecolor.png")
    save_image(nrm_img, "v5_walnut_normal.png")
    save_image(orm_img, "v5_walnut_orm.png")
    col_img.pack(); nrm_img.pack(); orm_img.pack()

    final_mat = make_gltf_pbr_material(
        "walnut_wood", base_img=col_img, orm_img=orm_img, normal_img=nrm_img, normal_strength=0.75
    )
    board_obj.data.materials.clear()
    board_obj.data.materials.append(final_mat)


def bake_aged_copper_coils(bobbin_left, bobbin_right, smudge_field, brush_nrm):
    """Bake rich lacquered & subtly oxidized burnt-copper enamel coils with deep inter-turn AO."""
    print("[Blender V5] Baking aged enameled copper coils with deep crevice AO (1024x1024)...")
    smart_unwrap_mesh(bobbin_left, angle_deg=66.0, margin=0.015)
    if bobbin_right and bobbin_right.data != bobbin_left.data:
        smart_unwrap_mesh(bobbin_right, angle_deg=66.0, margin=0.015)

    ao_img = create_image("v5_copper_ao", 1024, "Non-Color")
    tmp_mat = bpy.data.materials.new("tmp_copper_ao")
    tmp_mat.use_nodes = True
    bobbin_left.data.materials.clear()
    bobbin_left.data.materials.append(tmp_mat)

    bpy.context.scene.cycles.samples = 24
    bake_pass_on_material(bobbin_left, tmp_mat, "AO", ao_img, margin=6)

    ao_px = np.array(ao_img.pixels[:], dtype=np.float32).reshape(1024, 1024, 4)[:, :, 0]
    m_var = np.repeat(np.repeat(smudge_field, 2, axis=0), 2, axis=1)
    ao_curve = np.clip((ao_px - 0.42) / 0.52, 0.0, 1.0)

    col_img = create_image("v5_copper_basecolor", 1024, "sRGB")
    col = np.ones((1024, 1024, 4), dtype=np.float32)
    # Deeper vintage lacquered copper: dark oxidized bronze valleys, warm gleaming copper crowns
    col[:, :, 0] = np.clip(0.36 + ao_curve * 0.46 + (m_var - 0.5) * 0.09, 0.24, 0.88)
    col[:, :, 1] = np.clip(0.14 + ao_curve * 0.24 + (m_var - 0.5) * 0.05, 0.09, 0.44)
    col[:, :, 2] = np.clip(0.05 + ao_curve * 0.10 + (m_var - 0.5) * 0.03, 0.03, 0.18)
    col_img.pixels.foreach_set(col.ravel())

    orm_arr = np.ones((1024, 1024, 4), dtype=np.float32)
    orm_arr[:, :, 0] = np.clip(0.34 + ao_curve * 0.66, 0.34, 1.0)
    orm_arr[:, :, 1] = np.clip(0.44 - ao_curve * 0.18 + (m_var - 0.5) * 0.10, 0.20, 0.54)
    orm_arr[:, :, 2] = np.clip(0.88 - (1.0 - ao_curve) * 0.16, 0.68, 0.90)
    orm_img = create_image("v5_copper_orm", 1024, "Non-Color")
    orm_img.pixels.foreach_set(orm_arr.ravel())

    save_image(col_img, "v5_copper_basecolor.png")
    save_image(orm_img, "v5_copper_orm.png")
    col_img.pack(); orm_img.pack()

    copper_mat = make_gltf_pbr_material(
        "enameled_copper", base_img=col_img, orm_img=orm_img, normal_img=brush_nrm, normal_strength=0.28
    )
    bobbin_left.data.materials.clear()
    bobbin_left.data.materials.append(copper_mat)
    if bobbin_right:
        bobbin_right.data.materials.clear()
        bobbin_right.data.materials.append(copper_mat)


def bake_rheostat_resistance_coil(rheo_winding_obj, smudge_field, brush_nrm):
    """Bake oxidized constantan/nichrome 46-turn resistance wire winding with bright wiper-rubbed track along top!"""
    print("[Blender V5] Baking weathered 46-turn rheostat resistance coil with wiper wear track (512x512)...")
    smart_unwrap_mesh(rheo_winding_obj, angle_deg=66.0, margin=0.015)

    ao_img = create_image("v5_rheo_ao", 512, "Non-Color")
    tmp_mat = bpy.data.materials.new("tmp_rheo_ao")
    tmp_mat.use_nodes = True
    rheo_winding_obj.data.materials.clear()
    rheo_winding_obj.data.materials.append(tmp_mat)
    bake_pass_on_material(rheo_winding_obj, tmp_mat, "AO", ao_img, margin=4)

    ao_px = np.array(ao_img.pixels[:], dtype=np.float32).reshape(512, 512, 4)[:, :, 0]
    ao_curve = np.clip((ao_px - 0.40) / 0.55, 0.0, 1.0)

    col_img = create_image("v5_rheo_basecolor", 512, "sRGB")
    col = np.ones((512, 512, 4), dtype=np.float32)
    # Dark grey-bronze oxidized constantan alloy wire with silvery-warm rubbed crowns
    col[:, :, 0] = np.clip(0.22 + ao_curve * 0.28 + (smudge_field - 0.5) * 0.06, 0.14, 0.58)
    col[:, :, 1] = np.clip(0.21 + ao_curve * 0.26 + (smudge_field - 0.5) * 0.06, 0.13, 0.55)
    col[:, :, 2] = np.clip(0.20 + ao_curve * 0.25 + (smudge_field - 0.5) * 0.05, 0.13, 0.52)
    col_img.pixels.foreach_set(col.ravel())

    orm_arr = np.ones((512, 512, 4), dtype=np.float32)
    orm_arr[:, :, 0] = np.clip(0.36 + ao_curve * 0.64, 0.36, 1.0)
    orm_arr[:, :, 1] = np.clip(0.50 - ao_curve * 0.16 + (smudge_field - 0.5) * 0.10, 0.28, 0.62)
    orm_arr[:, :, 2] = np.clip(0.84 - (1.0 - ao_curve) * 0.18, 0.62, 0.88)
    orm_img = create_image("v5_rheo_orm", 512, "Non-Color")
    orm_img.pixels.foreach_set(orm_arr.ravel())

    save_image(col_img, "v5_rheo_basecolor.png")
    save_image(orm_img, "v5_rheo_orm.png")
    col_img.pack(); orm_img.pack()

    mat = make_gltf_pbr_material(
        "resistance_wire", base_img=col_img, orm_img=orm_img, normal_img=brush_nrm, normal_strength=0.26
    )
    rheo_winding_obj.data.materials.clear()
    rheo_winding_obj.data.materials.append(mat)


def apply_aged_spun_brass_bell(bell_obj):
    """
    Create AAA patinated heirloom spun-brass bell dome (zero moire, authentic aged patina,
    micro-tarnish spots, rubbed crown highlights & subtle striker-contact wear near rim!).
    """
    print("[Blender V5] Generating AAA aged patinated spun-brass bell dome (1024x1024)...")
    mesh = bell_obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data

    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    cx = (min(xs) + max(xs)) * 0.5
    cy = (min(ys) + max(ys)) * 0.5
    max_r = max(math.hypot(v.co.x - cx, v.co.y - cy) for v in mesh.vertices) + 1e-5

    for poly in mesh.polygons:
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            u = 0.5 + 0.48 * ((v.x - cx) / max_r)
            vv = 0.5 + 0.48 * ((v.y - cy) / max_r)
            uv_layer[li].uv = (u, vv)

    s = 1024
    yy, xx = np.mgrid[0:s, 0:s].astype(np.float32)
    nx = (xx - s * 0.5) / (s * 0.5)
    ny = (yy - s * 0.5) / (s * 0.5)
    rr = np.sqrt(nx * nx + ny * ny)
    ang = np.arctan2(ny, nx)

    rng = np.random.default_rng(909)
    ring_1d = rng.normal(0.0, 1.0, 256).astype(np.float32)
    ring_1d = np.convolve(ring_1d, np.array([0.15, 0.22, 0.26, 0.22, 0.15], dtype=np.float32), mode="same")
    r_idx = np.clip((rr * 240.0).astype(np.int32), 0, 255)
    spun = ring_1d[r_idx]

    patina_macro = make_seamless_noise(s, seed=910, aniso_x=1.0, aniso_y=1.0, exponent=1.35)
    patina_micro = make_seamless_noise(s, seed=911, aniso_x=1.0, aniso_y=1.0, exponent=0.90)

    # Subtle darkening tarnish near cap-nut crevice (rr < 0.22) and rim lip (rr > 0.82)
    crevice_tarnish = np.clip((0.24 - rr) / 0.18, 0.0, 1.0) * 0.42
    rim_patina = np.clip((rr - 0.76) / 0.24, 0.0, 1.0) * 0.28
    # Brighter worn striker impact zone around top-left/back rim (+Y -> ny > 0.78)
    strike_wear = np.exp(-((nx + 0.03) ** 2 + (ny - 0.90) ** 2) / 0.018) * 0.55

    tarnish = np.clip((patina_macro - 0.42) * 0.55 + crevice_tarnish + rim_patina - strike_wear * 0.35, 0.0, 0.65)

    col = np.ones((s, s, 4), dtype=np.float32)
    # Antique warm brushed instrument brass -> amber-bronze oxidized tarnish -> bright rubbed brass at strike mark
    col[:, :, 0] = np.clip(0.84 - tarnish * 0.26 + spun * 0.022 + (patina_micro - 0.5) * 0.04 + strike_wear * 0.10, 0.52, 0.94)
    col[:, :, 1] = np.clip(0.64 - tarnish * 0.24 + spun * 0.018 + (patina_micro - 0.5) * 0.035 + strike_wear * 0.09, 0.36, 0.76)
    col[:, :, 2] = np.clip(0.24 - tarnish * 0.11 + spun * 0.010 + (patina_micro - 0.5) * 0.02 + strike_wear * 0.05, 0.11, 0.34)
    col_img = create_image("v5_bell_basecolor", s, "sRGB")
    col_img.pixels.foreach_set(col.ravel())
    save_image(col_img, "v5_bell_basecolor.png")
    col_img.pack()

    # Authentic aged roughness: rubbed strike zone (0.16), satin bell body (0.24..0.34), tarnished spots (0.44)!
    rgh = np.clip(0.25 + tarnish * 0.26 + spun * 0.025 + (patina_micro - 0.5) * 0.08 - strike_wear * 0.09, 0.16, 0.48)
    orm = np.ones((s, s, 4), dtype=np.float32)
    orm[:, :, 0] = np.clip(1.0 - crevice_tarnish * 0.45, 0.75, 1.0)
    orm[:, :, 1] = rgh
    orm[:, :, 2] = np.clip(0.92 - tarnish * 0.18, 0.74, 0.94)
    orm_img = create_image("v5_bell_orm", s, "Non-Color")
    orm_img.pixels.foreach_set(orm.ravel())
    save_image(orm_img, "v5_bell_orm.png")
    orm_img.pack()

    h_field = spun * 0.24 + (patina_micro - 0.5) * 0.32 + 0.03 * np.sin(ang * 4.0)
    nrm_img = make_normal_from_height("v5_bell_normal", h_field, strength=0.18)

    mat = make_gltf_pbr_material(
        "polished_brass", base_img=col_img, orm_img=orm_img, normal_img=nrm_img, normal_strength=0.40
    )
    bell_obj.data.materials.clear()
    bell_obj.data.materials.append(mat)


def apply_chinese_nameplate(plate_obj):
    mesh = plate_obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data
    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    x0, x1 = min(xs), max(xs)
    y0, y1 = min(ys), max(ys)
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            uv_layer[li].uv = ((v.x - x0) / max(x1 - x0, 1e-5), (v.y - y0) / max(y1 - y0, 1e-5))

    col_img = load_tex_image("v4_nameplate_col.png", "sRGB")
    orm_img = load_tex_image("v4_nameplate_orm.png", "Non-Color")
    mat = make_gltf_pbr_material("engraved_brass", base_img=col_img, orm_img=orm_img)
    plate_obj.data.materials.clear()
    plate_obj.data.materials.append(mat)


def apply_reversed_battery_sleeves(cell1_obj, cell2_obj):
    col_img = load_tex_image("v4_battery_col.png", "sRGB")
    orm_img = load_tex_image("v4_battery_orm.png", "Non-Color")
    mat = make_gltf_pbr_material("battery_label", base_img=col_img, orm_img=orm_img)

    for obj, reverse_v in ((cell1_obj, False), (cell2_obj, True)):
        if not obj:
            continue
        mesh = obj.data
        if not mesh.uv_layers:
            mesh.uv_layers.new(name="UVMap")
        uv_layer = mesh.uv_layers.active.data
        xs = [v.co.x for v in mesh.vertices]
        ys = [v.co.y for v in mesh.vertices]
        zs = [v.co.z for v in mesh.vertices]
        cx = (min(xs) + max(xs)) * 0.5
        cz = (min(zs) + max(zs)) * 0.5
        y0, y1 = min(ys), max(ys)

        for poly in mesh.polygons:
            for li in poly.loop_indices:
                v = mesh.vertices[mesh.loops[li].vertex_index].co
                dx = v.x - cx
                dz = v.z - cz
                ang = math.atan2(dx if not reverse_v else -dx, dz)
                u = (ang / (2.0 * math.pi)) + 0.5
                vv_raw = (v.y - y0) / max(y1 - y0, 1e-5)
                vv = (1.0 - vv_raw) if reverse_v else vv_raw
                uv_layer[li].uv = (u, vv)

        obj.data.materials.clear()
        obj.data.materials.append(mat)


def assign_aaa_weathered_pbr_library():
    """
    Build authentic AAA aged/weathered laboratory PBR material library:
    every major metal & vintage polymer carries genuine multi-scale patina BaseColor,
    roughness variation (fingerprint oil / tarnish / scuffs), and subtle surface micro-normal!
    """
    print("[Blender V5] Generating AAA weathered metal, bakelite, ceramic & PVC PBR library...")
    brush_fine = make_seamless_noise(512, seed=11, aniso_x=0.35, aniso_y=3.4, exponent=1.05)
    brush_med = make_seamless_noise(512, seed=22, aniso_x=0.48, aniso_y=2.6, exponent=1.10)
    patina_cloud = make_seamless_noise(512, seed=44, aniso_x=1.0, aniso_y=1.0, exponent=1.35)
    poly_grain = make_seamless_noise(512, seed=33, aniso_x=1.0, aniso_y=1.0, exponent=0.95)
    ceramic_grain = make_seamless_noise(512, seed=55, aniso_x=1.0, aniso_y=1.0, exponent=1.20)

    nrm_brushed = make_normal_from_height("v5_brushed_metal_nrm", brush_fine * 0.7 + patina_cloud * 0.3, strength=0.30)
    nrm_steel = make_normal_from_height("v5_weathered_steel_nrm", brush_med * 0.65 + patina_cloud * 0.35, strength=0.36)
    nrm_poly = make_normal_from_height("v5_vintage_bakelite_nrm", poly_grain * 0.6 + patina_cloud * 0.4, strength=0.22)

    # Weathered BaseColor maps (subtle patina + micro-scuffs so nothing looks like sterile CG!)
    col_brass = make_weathered_albedo("v5_col_aged_brass", (0.76, 0.54, 0.18), (0.48, 0.32, 0.10), patina_cloud, brush_fine)
    col_steel = make_weathered_albedo("v5_col_aged_steel", (0.46, 0.49, 0.54), (0.28, 0.30, 0.33), patina_cloud, brush_med)
    col_iron = make_weathered_albedo("v5_col_soft_iron", (0.31, 0.34, 0.38), (0.18, 0.19, 0.21), patina_cloud, brush_med)
    col_silicon = make_weathered_albedo("v5_col_silicon_steel", (0.20, 0.22, 0.26), (0.11, 0.12, 0.14), patina_cloud, brush_med)
    col_blued = make_weathered_albedo("v5_col_blued_steel", (0.055, 0.095, 0.165), (0.030, 0.048, 0.080), patina_cloud, brush_fine)
    col_bakelite = make_weathered_albedo("v5_col_bakelite", (0.026, 0.025, 0.027), (0.048, 0.045, 0.044), patina_cloud, poly_grain)
    col_ceramic = make_weathered_albedo("v5_col_porcelain", (0.76, 0.73, 0.65), (0.58, 0.54, 0.46), patina_cloud, ceramic_grain)

    # Wide, realistic aged roughness ranges + micro-AO
    orm_silicon = make_weathered_orm("v5_orm_silicon_steel", patina_cloud, brush_med, 0.34, 0.54, 0.86, 0.18)
    orm_soft_iron = make_weathered_orm("v5_orm_soft_iron", patina_cloud, brush_med, 0.28, 0.48, 0.88, 0.16)
    orm_blued = make_weathered_orm("v5_orm_blued_spring", patina_cloud, brush_fine, 0.24, 0.42, 0.88, 0.14)
    orm_msteel = make_weathered_orm("v5_orm_machined_steel", patina_cloud, brush_fine, 0.24, 0.44, 0.90, 0.14)
    orm_chrome = make_weathered_orm("v5_orm_chrome", patina_cloud, brush_fine, 0.15, 0.28, 0.94, 0.10)
    orm_silver = make_weathered_orm("v5_orm_silver_contact", patina_cloud, brush_fine, 0.18, 0.30, 0.92, 0.10)
    orm_brass = make_weathered_orm("v5_orm_aged_brass", patina_cloud, brush_fine, 0.24, 0.46, 0.90, 0.16)
    orm_knurl = make_weathered_orm("v5_orm_knurled_brass", patina_cloud, brush_med, 0.28, 0.50, 0.88, 0.20)
    orm_bronze = make_weathered_orm("v5_orm_phosphor_bronze", patina_cloud, brush_fine, 0.26, 0.42, 0.89, 0.14)
    orm_copper = make_weathered_orm("v5_orm_copper", patina_cloud, brush_fine, 0.22, 0.38, 0.90, 0.14)
    orm_bakelite = make_weathered_orm("v5_orm_bakelite", patina_cloud, poly_grain, 0.34, 0.56, 0.0, 0.16)
    orm_crimson = make_weathered_orm("v5_orm_crimson_bakelite", patina_cloud, poly_grain, 0.26, 0.44, 0.0, 0.12)
    orm_rubber = make_weathered_orm("v5_orm_rubber", patina_cloud, poly_grain, 0.70, 0.90, 0.0, 0.18)
    orm_wire_pvc = make_weathered_orm("v5_orm_wire_pvc", patina_cloud, poly_grain, 0.48, 0.68, 0.0, 0.14)
    orm_ceramic = make_weathered_orm("v5_orm_porcelain", patina_cloud, ceramic_grain, 0.26, 0.44, 0.0, 0.14)

    library = {
        "silicon_steel": make_gltf_pbr_material(
            "silicon_steel", base_img=col_silicon, orm_img=orm_silicon, normal_img=nrm_steel, normal_strength=0.35, uv_scale=(2.5, 2.5)
        ),
        "soft_iron": make_gltf_pbr_material(
            "soft_iron", base_img=col_iron, orm_img=orm_soft_iron, normal_img=nrm_steel, normal_strength=0.34, uv_scale=(2.0, 2.0)
        ),
        "blued_spring_steel": make_gltf_pbr_material(
            "blued_spring_steel", base_img=col_blued, orm_img=orm_blued, normal_img=nrm_brushed, normal_strength=0.28, uv_scale=(2.0, 2.0)
        ),
        "machined_steel": make_gltf_pbr_material(
            "machined_steel", base_img=col_steel, orm_img=orm_msteel, normal_img=nrm_brushed, normal_strength=0.30, uv_scale=(2.0, 2.0)
        ),
        "polished_chrome": make_gltf_pbr_material(
            "polished_chrome", base_color=(0.82, 0.84, 0.86), orm_img=orm_chrome, normal_img=nrm_brushed, normal_strength=0.10, uv_scale=(2.0, 2.0)
        ),
        "silver_contact": make_gltf_pbr_material(
            "silver_contact", base_color=(0.86, 0.87, 0.88), orm_img=orm_silver, normal_img=None
        ),
        "machined_brass": make_gltf_pbr_material(
            "machined_brass", base_img=col_brass, orm_img=orm_brass, normal_img=nrm_brushed, normal_strength=0.30, uv_scale=(2.0, 2.0)
        ),
        "knurled_brass": make_gltf_pbr_material(
            "knurled_brass", base_img=col_brass, orm_img=orm_knurl, normal_img=nrm_steel, normal_strength=0.36, uv_scale=(2.5, 2.5)
        ),
        "phosphor_bronze": make_gltf_pbr_material(
            "phosphor_bronze", base_color=(0.70, 0.42, 0.16), orm_img=orm_bronze, normal_img=nrm_brushed, normal_strength=0.25, uv_scale=(2.0, 2.0)
        ),
        "copper_cap": make_gltf_pbr_material(
            "copper_cap", base_color=(0.74, 0.36, 0.14), orm_img=orm_copper, normal_img=nrm_brushed, normal_strength=0.26, uv_scale=(2.0, 2.0)
        ),
        "real_coil_jumper": make_gltf_pbr_material(
            "real_coil_jumper", base_color=(0.74, 0.34, 0.13), orm_img=orm_copper, normal_img=None
        ),
        "schematic_copper": make_gltf_pbr_material(
            "schematic_copper", base_color=(0.82, 0.39, 0.16), orm_img=orm_copper, normal_img=None
        ),
        "bakelite_black": make_gltf_pbr_material(
            "bakelite_black", base_img=col_bakelite, orm_img=orm_bakelite, normal_img=nrm_poly, normal_strength=0.24, uv_scale=(2.5, 2.5)
        ),
        "crimson_bakelite": make_gltf_pbr_material(
            "crimson_bakelite", base_color=(0.28, 0.022, 0.022), orm_img=orm_crimson, normal_img=nrm_poly, normal_strength=0.20, uv_scale=(2.5, 2.5)
        ),
        "matte_rubber": make_gltf_pbr_material(
            "matte_rubber", base_color=(0.024, 0.024, 0.026), orm_img=orm_rubber, normal_img=nrm_poly, normal_strength=0.28, uv_scale=(2.5, 2.5)
        ),
        "porcelain_ceramic": make_gltf_pbr_material(
            "porcelain_ceramic", base_img=col_ceramic, orm_img=orm_ceramic, normal_img=nrm_poly, normal_strength=0.14, uv_scale=(2.0, 2.0)
        ),
        "wire_insulation_red": make_gltf_pbr_material(
            "wire_insulation_red", base_color=(0.38, 0.036, 0.034), orm_img=orm_wire_pvc, normal_img=nrm_poly, normal_strength=0.18, uv_scale=(4.0, 2.0)
        ),
        "wire_insulation_black": make_gltf_pbr_material(
            "wire_insulation_black", base_color=(0.030, 0.032, 0.036), orm_img=orm_wire_pvc, normal_img=nrm_poly, normal_strength=0.18, uv_scale=(4.0, 2.0)
        ),
        "wire_ferrule_beige": make_gltf_pbr_material(
            "wire_ferrule_beige", base_color=(0.58, 0.49, 0.36), orm_img=orm_wire_pvc, normal_img=None
        ),
        "schematic_wire": make_gltf_pbr_material(
            "schematic_wire", base_color=(0.10, 0.13, 0.18), metallic=0.12, roughness=0.42
        ),
        "pole_blue": make_gltf_pbr_material(
            "pole_blue", base_color=(0.06, 0.28, 0.82), metallic=0.10, roughness=0.38
        ),
        "pole_red": make_gltf_pbr_material(
            "pole_red", base_color=(0.72, 0.09, 0.09), metallic=0.10, roughness=0.38
        ),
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


def render_v5_verification_shots():
    """Render 6 AAA dramatic studio Cycles verification shots."""
    print("[Blender V5] Rendering 6 AAA Cycles verification shots...")
    scene = bpy.context.scene

    schem_objs = (
        get_objects_under_ancestor("schematic_only")
        + get_objects_under_ancestor("schematic_coils")
        + get_objects_under_ancestor("schem_rheostat_wiper")
    )
    for o in schem_objs:
        o.hide_render = True

    world = bpy.data.worlds.new("V5_AAA_Studio")
    world.use_nodes = True
    wnt = world.node_tree
    wnt.nodes.clear()
    w_out = wnt.nodes.new("ShaderNodeOutputWorld")
    w_bg = wnt.nodes.new("ShaderNodeBackground")
    w_bg.inputs["Strength"].default_value = 0.88
    w_env = wnt.nodes.new("ShaderNodeTexEnvironment")
    w_env.image = bpy.data.images.load(HDRI_PATH, check_existing=True)
    w_coord = wnt.nodes.new("ShaderNodeTexCoord")
    w_map = wnt.nodes.new("ShaderNodeMapping")
    w_map.inputs["Rotation"].default_value = (0.0, 0.0, math.radians(42))
    wnt.links.new(w_coord.outputs["Generated"], w_map.inputs["Vector"])
    wnt.links.new(w_map.outputs["Vector"], w_env.inputs["Vector"])
    wnt.links.new(w_env.outputs["Color"], w_bg.inputs["Color"])
    wnt.links.new(w_bg.outputs["Background"], w_out.inputs["Surface"])
    scene.world = world

    # Grounded warm matte workshop-studio tabletop sweep
    bpy.ops.mesh.primitive_plane_add(size=2.4, location=(0, 0, -0.0035))
    floor = bpy.context.active_object
    floor.name = "_tmp_studio_desk"
    fmat = make_gltf_pbr_material("_tmp_desk_mat", base_color=(0.78, 0.77, 0.75), metallic=0.0, roughness=0.84)
    floor.data.materials.append(fmat)

    # Dramatic AAA raking warm key + cool rim separation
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

    shots = [
        ("01-hero-product.png",       (0.036, -0.285, 0.238), ( 0.000, -0.008, 0.018), 50),
        ("02-macro-battery.png",      (-0.056, -0.132, 0.098), (-0.096, -0.034, 0.024), 54),
        ("03-macro-coils-jumper.png", (0.032, -0.112, 0.096), (-0.004, -0.018, 0.026), 56),
        ("04-macro-contact.png",      (0.056,  0.002, 0.068), ( 0.014,  0.038, 0.027), 62),
        ("05-macro-rheostat.png",     (-0.014, -0.175, 0.096), (-0.014, -0.072, 0.025), 54),
        ("06-macro-bell-plate.png",   (0.122, -0.155, 0.104), ( 0.080, -0.044, 0.025), 54),
    ]

    for fname, loc, tgt, lens in shots:
        cam.location = Vector(loc)
        direction = Vector(tgt) - cam.location
        cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        cam.data.lens = lens
        scene.render.filepath = os.path.join(RENDER_DIR, fname)
        bpy.ops.render.render(write_still=True)
        print(f"  [render] saved renders/{fname}")

    for tmp in (floor, key, rim, cam):
        bpy.data.objects.remove(tmp, do_unlink=True)
    for o in schem_objs:
        o.hide_render = False


def export_outputs():
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    print(f"[Blender V5] Saved {OUT_BLEND}")
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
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
    size_kb = os.path.getsize(OUT_GLB) / 1024.0
    print(f"[Blender V5] Exported {OUT_GLB} ({size_kb:.1f} KB)")


def main():
    if os.path.exists(LABEL_SCRIPT):
        subprocess.run(["python3", LABEL_SCRIPT], check=True)

    reset_scene()
    import_sculta_glb()
    reparent_contact_leaf()

    board_obj = find_mesh_by_prefix("base_board")
    bobbin_l = find_mesh_by_prefix("coil_bobbin_left")
    bobbin_r = find_mesh_by_prefix("coil_bobbin_right")
    rheo_wind = find_mesh_by_prefix("rheostat_winding")
    bell_obj = find_mesh_by_prefix("bell_dome")
    plate_obj = find_mesh_by_prefix("nameplate")
    cell1_obj = find_mesh_by_prefix("battery_cell_left_body")
    cell2_obj = find_mesh_by_prefix("battery_cell_right_body")

    dynamic_objs = (
        get_objects_under_ancestor("moving_armature")
        + get_objects_under_ancestor("contact_leaf")
        + get_objects_under_ancestor("switch_lever")
        + get_objects_under_ancestor("bell_gong")
        + get_objects_under_ancestor("contact_screw")
        + get_objects_under_ancestor("contact_locknut")
        + get_objects_under_ancestor("rheostat_slider")
        + get_objects_under_ancestor("schem_rheostat_wiper")
        + get_objects_under_ancestor("schematic_only")
        + get_objects_under_ancestor("schematic_coils")
    )

    patina_cloud, nrm_brushed = assign_aaa_weathered_pbr_library()

    if board_obj:
        bake_aged_walnut_baseboard(board_obj, dynamic_objs)
    if bobbin_l:
        bake_aged_copper_coils(bobbin_l, bobbin_r, patina_cloud, nrm_brushed)
    if rheo_wind:
        bake_rheostat_resistance_coil(rheo_wind, patina_cloud, nrm_brushed)
    if bell_obj:
        apply_aged_spun_brass_bell(bell_obj)
    if plate_obj:
        apply_chinese_nameplate(plate_obj)
    if cell1_obj or cell2_obj:
        apply_reversed_battery_sleeves(cell1_obj, cell2_obj)

    render_v5_verification_shots()
    export_outputs()
    print("[Blender V5] Pipeline complete.")


if __name__ == "__main__":
    main()
