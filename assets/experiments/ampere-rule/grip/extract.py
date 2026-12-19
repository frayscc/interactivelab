"""Extract the right hand only from the CC0 MakeHuman basemesh. See SOURCE.md."""
from pathlib import Path
import json, sys
import numpy as np

src=Path(sys.argv[1])
sk=json.loads((src/'skeleton.json').read_text())
weights=json.loads((src/'weights.json').read_text())['weights']
assert sk['license']=='CC0'
vertices, faces=[],[]
body=False
for l in (src/'base.obj').read_text().splitlines():
    if l.startswith('v '): vertices.append(list(map(float,l.split()[1:])))
    if l.startswith('g '): body=l.strip()=='g body'
    if body and l.startswith('f '): faces.append([int(i.split('/')[0])-1 for i in l.split()[1:]])
v=np.array(vertices)
def joint(name,which='head'):
    return v[sk['joints'][sk['bones'][name+'.R'][which]]].mean(axis=0)
def unit(d): return d/np.linalg.norm(d)

origin=joint('wrist')
knuckles=[joint(f'finger{i}-1') for i in range(2,6)]
z=unit(np.mean(knuckles,axis=0)-origin)
y=unit(np.cross(z,knuckles[0]-knuckles[-1]))
basis=np.stack([np.cross(y,z),y,z],axis=1)
def local(x): return np.dot(x-origin,basis)*100
up=local(v)
selection=set(np.where((up[:,2]>-16)&(abs(up[:,0])<110)&(abs(up[:,1])<80))[0])
quads=[l for l in faces if all(i in selection for i in l)]
index=sorted(set(i for l in quads for i in l))
rev={i:k for k,i in enumerate(index)}
ws={}
joints=[]
for i in range(1,6):
    names=[f'finger{i}-{j}' for j in (1,2,3)]
    joints.append(local(np.array([joint(n) for n in names]+[joint(names[2],'tail')])).round(4).tolist())
    for n in names:
        ws[n]=[(rev[k],w) for k,w in weights[n+'.R'] if k in rev]
info=dict(license='CC0-1.0',vertices=up[index].round(4).tolist(),faces=[[rev[i] for i in l] for l in quads],joints=joints,weights=ws)
Path(__file__).with_name('right-hand.json').write_text(json.dumps(info,separators=(',',':'))+'\n')
