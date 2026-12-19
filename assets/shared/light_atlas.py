"""Shared glTF triangle order checks and Cycles receiver mesh."""
import bpy
import json
import struct
import numpy as np

def glb_meshes(filename):
    raw = filename.read_bytes()
    n, tag = struct.unpack_from("<II", raw, 12)
    assert tag == 0x4E4F534A
    doc = json.loads(raw[20 : 20 + n])

    def read(index, cols):
        accessor = doc["accessors"][index]
        view = doc["bufferViews"][accessor["bufferView"]]
        dtype = {5123: "<u2", 5125: "<u4", 5121: "u1", 5126: "<f4"}[
            accessor["componentType"]
        ]
        width = np.dtype(dtype).itemsize
        return np.ndarray(
            (accessor["count"], cols),
            dtype=dtype,
            buffer=raw,
            offset=28 + n + view.get("byteOffset", 0) + accessor.get("byteOffset", 0),
            strides=(view.get("byteStride", cols * width), width),
        )

    out = {}
    for node in doc["nodes"]:
        if "mesh" not in node:
            continue
        (primitive,) = doc["meshes"][node["mesh"]]["primitives"]
        indices = read(primitive["indices"], 1).reshape(-1, 3).astype(np.uint32)
        pos = read(primitive["attributes"]["POSITION"], 3)
        out[node["name"]] = (pos, indices)
    return out


def merge_for_bake(static, atlas, scene, target):
    # Combining receivers avoids recompiling one Cycles scene per object.
    # Keep split normals, world positions and the active *render* UV intact;
    # bake only to the separate atlas. The runtime GLB stays byte-identical.
    coords = []
    faces = []
    normals = []
    texcoords = []
    materials = []
    slots = []
    zero_uv = []
    offset = 0
    for name in sorted(static):
        obj = static[name]
        mesh = obj.data
        assert len(obj.material_slots) == 1
        mat = obj.material_slots[0].material
        if mat not in materials:
            materials.append(mat)
        slots.extend([materials.index(mat)] * len(mesh.polygons))
        xyz = np.empty(len(mesh.vertices) * 3, dtype="f")
        mesh.vertices.foreach_get("co", xyz)
        mat4 = np.array(obj.matrix_world, dtype="f")
        coords.extend(xyz.reshape(-1, 3) @ mat4[:3, :3].T + mat4[:3, 3])
        loop_count = len(mesh.loops)
        verts = np.empty(loop_count, dtype=np.int32)
        mesh.loops.foreach_get("vertex_index", verts)
        faces.extend(verts.reshape(-1, 3) + offset)
        offset += len(mesh.vertices)
        nn = np.empty(loop_count * 3, dtype="f")
        mesh.corner_normals.foreach_get("vector", nn)
        world = nn.reshape(-1, 3) @ np.linalg.inv(mat4[:3, :3])
        normals.extend(
            world / np.maximum(np.linalg.norm(world, axis=1, keepdims=True), 1e-8)
        )
        uv = np.zeros(loop_count * 2, dtype="f")
        if mesh.uv_layers.active:
            mesh.uv_layers.active.data.foreach_get("uv", uv)
        else:
            zero_uv.append(name)
        texcoords.append(uv)
        obj.hide_render = obj.hide_viewport = True
    merged = bpy.data.meshes.new("Static bake proxy")
    merged.from_pydata(
        np.array(coords).tolist(), [], np.array(faces).tolist(), shade_flat=False
    )
    merged.update()
    for m in materials:
        merged.materials.append(m)
    merged.polygons.foreach_set("material_index", np.array(slots, dtype=np.int32))
    merged.normals_split_custom_set(np.array(normals).tolist())
    color = merged.uv_layers.new(name="UVMap")
    color.data.foreach_set("uv", np.concatenate(texcoords))
    lighting = merged.uv_layers.new(name="Indirect", do_init=False)
    lighting.data.foreach_set(
        "uv", np.array([uv for k in sorted(static) for uv in atlas[k]], dtype="f")
    )
    color = merged.uv_layers["UVMap"]
    color.active_render = True
    merged.uv_layers.active = lighting
    for mat in materials:
        tree = mat.node_tree
        for node in tree.nodes:
            if node.type in ("UVMAP", "NORMAL_MAP"):
                node.uv_map = color.name
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = target
        tree.nodes.active = node
    obj = bpy.data.objects.new("Static apparatus", merged)
    scene.collection.objects.link(obj)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    assert color.active_render and merged.uv_layers.active.name == "Indirect"
    print("Merged", len(merged.polygons), len(materials), zero_uv, flush=True)
    return {
        "staticTriangles": len(merged.polygons),
        "materials": len(materials),
        "noSourceUV": zero_uv,
    }
