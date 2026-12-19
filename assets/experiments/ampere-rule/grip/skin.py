"""Subtle joint folds and skin grain in the unposed anatomical frame."""
import numpy as np
import bpy
from pose import v, joints, rig

def paint(mesh, shader, out):
    # A continuous local chart pulled along with the skin. The offset at
    # the sides of each finger avoids seams at the fingertip and nail bed.
    uv=mesh.uv_layers.new(name='GripUV')
    coord=np.column_stack(((v[:,0]+64+v[:,1]*.13)/160,(v[:,2]+24-v[:,1]*.1)/208))
    for i,corner in enumerate(mesh.loops):
        if corner.vertex_index<len(v):uv.data[i].uv=coord[corner.vertex_index]
    W,H=512,640
    rng=np.random.default_rng(6127)
    y,x=np.mgrid[:H,:W]
    x=(x+.5)*160/W-64
    y=(y+.5)*208/H-24
    def noise(step):
        grid=rng.normal(size=(int(np.ceil(H/step))+2,int(np.ceil(W/step))+2))
        base=np.arange(W)
        u=np.vstack([np.interp(base,np.arange(row.size)*step,row) for row in grid])
        return np.vstack([np.interp(np.arange(H),np.arange(row.size)*step,row) for row in u.T]).T
    fine=noise(1)
    mid=noise(5)
    large=noise(32)
    value=.914+.018*large+.012*mid+.021*fine
    # Short, gently curved folds at the two knuckles of each digit.
    for k in range(1,5):
        for j in [1,2]:
            cx,cy,cz=joints[k,j]
            z=cz-.1*cy
            a,b=joints[k,[j-1,j+1]]
            u=x-cx-.13*cy
            d=y-z+u*(b[0]-a[0])/(b[2]-a[2])+.028*u*u+.16*mid
            falloff=np.exp(-.5*(u/4.4)**2)
            value-=falloff*(.17*np.exp(-d*d/.18)+.088*np.exp(-(d-1.4)**2/.31)+.073*np.exp(-(d+1.8)**2/.34))
    # Fine longitudinal texture on the back of the hand.
    for x0,x1 in [(-30,-10),(-13,-6),(9,0),(31,14)]:
        d=x-(x0+(x1-x0)*(92-y)/75+1.1*large)
        value-=.038*np.exp(-((y-54)/28)**2-d*d/2.3)
    atlas=bpy.data.images.new('Hand creases',W,H,alpha=False)
    buf=np.ones((H,W,4),np.float32)
    buf[:,:,:3]=np.clip(value[:,:,None],0,1)
    atlas.pixels.foreach_set(buf.ravel())
    atlas.filepath_raw=str(out/'surface.png')
    atlas.file_format='PNG'
    atlas.save()
    atlas.pack()
    tree=shader.node_tree
    node=tree.nodes.new('ShaderNodeTexImage')
    node.image=atlas
    tree.links.new(node.outputs[0],tree.nodes.get('Principled BSDF').inputs['Base Color'])
