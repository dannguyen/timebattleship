import * as THREE from 'three';

/*
 * Ships mirrored in the sea, for a camera near the water. The scene is drawn again
 * from under the surface, as in the realistic water lab in github.com/dxu/wobble-fx
 * (MIT; see NOTICE).
 */
export class Mirror {
  readonly uniforms = { uMirror: { value: null as THREE.Texture | null }, uMirrorVP: { value: new THREE.Matrix4() } };
  private target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
  private cam = new THREE.PerspectiveCamera();

  constructor() {
    this.uniforms.uMirror.value = this.target.texture;
  }

  resize(w: number, h: number) {
    this.target.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
  }

  /** Draws everything but what is in `hide`. */
  draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, hide: THREE.Object3D[]) {
    const m = this.cam;
    camera.updateMatrixWorld();
    m.copy(camera, false);
    m.position.y *= -1;
    m.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    m.up.y *= -1;
    const f = camera.getWorldDirection(new THREE.Vector3());
    f.y *= -1;
    m.lookAt(m.position.clone().add(f));
    m.updateMatrixWorld();
    this.uniforms.uMirrorVP.value.multiplyMatrices(m.projectionMatrix, m.matrixWorldInverse);
    // Tilts the near plane to lie along the sea, so that nothing under water is seen.
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.4).applyMatrix4(m.matrixWorldInverse);
    const p = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const e = m.projectionMatrix.elements;
    const q = new THREE.Vector4(Math.sign(p.x) / e[0], Math.sign(p.y) / e[5], -1, (1 + e[10]) / e[14]);
    p.multiplyScalar(2 / p.dot(q));
    [e[2], e[6], e[10], e[14]] = [p.x, p.y, p.z + 1, p.w];

    const shown = hide.filter((o) => o.visible);
    for (const o of shown) o.visible = false;
    const { background } = scene;
    const shadows = renderer.shadowMap.autoUpdate;
    scene.background = null;
    // Last frame's shadows will do.
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0, 0);
    renderer.render(scene, m);
    renderer.shadowMap.autoUpdate = shadows;
    scene.background = background;
    for (const o of shown) o.visible = true;
  }
}
