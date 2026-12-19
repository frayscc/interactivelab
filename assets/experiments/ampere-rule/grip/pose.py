"""Deform the CC0 hand in the Sculta frame (mm) about the physical winding.
The origin is on the solenoid axis. Each target is a complete anatomical pose,
including palm contact and staggered MCP / PIP / DIP flexion.
"""
from pathlib import Path
import json
import numpy as np

data = json.loads(Path(__file__).with_name('right-hand.json').read_text())
v = np.array(data['vertices'])
joints = np.array(data['joints'])
faces = data['faces']
rig = np.zeros((5, 3, len(v)))
for i in range(5):
    for k in range(3):
        for index, weight in data['weights'][f'finger{i+1}-{k+1}']:
            rig[i,k,index] = weight
rig /= np.maximum(1,rig.sum(axis=(0,1)))
edges=np.array([(a,b) for f in faces for a,b in zip(f, f[1:]+f[:1])])
degree=np.bincount(edges[:,0])
N = 10
X = np.array([1.,0.,0.])

def smooth(x):
    x = np.clip(x, 0, 1)
    return x*x*(3-2*x)

def unit(x):
    return x / np.linalg.norm(x)

def frame(axis):
    z = unit(axis)
    y = unit(np.cross(z, X))
    return np.stack([np.cross(y,z), y, z],axis=1)

def rotate(angle):
    c,s = np.cos(angle),np.sin(angle)
    return np.array([[1,0,0],[0,c,-s],[0,s,c]])

def turn(a, b):
    a,b = unit(a),unit(b)
    x,y,z = np.cross(a,b)
    K = np.array([[0,-z,y],[z,0,-x],[-y,x,0]])
    return np.eye(3) + K + K@K/(1+np.dot(a,b))

def pose(t):
    # Palm comes to rest first, the fingertips continue curling around the wire.
    reach = smooth(t/.72)
    center = np.array([-19+4*(1-reach), 36+52*(1-reach), 2+7*np.sin(np.pi*reach)])
    tilt = .21+.13*reach
    palm = rotate(tilt)
    def hand(p):
        return center+np.dot(p-[0,0,73],palm.T)
    result = hand(v)
    # Keep the thumb straight along the field, against the thenar eminence.
    # Abduction is shared by the saddle and metacarpophalangeal joints.
    thumb = joints[0]
    thumb_out = np.array([81.,-57.,-5. + 8.*smooth((t-.56)/.44)])
    r = turn(palm@(thumb[3]-thumb[0]), thumb_out)@palm
    dst = hand(thumb[0])
    for j,seg in enumerate(np.diff(thumb,axis=0)):
        result += rig[0,j,:,None]*(dst+np.dot(v-thumb[j],r.T)-hand(v))
        dst = dst+r@seg
    # The four independent chains have different lengths and contact times.
    for i in range(1,5):
        curl = smooth((t-.28+.028*i)/.72)
        chain = joints[i]
        dst = hand(chain[0])
        base = dst.copy()
        closed = np.array([-19,36,2])+rotate(.34)@(chain[0]-[0,0,73])
        phi = np.arctan2(closed[2],closed[1])
        for j,bone in enumerate(np.diff(chain,axis=0)):
            length = np.linalg.norm(bone)
            radius = [33.6,32.4,31.8][j] - (1.5 if i==4 else 0)
            # Articulate at the actual bone ends, rather than lengthening a
            # fingertip or moving it through the axis on a straight path.
            target = phi + 2*np.arcsin(np.clip(length/(2*radius),0,.95))
            next_end = np.array([base[0] + (i-2.5)*.22*(j+1),
                                 radius*np.cos(target),radius*np.sin(target)])
            start = unit(palm@bone)
            angle = np.arctan2(-start[1],start[2])
            desired = np.arctan2(-(next_end-closed)[1],(next_end-closed)[2])
            if desired < angle: desired += 2*np.pi
            closed = next_end.copy()
            closed[0] = -19+chain[0,0]
            flex = angle + (desired-angle)*curl
            side = start[0]*(1-curl)+np.clip((next_end[0]-dst[0])/length,-.12,.12)*curl
            direction = unit(np.array([side,-np.sin(flex),np.cos(flex)]))
            rot = frame(direction)@frame(bone).T
            result += rig[i,j,:,None]*(dst+np.dot(v-chain[j],rot.T)-hand(v))
            dst = dst + direction*length
            phi = target
    # Approximate soft pad compression against the winding envelope. Preserve
    # tangential motion and leave enough clearance for subdivision and interpolation.
    radius = np.linalg.norm(result[:,1:],axis=1)
    minimum = 23.05
    result[:,1:] *= (np.maximum(radius,minimum)/np.maximum(radius,.1))[:,None]
    # The electrical terminal passes just above the abducted thumb.
    result[:,2] -= smooth((result[:,0]-47)/23)*2*np.logaddexp(0.,(result[:,2]+31.5)/2)
    # Smooth the hypothenar and the fold at the root of the thumb after
    # the joint rotations. This only touches soft tissue below the solenoid.
    pad = smooth((v[:,0]-1)/10) * smooth((44-v[:,0])/13) * smooth((69-v[:,2])/19)
    pad *= smooth((v[:,2]-12)/16) * smooth((-result[:,2]-24)/8)
    for _ in range(3):
        mean = np.zeros_like(result)
        np.add.at(mean, edges[:,0], result[edges[:,1]])
        result += (mean/degree[:,None]-result) * (.50 * pad[:,None])
    return result

if __name__ == '__main__':
    for t in np.linspace(0,1,N+1):
        p=pose(t)
        print(round(t,2),p.min(axis=0).round(1),p.max(axis=0).round(1),[p[rig[i,2]>.8].mean(axis=0).round(1).tolist() for i in [0,1,2]])
