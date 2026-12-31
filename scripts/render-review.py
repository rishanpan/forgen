# Offline review harness. Run from the repo root with Blender in background mode.
import bpy,sys,math,os
from mathutils import Vector
from pathlib import Path
def render(file):
 f=Path(file).resolve()
 key=f.stem
 canyon=key=='jets'
 bpy.ops.wm.read_factory_settings(use_empty=True)
 scene=bpy.context.scene
 scene.render.engine='CYCLES'
 scene.cycles.device='CPU'
 scene.cycles.samples=int(os.getenv('SAMPLES','16'))
 scene.cycles.max_bounces=5
 scene.cycles.use_denoising=False
 scene.cycles.sample_clamp_indirect=4
 scene.render.resolution_x=1200
 scene.render.resolution_y=840
 scene.render.resolution_percentage=int(os.getenv('PERCENT','100'))
 scene.view_settings.view_transform='AgX'
 scene.view_settings.look='AgX - Medium High Contrast'
 scene.world=bpy.data.worlds.new("Sunset" if canyon else "Studio")
 scene.world.use_nodes=True
 nt=scene.world.node_tree
 env=nt.nodes.new("ShaderNodeTexEnvironment")
 env.image=bpy.data.images.load(str(Path("apps/web/public/hdri/"+("venice_sunset" if canyon else "studio_small_09")+"_1k.hdr").resolve()))
 bg=nt.nodes['Background']
 nt.links.new(env.outputs[0],bg.inputs[0]);bg.inputs[1].default_value=1.08 if canyon else .52
 if canyon:
  sky=nt.nodes.new("ShaderNodeTexSky")
  sky.sky_type='NISHITA';sky.sun_elevation=.079;sky.sun_rotation=.068;sky.sun_size=.042
  sky.dust_density=4.8;sky.air_density=1.25;sky.sun_intensity=.041
  nt.links.new(sky.outputs[0],bg.inputs[0]);bg.inputs[1].default_value=.215
  scene.use_nodes=True
  ct=scene.node_tree
  glow=ct.nodes.new('CompositorNodeGlare');glow.glare_type='FOG_GLOW';glow.quality='HIGH';glow.threshold=1.4
  ct.links.new(ct.nodes['Render Layers'].outputs['Image'],glow.inputs['Image'])
  ct.links.new(glow.outputs[0],ct.nodes['Composite'].inputs[0])
 bpy.ops.import_scene.gltf(filepath=str(f),merge_vertices=False)
 verts=[obj.matrix_world@Vector(c) for obj in scene.objects if obj.type=='MESH' for c in obj.bound_box]
 low=Vector(map(min,zip(*verts)));high=Vector(map(max,zip(*verts)))
 mid=(low+high)/2
 span=max(high-low)
 def look(obj,at):obj.rotation_euler=(at-obj.location).to_track_quat('-Z','Y').to_euler()
 def area(delta,watts,width,colour):
  bpy.ops.object.light_add(type='AREA',location=mid+span*Vector(delta));l=bpy.context.object
  l.data.energy=watts*span**2;l.data.shape='RECTANGLE';l.data.size=span*width;l.data.size_y=.32*span;l.data.color=colour;look(l,mid)
 if not canyon:
  bpy.ops.mesh.primitive_plane_add(size=span*300,location=(0,0,low.z-.0002*span))
  ground=bpy.data.materials.new("Seamless");ground.diffuse_color=(.209,.22,.229,1);ground.roughness=.52
  bpy.context.object.data.materials.append(ground)
  area((.6,-.85,1.53),45,1.18,(1,.921,.838))
  area((-.75,.56,1.2),64,1.6,(.815,.901,1))
  area((1.09,.88,.61),27,1.2,(1,.812,.617))
 else:
  bpy.ops.object.light_add(type='SUN')
  sun=bpy.context.object;sun.data.energy=5;sun.data.angle=.065;sun.data.color=(1,.55,.252);sun.rotation_euler=(math.radians(69),-.3,.28)
  area((0,0,.17),1.5,.54,(1,.756,.546))
  for a in bpy.data.materials:
   if "water" in a.name.lower():
    nt=a.node_tree; bs=nt.nodes.get("Principled BSDF")
    if bs:
     tex=nt.nodes.new("ShaderNodeTexNoise");tex.inputs['Scale'].default_value=260
     bump=nt.nodes.new("ShaderNodeBump");bump.inputs['Strength'].default_value=.19;bump.inputs['Distance'].default_value=.08
     nt.links.new(tex.outputs[0],bump.inputs['Height']);nt.links.new(bump.outputs[0],bs.inputs['Normal'])
 bpy.ops.object.camera_add()
 cam=bpy.context.object;scene.camera=cam
 cam.data.clip_start=span*.0005;cam.data.clip_end=span*350
 if canyon:
  cam.location=(10,-28,11.6);look(cam,Vector((0,6,9.2)));cam.data.lens=33
 else:
  cars=key in ('corvette','vehicle','pickup','sedan','suv','midship')
  direction=Vector((1.28,-1.64,.61) if cars else (.78,-1.75,1.06) if key not in ['characters','nature','mechanical'] else (.57,-1.8,.61) if key!='mechanical' else (1.1,-1.7,1.84)).normalized()
  cam.location=mid+direction*span;look(cam,mid)
  cam.data.lens=56
  rel=[cam.rotation_euler.to_matrix().transposed()@(v-mid) for v in verts]
  dist=max(v.z+max(abs(v.x),abs(v.y)*1200/840)*3.78 for v in rel)
  cam.location=mid+direction*dist
 scene.render.filepath=str(f.with_suffix('.png'))
 bpy.ops.render.render(write_still=True)
for file in sys.argv[sys.argv.index('--')+1:]:
 try:render(file)
 except Exception:
  import traceback
  traceback.print_exc()
