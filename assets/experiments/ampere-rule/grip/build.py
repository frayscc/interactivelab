"""Blender headless asset build. Only the hand enters this separate GLB, never AO."""
from pathlib import Path
import sys, os
import bpy, bmesh
from mathutils import Vector
import numpy as np
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from pose import v, rig, joints, pose, faces, N
from skin import paint

out=HERE.parent/'build/grip'
out.mkdir(exist_ok=True,parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene

# Subdivide identical indexed quads in all poses. Close the wrist with a
# knitted cuff and an inset end cap. Never expose an open skin boundary.
edges={}
for f in faces:
    for a,b in zip(f,f[1:]+f[:1]):
        if (b,a) in edges: edges.pop((b,a))
        else: edges[a,b]=1
path=dict(edges.keys())
wrist=[next(iter(path))]
while path[wrist[-1]]!=wrist[0]: wrist.append(path[wrist[-1]])
assert len(wrist)==len(edges)==20
profiles=[(0,1.03),(1.8,1.06),(2,1.15),(1.3,1.17),(-.5,1.16),(-10,1.17),(-12,1.16),(-12,1.05),(-11,.98)]
quads=faces.copy()
ring=wrist
for j,_ in enumerate(profiles):
    new=[len(v)+j*len(wrist)+i for i in range(len(wrist))]
    for i,b in enumerate(ring): quads.append([b,ring[i-1],new[i-1],new[i]])
    ring=new
quads.append(ring[::-1])
def make(pts):
    edge=pts[wrist]
    center=edge.mean(axis=0)
    vs=pts.tolist()
    for height,radius in profiles:
        vs.extend((center+(edge-center)*radius+[0,-.32*height,height]).tolist())
    return vs

def subdivide(raw):
    me=bpy.data.meshes.new('right_hand')
    me.from_pydata((np.array(raw)*.001).tolist(),[],quads)
    ob=bpy.data.objects.new('moving_right_hand',me)
    scene.collection.objects.link(ob)
    for p in me.polygons:
        p.use_smooth=True
        if p.index>=len(faces)+len(wrist):p.material_index=1
    color=me.color_attributes.new('SkinTint','FLOAT_COLOR','POINT')
    tip=rig[:,2].sum(axis=0)
    joint=rig[:,1].sum(axis=0)
    for i,q in enumerate(raw):
        if i<len(v):
            # Warmer fingertips and knuckles, paler nail beds on the dorsal side.
            x,y,z=v[i]
            warm=.62*tip[i]+.35*joint[i]+.42*np.exp(-((z-94)/9)**2)
            rgb=np.array([.725,.365,.214])-np.array([.015,.085,.046])*np.clip(warm,0,1)
            rgb *= .96 + .035*np.cos(x*.1+z*.04)
            rgb *= 1.-.16*np.exp(-((z-102)/7)**2)*(1.-min(1.,abs(y)/8))
            if tip[i]>.65:
                k=np.argmax(rig[:,2,i])
                a,b=joints[k,2:4]
                along=(v[i]-a)@(b-a)/sum((b-a)**2)
                d=v[i]-a-along*(b-a)
                if k>0 and d[1]>3.2 and ((along-.63)/.36)**2+(d[0]/5.9)**2<1.1:
                    rgb=np.array([.90,.58,.46]) if along>.85 else np.array([.815,.428,.37])
            color.data[i].color=(*rgb,1)
        else:
            color.data[i].color=(1,1,1,1)
    if not hasattr(subdivide,'chart'):
        paint(me,skin,out)
        subdivide.chart=True
    mod=ob.modifiers.new('Soft tissue','SUBSURF')
    mod.levels=1
    mod.uv_smooth='NONE'
    ev=ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh=bpy.data.meshes.new_from_object(ev)
    bpy.data.objects.remove(ob,do_unlink=True)
    return mesh

def material(name,color,roughness):
    mat=bpy.data.materials.new(name)
    mat.use_nodes=True
    tree=mat.node_tree
    shader=tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value=(*color,1)
    shader.inputs['Roughness'].default_value=roughness
    return mat

skin=material('Warm skin',(1,1,1),.51)
mesh=subdivide(make(pose(0)))
cuff=material('Woven cuff',(.043,.088,.155),.91)
mesh.materials.append(skin)
mesh.materials.append(cuff)
for p in mesh.polygons:
    if any(k>=len(v)+20 for k in p.vertices) and max(mesh.vertices[k].co.z for k in p.vertices)<-.087:p.material_index=1
obj=bpy.data.objects.new('moving_right_hand',mesh)
scene.collection.objects.link(obj)
obj.shape_key_add(name='Reach')
for j in range(1,N+1):
    tmp=subdivide(make(pose(j/N)))
    coords=np.zeros(3*len(mesh.vertices),dtype=np.float32)
    tmp.vertices.foreach_get('co',coords)
    key=obj.shape_key_add(name=f'Grip_{j:02}')
    key.data.foreach_set('co',coords)
    bpy.data.meshes.remove(tmp)
bm=bmesh.new()
bm.from_mesh(mesh)
assert all(e.is_manifold for e in bm.edges)
bm.free()
bpy.context.view_layer.objects.active=obj
obj.select_set(True)
bpy.ops.export_scene.gltf(filepath=str(out/'hand.glb'),export_format='GLB',export_morph=True,
                          export_morph_normal=True,export_vertex_color='ACTIVE',export_animations=False,use_selection=True)
if os.getenv('GRIP_PROOF'):
    scene.render.engine='CYCLES'
    scene.cycles.samples=5
    scene.cycles.use_denoising=True
    scene.render.resolution_x=640
    scene.render.resolution_y=540
    world=scene.world=bpy.data.worlds.new('Studio')
    world.color=(.72,.77,.82)
    bpy.ops.object.light_add(type='AREA',location=(.11,-.24,.37))
    light=bpy.context.object
    light.data.energy=4
    light.data.shape='DISK'
    light.data.size=.22
    light.rotation_euler=(-light.location).to_track_quat('-Z','Y').to_euler()
    bpy.ops.object.camera_add()
    camera=scene.camera=bpy.context.object
    camera.data.type='ORTHO'
    camera.data.ortho_scale=.251
    for i,(t,position) in enumerate([(1,(.07,-.6,.23)),(1,(.24,-.1,.05)),(1,(-.1,.4,.15)),(0,(.1,-.7,.12)),(.6,(.12,-.32,.12))]):
        for j in range(N):obj.data.shape_keys.key_blocks[j+1].value=float(j+1==round(t*N))
        camera.location=Vector(position)+Vector((0,(1-t)*.07,-.015*t))
        camera.rotation_euler=(-Vector(position)).to_track_quat('-Z','Y').to_euler()
        scene.render.filepath=str(out/f'pose-{i}.png')
        bpy.ops.render.render(write_still=True)
