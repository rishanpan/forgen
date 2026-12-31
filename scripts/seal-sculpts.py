"""Unify overlapping scan shells and the garment seams. Run after prepare-sculpts.py."""
from pathlib import Path
import zlib,base64,io,json
import numpy as np
from scipy import ndimage as ndi
from skimage.measure import marching_cubes
from fast_simplification import simplify
import trimesh
path=Path('packages/engine/src/templates/bases.json')
data=json.loads(path.read_text())
def read(s):
    return trimesh.load(io.BytesIO(zlib.decompress(base64.b64decode(s))),file_type='obj',process=False)
def voxel(m,n):
    unit=max(m.extents)/n
    offset=m.bounds[0]-np.array([5.321,5.239,5.116])*unit
    shape=np.ceil(m.extents/unit).astype(int)+12
    # Accumulate oriented ray crossings, so nested shells become solid.
    a=np.zeros(tuple(shape),np.int16)
    pts=(m.vertices-offset)/unit
    triangles=pts[m.faces]
    for start in range(0,len(triangles),128):
        t=triangles[start:start+128]
        low=np.ceil(t[:,:,:2].min(axis=1)).astype(int)
        lengths=np.floor(t[:,:,:2].max(axis=1)).astype(int)+1-low
        counts=lengths[:,0]*lengths[:,1]
        ids=np.repeat(np.arange(len(t)),counts)
        p=np.arange(len(ids))-np.repeat(np.cumsum(counts)-counts,counts)
        x=low[ids,0]+p%lengths[ids,0]
        y=low[ids,1]+p//lengths[ids,0]
        v=t[ids,0];u=t[ids,1]-v;w=t[ids,2]-v
        det=u[:,0]*w[:,1]-u[:,1]*w[:,0]
        with np.errstate(invalid='ignore',divide='ignore'):
            b=((x-v[:,0])*w[:,1]-(y-v[:,1])*w[:,0])/det
            c=((y-v[:,1])*u[:,0]-(x-v[:,0])*u[:,1])/det
            good=(b>=0)&(c>=0)&(b+c<=1)
        z=np.ceil(v[good,2]+b[good]*u[good,2]+c[good]*w[good,2]).astype(int)
        np.add.at(a,(x[good],y[good],z),np.sign(det[good]).astype(int))
    vol=ndi.binary_closing(np.cumsum(a,axis=2,dtype=np.int16)!=0,iterations=2)
    vol=ndi.binary_fill_holes(vol)
    groups,count=ndi.label(vol)
    sizes=np.bincount(groups.ravel());sizes[0]=0
    vol=(sizes[groups]>sizes.max()*.018)
    field=ndi.gaussian_filter(vol.astype(np.float32),1.22)
    v,f,_,_=marching_cubes(field,.5,allow_degenerate=False)
    return (v*unit+offset).astype(np.float64),f.copy()
for key in ['mboots','mpants','mcoat','mhead','fboots','fpants','fcoat','fhead','portrait','horse','cliff']:
    source=read(data[key+'H'])
    vertices,faces=voxel(source,170 if key not in ('horse','portrait') else 220)
    for level,r in [('L',.17),('M',.58),('H',1.12)]:
        v,f=simplify(vertices,faces,target_count=int(len(source.faces)*r))
        mesh=trimesh.Trimesh(v,f)
        mesh.fix_normals(multibody=True)
        if not mesh.is_watertight:
            from manifold3d import Manifold, Mesh
            model=Manifold(Mesh(vertices.astype("float32"),faces.astype("uint32")))
            if model.volume()<0:
                model=Manifold(Mesh(vertices.astype("float32"),faces[:,::-1].copy().astype("uint32")))
            reduced=model.simplify(float(source.extents.max()*.0016/r**.74)).to_mesh()
            mesh=trimesh.Trimesh(reduced.vert_properties[:,:3],reduced.tri_verts,process=False)
            mesh.fix_normals(multibody=True)
            print('reduce',key, level,len(mesh.faces),flush=True)
        if not mesh.is_watertight or mesh.volume<=0:
            raise ValueError(f"Could not close {key} at level {level}")
        data[key+level]=base64.b64encode(zlib.compress(mesh.export(file_type='obj',digits=7,include_normals=False).encode(),7)).decode()
    print(key,len(mesh.faces),flush=True)
path.write_text(json.dumps(data,indent=1)+'\n')
