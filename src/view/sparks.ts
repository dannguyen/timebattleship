import * as THREE from 'three';

/*
 * Burning fragments. Each is white hot, then yellow, then a dull ember, and drawn as
 * the path it has just flown. Nothing is simulated: the shader works out the place from
 * the time since it was thrown. The formula is from the fireworks lab in
 * github.com/dxu/wobble-fx (MIT; see NOTICE).
 */
export class Sparks {
  readonly mesh: THREE.Mesh;
  private next = 0;
  private now = { value: 0 };
  private from: THREE.InstancedBufferAttribute;
  private go: THREE.InstancedBufferAttribute;
  private look: THREE.InstancedBufferAttribute;

  constructor(private capacity: number) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const attr = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(capacity * n), n).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFrom', (this.from = attr(4)));
    geo.setAttribute('aGo', (this.go = attr(4)));
    geo.setAttribute('aLook', (this.look = attr(2)));
    geo.instanceCount = capacity;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uNow: this.now },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aFrom, aGo; attribute vec2 aLook;
        uniform float uNow;
        varying vec2 vUv; varying float vAge;
        vec3 at(float t) {
          float speed = length(aGo.xyz), carry = aLook.y;
          float flown = carry * log(1.0 + speed * t / carry);
          float fallen = carry * log(cosh(t * sqrt(0.6 * 9.81 / carry)));
          return aFrom.xyz + aGo.xyz / max(speed, 0.01) * flown - vec3(0.0, fallen, 0.0);
        }
        void main() {
          float t = uNow - aFrom.w;
          vAge = t / max(aGo.w, 0.001);
          vUv = position.xy;
          if (t < 0.0 || vAge >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          vec4 head = viewMatrix * vec4(at(t), 1.0), tail = viewMatrix * vec4(at(max(0.0, t - 0.07)), 1.0);
          vec2 way = head.xy - tail.xy;
          way = length(way) > 0.001 ? normalize(way) : vec2(0.0, 1.0);
          // Never thinner than a pixel or so, however far off.
          float wide = max(aLook.x * (1.0 - vAge * 0.6), -head.z * 0.0011 / projectionMatrix[1][1] * 2.0);
          vec4 p = mix(tail, head, position.y);
          p.xy += vec2(-way.y, way.x) * position.x * wide + way * (position.y * 2.0 - 1.0) * wide;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; varying float vAge;
        void main() {
          vec3 c = mix(vec3(9.0, 6.4, 3.4), vec3(6.0, 2.2, 0.35), smoothstep(0.0, 0.3, vAge));
          c = mix(c, vec3(1.3, 0.16, 0.02), smoothstep(0.35, 0.95, vAge));
          float a = (1.0 - vUv.x * vUv.x) * smoothstep(0.0, 0.8, vUv.y) * (1.0 - smoothstep(0.8, 1.0, vAge));
          gl_FragColor = vec4(c * a, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  /** `carry` is how far one flies before the air has taken most of its speed. */
  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, carry: number) {
    const i = this.next;
    this.next = (i + 1) % this.capacity;
    this.from.setXYZW(i, x, y, z, this.now.value);
    this.go.setXYZW(i, vx, vy, vz, life);
    this.look.setXY(i, size, carry);
    for (const a of [this.from, this.go, this.look]) a.needsUpdate = true;
  }

  /** A ball of them, or with a direction, a spray that way. */
  burst(x: number, y: number, z: number, n: number, speed: number, life: number, size: number, way?: { x: number; y: number; z: number }) {
    const r = Math.random;
    for (let i = 0; i < n; i++) {
      const u = r() * 2 - 1;
      const a = r() * Math.PI * 2;
      const w = Math.sqrt(1 - u * u);
      let [dx, dy, dz] = [Math.cos(a) * w, way ? u : Math.abs(u) * 1.1, Math.sin(a) * w];
      if (way) [dx, dy, dz] = [way.x + dx * 0.55, way.y + dy * 0.55, way.z + dz * 0.55];
      const v = speed * (0.35 + 0.65 * r());
      this.add(x, y, z, dx * v, dy * v, dz * v, life * (0.4 + 0.6 * r()), size * (0.6 + 0.6 * r()), speed * 0.45);
    }
  }

  clear() {
    this.go.array.fill(0);
    this.go.needsUpdate = true;
  }

  update(dt: number) {
    this.now.value += dt;
  }
}
