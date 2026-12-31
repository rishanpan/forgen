"""Run in Blender 4.3.2 with the unpacked CC0 sources listed in docs/realism.md."""
import bpy, bmesh, sys, zlib, json, base64, math
from pathlib import Path
from mathutils import Vector
src=Path(sys.argv[sys.argv.index("--")+1]).resolve()
out={}

def mesh(obj):
    m=bmesh.new()
    m.from_mesh(obj.data)
    m.transform(obj.matrix_world)
    bmesh.ops.remove_doubles(m,verts=m.verts[:],dist=.00001)
    m.normal_update()
    return m

def seal(m):
    edges=[e for e in m.edges if e.is_boundary]
    if edges:bmesh.ops.holes_fill(m,edges=edges,sides=0)
    bmesh.ops.triangulate(m,faces=m.faces[:])
    bmesh.ops.recalc_face_normals(m,faces=m.faces[:])
    if m.calc_volume(signed=True)<0:bmesh.ops.reverse_faces(m,faces=m.faces[:])
    m.verts.index_update()
    return sum(not e.is_manifold for e in m.edges)

def lod(m,ratio):
    data=bpy.data.meshes.new("surface")
    m.to_mesh(data)
    obj=bpy.data.objects.new("reduction",data)
    bpy.context.collection.objects.link(obj)
    mod=obj.modifiers.new("budget","DECIMATE")
    mod.ratio=ratio
    mod.use_collapse_triangulate=True
    v=mesh(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(obj,do_unlink=True)
    return v

def store(key,m,limit=23000):
    assert not seal(m),key
    if len(m.faces)>limit:m=lod(m,limit/len(m.faces))
    for suffix,ratio in [("L",.164),("M",.52),("H",1)]:
        v=lod(m,ratio) if ratio<1 and len(m.faces)>300 else m.copy()
        errors=seal(v)
        if errors:
            v=m.copy()
            assert not seal(v)
        text=''.join("v %.7f %.7f %.7f\n"%tuple(p.co) for p in v.verts)
        text+=''.join("f %d %d %d\n"%tuple(p.index+1 for p in f.verts) for f in v.faces)
        out[key+suffix]=base64.b64encode(zlib.compress(text.encode(),7)).decode()
        print("CLOSED",key+suffix,len(v.faces),flush=True)

def slice_mesh(m,z,lower):
    m=m.copy()
    bmesh.ops.bisect_plane(m,geom=m.verts[:]+m.edges[:]+m.faces[:],plane_co=(0,0,z),plane_no=(0,0,1),dist=.000001,clear_outer=lower,clear_inner=not lower)
    return m

bpy.ops.wm.read_factory_settings(use_empty=True)
with bpy.data.libraries.load(str(src/'human/human_base_meshes_bundle.blend')) as (a,b):
    b.objects=['GEO-body_'+sex+'_realistic' for sex in ['male','female']]+['GEO-head_sculpting_realistic']
for obj in b.objects:bpy.context.scene.collection.objects.link(obj)
bpy.context.view_layer.update()
for obj in b.objects:
    m=mesh(obj)
    lo,hi=[Vector(map(f,zip(*(p.co for p in m.verts)))) for f in (min,max)]
    if obj.name.startswith("GEO-head"):
        bmesh.ops.translate(m,verts=m.verts[:],vec=Vector((-1.7858,0,-.5143)))
        store("portrait",m)
        continue
    female='female' in obj.name
    key="f" if female else "m"
    center= -1.3401 if female else -2.26435
    height=1.6413 if female else 1.6844
    bmesh.ops.translate(m,verts=m.verts[:],vec=Vector((-center,0,0)))
    # Treat the original pose as a fitting form. Smooth the suit across the
    # chest and hips, add cloth thickness, and gather fabric at cuffs and knees.
    ratio=height/1.6844
    for i in range(12):
        verts=[p for p in m.verts if .62*ratio<p.co.z<1.36*ratio and abs(p.co.x)<.207]
        bmesh.ops.smooth_vert(m,verts=verts,factor=.46,use_axis_x=True,use_axis_y=True,use_axis_z=True)
    m.normal_update()
    for p in m.verts:
        x,y,z=p.co
        t=z/ratio
        if t<1.43:
            thick=.021 if abs(x)<.222 else .016
            if t<.165:thick=.009
            if abs(x)>.27 and t<.89:thick=.003
            if .62<t<.89 and abs(x)<.19:thick=.037
            if .16<t<.6 or (.88<t<1.12 and abs(x)>.24):
                thick+=.0036*math.sin(130*t+23*x+11*y)
            p.co+=p.normal*thick*min(1,(1.43-t)*24)
            if t<.17:p.co.z=max(0,p.co.z)
            if .62<t<1.04 and abs(x)<.2:
                p.co.y=min(p.co.y,-.143*math.sqrt(max(0,1-(x/.208)**2))) if p.co.y<-.026 else p.co.y
    store(key+"boots",slice_mesh(m,.154*ratio,True))
    store(key+"pants",slice_mesh(slice_mesh(m,.154*ratio,False),.935*ratio,True))
    store(key+"coat",slice_mesh(slice_mesh(m,.935*ratio,False),1.426*ratio,True))
    store(key+"head",slice_mesh(m,1.426*ratio,False))
for name,key in [('boulder_01','granite'),('concrete_cat_statue','cat'),('horse_statue_01','horse'),('rock_face_01','cliff')]:
    path=src/'scans'/name/(name+'.gltf')
    bpy.ops.import_scene.gltf(filepath=str(path),merge_vertices=True)
    obj=next(o for o in bpy.context.selected_objects if o.type=="MESH")
    m=mesh(obj)
    lo,hi=[Vector(map(f,zip(*(p.co for p in m.verts)))) for f in (min,max)]
    bmesh.ops.translate(m,verts=m.verts[:],vec=Vector((-(hi.x+lo.x)/2,-(hi.y+lo.y)/2,-lo.z)))
    for v in m.verts:v.co/=hi.z-lo.z
    if key=='cliff':
        # Back the open rock-face scan with a solid skirt.
        faces=bmesh.ops.extrude_face_region(m,geom=m.faces[:])['geom']
        bmesh.ops.translate(m,verts=[v for v in faces if isinstance(v,bmesh.types.BMVert)],vec=(0,.175,-.18))
    if seal(m):
        data=bpy.data.meshes.new("closed")
        m.to_mesh(data)
        solid=bpy.data.objects.new("solid",data)
        bpy.context.collection.objects.link(solid)
        bpy.context.view_layer.objects.active=solid
        data.remesh_voxel_size=.004
        bpy.ops.object.voxel_remesh()
        m=mesh(solid)
    store(key,m,31000)
    if key=="granite":store("scree",m,990)
Path("packages/engine/src/templates/bases.json").write_text(json.dumps(out,indent=1)+"\n")
