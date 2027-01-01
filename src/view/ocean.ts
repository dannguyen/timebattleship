import * as THREE from 'three';
import type { Wind } from '../sim/ship';

/** [angle from wind, amplitude, wavelength]. Evaluated in both JS (ship motion) and GLSL (surface). */
const WAVES = [
  [0.0, 0.62, 92],
  [0.55, 0.38, 57],
  [-0.7, 0.26, 38],
  [0.25, 0.14, 24],
] as const;

const SIZE = 2600;
const CELLS = 300;

export class Ocean {
  readonly mesh: THREE.Mesh;
  private uniforms = {
    uTime: { value: 0 },
    uWaves: { value: WAVES.map(() => new THREE.Vector4()) },
    uWindDir: { value: new THREE.Vector2(0, 1) },
  };
  private time = 0;
  private windAngle: number | null = null;

  constructor() {
    const geo = new THREE.PlaneGeometry(SIZE, SIZE, CELLS, CELLS).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0 });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.uniforms);
      const common = /* glsl */ `
        uniform float uTime;
        uniform vec4 uWaves[${WAVES.length}];
        varying vec3 vSea;
      `;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${common}`).replace(
        '#include <begin_vertex>',
        /* glsl */ `
        vec3 transformed = position;
        vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
        for (int i = 0; i < ${WAVES.length}; i++) {
          vec4 w = uWaves[i];
          transformed.y += w.z * sin(dot(wp.xz, w.xy) - w.w);
        }
        vSea = vec3(wp.x, transformed.y, wp.z);`,
      );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
          ${common}
          uniform vec2 uWindDir;
          float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
          float vnoise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
          }
          // Wind-stretched chop, moving downwind.
          float chop(vec2 p) {
            vec2 w = uWindDir;
            vec2 q = vec2(dot(p, w) - uTime * 2.2, dot(p, vec2(-w.y, w.x)) * 0.42);
            float a = vnoise(q * 0.16) * 1.1 + vnoise(q * 0.37 + 7.1 + uTime * 0.12) * 0.6;
            return a + vnoise(q * 0.9 - uTime * 0.25) * 0.26;
          }`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
          vec2 slope = vec2(0.0);
          for (int i = 0; i < ${WAVES.length}; i++) {
            vec4 w = uWaves[i];
            slope += w.xy * w.z * cos(dot(vSea.xz, w.xy) - w.w);
          }
          float e = 0.7;
          float c0 = chop(vSea.xz);
          vec2 fine = vec2(chop(vSea.xz + vec2(e, 0.0)) - c0, chop(vSea.xz + vec2(0.0, e)) - c0) / e;
          slope = slope * 1.6 + fine * 0.6;
          normal = normalize((viewMatrix * vec4(normalize(vec3(-slope.x, 1.0, -slope.y)), 0.0)).xyz);`,
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          float ch = chop(vSea.xz);
          float lift = smoothstep(-1.2, 1.3, vSea.y);
          vec3 deep = vec3(0.012, 0.062, 0.088);
          vec3 shoal = vec3(0.038, 0.170, 0.190);
          float patches = vnoise(vSea.xz * 0.006 + uTime * 0.004);
          vec3 sea = mix(deep, shoal, lift * 0.55 + ch * 0.16 + patches * 0.22);
          // Whitecaps break on the crests.
          float cap = smoothstep(1.46, 1.95, ch + vSea.y * 0.26) * smoothstep(0.25, 0.8, vnoise(mat2(0.8, 0.6, -0.6, 0.8) * vSea.xz * 0.45) * 0.6 + vnoise(mat2(0.6, -0.8, 0.8, 0.6) * vSea.xz * 1.3) * 0.4);
          sea = mix(sea, vec3(0.72, 0.80, 0.80), cap * 0.6);
          diffuseColor.rgb = sea;`,
        );
    };
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  /** `spread` stretches the sheet of water when the camera stands far off. */
  update(dt: number, wind: Wind, focus: THREE.Vector3, spread = 1) {
    this.time += dt;
    this.uniforms.uTime.value = this.time;
    // The swell keeps the direction it started with; only the chop follows wind shifts.
    const to = wind.from + Math.PI;
    this.windAngle ??= to;
    this.uniforms.uWindDir.value.set(Math.sin(to), -Math.cos(to));
    WAVES.forEach(([turn, amp, len], i) => {
      const k = (Math.PI * 2) / len;
      const a = this.windAngle! + turn;
      this.uniforms.uWaves.value[i].set(Math.sin(a) * k, -Math.cos(a) * k, amp, Math.sqrt(9.8 * k) * this.time);
    });
    this.place(focus, spread);
  }

  /** Lays the sheet of water under whatever a camera is looking at. */
  place(focus: THREE.Vector3, spread = 1) {
    const k = Math.ceil(spread * 4) / 4;
    this.mesh.scale.set(k, 1, k);
    const cell = (SIZE / CELLS) * k;
    this.mesh.position.set(Math.round(focus.x / cell) * cell, 0, Math.round(focus.z / cell) * cell);
  }

  reset() {
    this.windAngle = null;
  }

  height(x: number, z: number): number {
    let y = 0;
    for (const w of this.uniforms.uWaves.value) y += w.z * Math.sin(x * w.x + z * w.y - w.w);
    return y;
  }
}
