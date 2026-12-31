import * as T from "three";

// Draw only rigid meshes whose local-to-world transform changed. The depth
// comparison in the composite rejects moving fragments hidden by static meshes.
export class RigidVelocity {
  private previous = new WeakMap<T.Mesh, T.Matrix4>();
  private scratch = new T.Scene();
  private proxies: T.Mesh[] = [];
  private target = new T.WebGLRenderTarget(1, 1, {
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
    type: T.HalfFloatType,
  });
  private size = new T.Vector2();
  private material = new T.ShaderMaterial({
    uniforms: { oldWorld: { value: new T.Matrix4() } },
    vertexShader: `
      uniform mat4 oldWorld;
      varying vec4 fromClip, toClip;
      void main(){
        vec4 local = vec4(position,1.);
        fromClip=projectionMatrix*viewMatrix*oldWorld*local;
        toClip=projectionMatrix*modelViewMatrix*local;
        gl_Position=toClip;
      }`,
    fragmentShader: `
      varying vec4 fromClip, toClip;
      void main(){
        vec2 delta=.5*(toClip.xy/toClip.w-fromClip.xy/max(fromClip.w,.0001));
        gl_FragColor=vec4(delta,gl_FragCoord.z,1.);
      }`,
  });
  sample(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.Camera) {
    scene.updateMatrixWorld();
    let count = 0;
    scene.traverseVisible((mesh) => {
      if (
        !(mesh instanceof T.Mesh) ||
        mesh instanceof T.InstancedMesh ||
        mesh instanceof T.SkinnedMesh
      )
        return;
      const last = this.previous.get(mesh);
      if (!last) {
        this.previous.set(mesh, mesh.matrixWorld.clone());
        return;
      }
      if (last.equals(mesh.matrixWorld)) return;
      let proxy = this.proxies[count++];
      if (!proxy) {
        proxy = new T.Mesh(mesh.geometry, this.material);
        proxy.matrixAutoUpdate = false;
        proxy.userData.previous = new T.Matrix4();
        proxy.onBeforeRender = () => {
          this.material.uniforms.oldWorld.value.copy(proxy.userData.previous);
          this.material.uniformsNeedUpdate = true;
        };
        this.proxies.push(proxy);
      }
      proxy.geometry = mesh.geometry;
      proxy.userData.previous.copy(last);
      proxy.matrix.copy(mesh.matrixWorld);
      last.copy(mesh.matrixWorld);
      this.scratch.add(proxy);
    });
    if (!count) return null;
    renderer.getDrawingBufferSize(this.size);
    this.target.setSize(this.size.x, this.size.y);
    const target = renderer.getRenderTarget(),
      color = renderer.getClearColor(new T.Color()),
      alpha = renderer.getClearAlpha();
    try {
      renderer.setRenderTarget(this.target);
      renderer.setClearColor(0, 0);
      renderer.clear();
      renderer.render(this.scratch, camera);
      return this.target.texture;
    } finally {
      renderer.setRenderTarget(target);
      renderer.setClearColor(color, alpha);
      this.scratch.clear();
    }
  }
  dispose() {
    this.target.dispose();
    this.material.dispose();
    this.proxies = [];
  }
}
