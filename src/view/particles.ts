import * as THREE from 'three';
import { LAMPS, lampUniforms } from './lamps';
import { UNTONE } from './picture';

/** Towards the sun. */
export const SUN = new THREE.Vector3(-420, 520, -260).normalize();

export interface Puff {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  /** Per-second rate at which velocity settles to the wind (or to rest). */
  drag?: number;
  windage?: number;
  gravity?: number;
  life: number;
  size: number;
  grow: number;
  alpha: number;
  color: [number, number, number];
  /** Share of life spent fading in. */
  fadeIn?: number;
}

interface Options {
  capacity: number;
  flat?: boolean;
  /** Water: light comes through it, so its far side is never dark. */
  clear?: boolean;
  additive?: boolean;
  /** 0 = hard dots, 1 = ragged smoke. */
  ragged: number;
  order: number;
}

/** A ring buffer of camera-facing or water-flat puffs, drawn in one call. */
export class Particles {
  readonly mesh: THREE.Mesh;
  private data: (Required<Puff> & { age: number })[] = [];
  private next = 0;
  private pos: THREE.InstancedBufferAttribute;
  private col: THREE.InstancedBufferAttribute;
  private shape: THREE.InstancedBufferAttribute;
  private geo: THREE.InstancedBufferGeometry;
  private seeds: Float32Array;
  /** How thick it looks close to, and how far off it reaches full strength. */
  readonly veil = { value: new THREE.Vector2(1, 8) };

  constructor(private opts: Options) {
    const n = opts.capacity;
    const quad = new THREE.PlaneGeometry(2, 2);
    const geo = (this.geo = new THREE.InstancedBufferGeometry());
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    const attr = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage);
    this.pos = attr(3);
    this.col = attr(4);
    this.shape = attr(2);
    this.seeds = Float32Array.from({ length: n }, () => Math.random() * 6.28);
    geo.setAttribute('aPos', this.pos);
    geo.setAttribute('aCol', this.col);
    geo.setAttribute('aShape', this.shape);
    geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uVeil: this.veil, uSun: { value: SUN }, ...lampUniforms },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aPos; attribute vec4 aCol; attribute vec2 aShape;
        uniform vec2 uVeil;
        varying vec2 vUv; varying vec4 vCol; varying float vSeed; varying vec2 vTurned; varying vec3 vLamp; varying vec3 vSun;
        uniform vec3 uSun;
        ${LAMPS}
        void main() {
          vLamp = lampsAt(aPos); vSun = (viewMatrix * vec4(uSun, 0.0)).xyz;
          vCol = aCol; vSeed = aShape.y;
          float c = cos(aShape.y), s = sin(aShape.y);
          vec2 q = mat2(c, s, -s, c) * position.xy * aShape.x;
          vUv = position.xy; vTurned = mat2(c, s, -s, c) * position.xy;
          ${
            opts.flat
              ? 'gl_Position = projectionMatrix * viewMatrix * vec4(aPos + vec3(q.x, 0.0, q.y), 1.0);'
              : 'vec4 mv = viewMatrix * vec4(aPos, 1.0); vCol.a *= uVeil.x * smoothstep(0.5, uVeil.y, -mv.z); gl_Position = projectionMatrix * (mv + vec4(q, 0.0, 0.0));'
          }
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; varying vec4 vCol; varying float vSeed; varying vec2 vTurned; varying vec3 vLamp; varying vec3 vSun;
        ${UNTONE}
        float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
        }
        void main() {
          float r = length(vUv);
          float n = noise(vUv * 2.2 + vSeed * 9.0) * 0.65 + noise(vUv * 5.0 + vSeed * 4.0) * 0.35;
          float edge = 1.0 - smoothstep(0.25, 1.0, r + (n - 0.5) * ${opts.ragged.toFixed(2)});
          float a = vCol.a * edge;
          if (a < 0.004) discard;
          vec3 c = vCol.rgb * (1.0 + (n - 0.5) * ${(opts.ragged * 0.35).toFixed(2)});
          ${
            opts.additive
              ? // Hotter than white in the middle, so that it glows.
                'c *= 1.0 + 1.5 * edge * edge;'
              : opts.flat
                ? 'c = untone(c) + min(vLamp * c * 0.06, vec3(0.8));'
                : `// A ball of it, lumpy, with a bright side and a dark one.
          vec3 n3 = normalize(vec3(vTurned + (n - 0.5) * 1.6, sqrt(max(0.0, 1.0 - r * r)) + 0.25));
          float lit = dot(n3, vSun) * 0.5 + 0.5;
          c = untone(c * mix(${opts.clear ? '0.84' : '0.42'}, 1.06, smoothstep(0.15, 0.95, lit))) + min(vLamp * (c * 0.07 + 0.01), vec3(1.1, 0.75, 0.42));`
          }
          gl_FragColor = vec4(c, a);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = opts.order;
  }

  add(p: Puff) {
    const full = { vx: 0, vy: 0, vz: 0, drag: 0, windage: 0, gravity: 0, fadeIn: 0.05, ...p, age: 0 };
    if (this.data.length < this.opts.capacity) this.data.push(full);
    else {
      this.data[this.next] = full;
      this.next = (this.next + 1) % this.opts.capacity;
    }
  }

  clear() {
    this.data = [];
    this.next = 0;
    this.geo.instanceCount = 0;
  }

  update(dt: number, windX: number, windZ: number) {
    let n = 0;
    const pos = this.pos.array as Float32Array;
    const col = this.col.array as Float32Array;
    const shape = this.shape.array as Float32Array;
    for (let i = 0; i < this.data.length; i++) {
      const p = this.data[i];
      if (p.age >= p.life) continue;
      p.age += dt;
      const k = 1 - Math.exp(-p.drag * dt);
      p.vx += (windX * p.windage - p.vx) * k;
      p.vz += (windZ * p.windage - p.vz) * k;
      p.vy += (p.gravity ? 0 : -p.vy) * k - p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const t = Math.min(1, p.age / p.life);
      const fade = t < p.fadeIn ? t / p.fadeIn : 1 - (t - p.fadeIn) / (1 - p.fadeIn);
      pos[n * 3] = p.x;
      pos[n * 3 + 1] = p.y;
      pos[n * 3 + 2] = p.z;
      col[n * 4] = p.color[0];
      col[n * 4 + 1] = p.color[1];
      col[n * 4 + 2] = p.color[2];
      col[n * 4 + 3] = p.alpha * fade;
      shape[n * 2] = p.size + p.grow * (1 - (1 - t) * (1 - t));
      shape[n * 2 + 1] = this.seeds[i];
      n++;
    }
    this.geo.instanceCount = n;
    for (const a of [this.pos, this.col, this.shape]) a.needsUpdate = true;
  }
}
