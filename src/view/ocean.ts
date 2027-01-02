import * as THREE from 'three';
import { clamp } from '../sim/math';
import type { Ship, Wind } from '../sim/ship';
import { SUN } from './particles';
import { NOISE } from './surface';

/** [angle from wind, amplitude, wavelength]. Evaluated in both JS (ship motion) and GLSL (surface). */
const WAVES = [
  // Trains of nearly the same length drift in and out of step, so the swell comes in sets with quiet water between.
  [0.05, 0.62, 118],
  [-0.24, 0.5, 97],
  [0.52, 0.46, 71],
  [-0.68, 0.34, 53],
  [0.31, 0.27, 41],
  [-0.1, 0.2, 31],
  [0.95, 0.11, 23],
  [-0.42, 0.11, 17],
  [0.75, 0.07, 11],
] as const;

/** The sheet seen from above is too coarse to carry any waves after these. */
const LONG = 6;
const WAKES = 16;
const RINGS = 24;

/* Peaked crests and long flat troughs, as real seas have, about a mean of zero. */
const MEAN = 0.4658;
const PEAK = 2.1;
/** Slow bends in the sea, so crests curve and end instead of running ruler-straight: [x, z wavenumbers, metres moved in x, z]. */
const BENDS = [
  [0.0093, 0.0061, 11, -7],
  [-0.0047, 0.0112, 8, 12],
  [0.0171, -0.0138, 4, 5],
] as const;
const swell = (phase: number) => PEAK * (Math.exp(Math.sin(phase) - 1) - MEAN);

const WATER = /* glsl */ `
  uniform float uTime;
  uniform float uLow;
  uniform vec4 uWaves[${WAVES.length}];
  // Each ship: where she is, her heading and half length; then way on, half beam, how hard she is turning.
  uniform vec4 uShips[${WAKES}];
  uniform vec4 uWay[${WAKES}];
  uniform int uShipCount;
  // Each splash: where, how long ago, how big.
  uniform vec4 uRings[${RINGS}];
  varying float vCalm;
  varying vec3 vSea;

  vec2 bent(vec2 p) {
    return p${BENDS.map(([x, z, a, b]) => ` + vec2(${a.toFixed(1)}, ${b.toFixed(1)}) * sin(dot(p, vec2(${x}, ${z})))`).join('')};
  }

  // Height of the water thrown up by ships and shot, and how much foam lies on it.
  vec2 stir(vec2 p) {
    vec2 r = vec2(0.0);
    for (int i = 0; i < ${WAKES}; i++) {
      if (i >= uShipCount) break;
      vec4 a = uShips[i], b = uWay[i];
      vec2 d = p - a.xy;
      float reach = a.w * 6.5 + 20.0;
      if (dot(d, d) > reach * reach) continue;
      vec2 fw = vec2(sin(a.z), -cos(a.z));
      float f = dot(d, fw), s = dot(d, vec2(-fw.y, fw.x));
      float aft = max(0.0, -f);
      // In a turn the wake curves away behind her.
      s -= b.z * 0.5 * aft * aft;
      float k = b.x, as = abs(s), back = a.w - f;
      float t = clamp(f / a.w, -1.0, 1.0);
      float hull = b.y * pow(max(0.0, 1.0 - pow(abs(t), 3.0)), 0.6);
      float off = as - hull;
      if (back > 0.0) {
        float line = b.y * 0.4 + back * 0.33, w = 1.3 + back * 0.05;
        float q = (as - line) / w;
        float fade = exp(-back / (a.w * 2.3)) * smoothstep(0.0, 4.0, back);
        r.x += k * fade * (1.25 * exp(-q * q) - 0.6 * exp(-(q + 1.7) * (q + 1.7)));
        r.x += k * fade * 0.3 * cos(back * 0.3) * (1.0 - smoothstep(line * 0.5, line, as)) * smoothstep(0.0, 2.0, off);
        r.y += k * 1.15 * exp(-q * q * 1.4) * exp(-back / (a.w * 0.9)) * smoothstep(0.0, 6.0, back);
      }
      // Water working along her side.
      r.y += exp(-max(off, 0.0) * 0.9 - max(abs(f) - a.w + 1.0, 0.0) * 1.2) * (0.4 + 0.6 * k);
      float x = aft - a.w * 0.9;
      if (x > 0.0) {
        float wide = b.y * 0.75 + x * 0.05;
        r.y += k * 1.15 * (1.0 - smoothstep(wide * 0.45, wide, as)) * exp(-x / (a.w * 2.6)) * smoothstep(0.0, 3.0, x);
      }
    }
    for (int i = 0; i < ${RINGS}; i++) {
      vec4 g = uRings[i];
      if (g.z > 5.0) continue;
      float d = distance(p, g.xy), R = 1.5 * g.w + g.z * 6.0;
      if (d > R + 8.0) continue;
      float q = (d - R) / (1.0 + g.z * 0.5);
      float old = exp(-g.z * 0.85);
      r.x += g.w * 0.26 * old * cos(q * 2.4) * exp(-q * q * 0.6);
      r.y += min(1.0, g.w) * old * ((1.0 - smoothstep(R * 0.2, R * 0.75, d)) + 0.5 * exp(-q * q));
    }
    return r;
  }
`;

const SIZE = 2600;
const CELLS = 300;

export class Ocean {
  readonly mesh: THREE.Mesh;
  /** The same water for a camera near the surface: fine underfoot, and out to the horizon. */
  readonly near: THREE.Mesh;
  private uniforms = {
    uTime: { value: 0 },
    uWaves: { value: WAVES.map(() => new THREE.Vector4()) },
    uWindDir: { value: new THREE.Vector2(0, 1) },
    uLow: { value: 0 },
    uShips: { value: Array.from({ length: WAKES }, () => new THREE.Vector4()) },
    uWay: { value: Array.from({ length: WAKES }, () => new THREE.Vector4()) },
    uShipCount: { value: 0 },
    uRings: { value: Array.from({ length: RINGS }, () => new THREE.Vector4(0, 0, 99, 0)) },
    uSun: { value: SUN },
  };
  private nextRing = 0;
  private time = 0;
  private windAngle: number | null = null;

  constructor(mirror: Record<string, THREE.IUniform>) {
    const geo = new THREE.PlaneGeometry(SIZE, SIZE, CELLS, CELLS).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0 });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.uniforms, mirror);
      const common = WATER;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${common}`).replace(
        '#include <begin_vertex>',
        /* glsl */ `
        vec3 transformed = position;
        vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
        // Far off, the sheet is too coarse to carry the swell.
        vCalm = mix(1.0, 1.0 - smoothstep(250.0, 900.0, length(position.xz)), uLow);
        vec2 bp = bent(wp.xz);
        for (int i = 0; i < ${WAVES.length}; i++) {
          vec4 w = uWaves[i];
          // Short seas only where the sheet is fine enough to show them.
          float carry = i < ${LONG} ? vCalm : uLow * (1.0 - smoothstep(50.0, 130.0, length(position.xz)));
          transformed.y += carry * w.z * ${PEAK} * (exp(sin(dot(bp, w.xy) - w.w) - 1.0) - ${MEAN});
        }
        if (uLow > 0.5) transformed.y += stir(wp.xz).x * (1.0 - smoothstep(60.0, 160.0, length(position.xz)));
        vSea = vec3(wp.x, transformed.y, wp.z);`,
      );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
          ${common}
          uniform vec2 uWindDir;
          uniform vec3 uSun;
          uniform sampler2D uMirror;
          uniform mat4 uMirrorVP;
          ${NOISE}
          const mat2 TURN = mat2(0.80, 0.60, -0.60, 0.80);
          // Into the wind's own frame: x downwind, y across it.
          vec2 alongWind(vec2 p) { return vec2(dot(p, uWindDir), dot(p, vec2(-uWindDir.y, uWindDir.x))); }
          // How hard it's blowing just here. Gusts run downwind in ragged patches from fifty metres to half a mile.
          float gusting(vec2 p) {
            vec2 q = alongWind(p) - vec2(uTime * 6.0, 0.0);
            vec2 bendy = vec2(vnoise(q * 0.0051 + 3.7), vnoise(q * 0.0047 + 11.3)) - 0.5;
            q += bendy * 190.0;
            float g = vnoise(q * vec2(0.0024, 0.0042)) * 0.5 + vnoise(TURN * q * vec2(0.0083, 0.0110) + 5.0) * 0.31 + vnoise(q * 0.027 + uTime * 0.03) * 0.19;
            return smoothstep(0.24, 0.76, g);
          }
          // Chop in several sizes, each running a little off the wind from the last, and pushed about by the one before.
          float chop(vec2 p) {
            vec2 q = alongWind(p) * vec2(1.0, 0.46) - vec2(uTime * 2.2, 0.0);
            float big = vnoise(q * 0.105);
            q += (big - 0.5) * vec2(3.2, -2.4);
            float a = big * 0.72 + vnoise(TURN * q * 0.24 + vec2(7.1, uTime * 0.10)) * 0.62;
            a += (1.0 - abs(2.0 * vnoise(TURN * TURN * q * 0.47 - uTime * 0.16) - 1.0)) * 0.34;
            return a + vnoise(q * 1.07 - uTime * 0.3) * 0.28;
          }`,
        )
        // From above, a smooth sea would throw the sun back in great muddy patches.
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.72, roughness, uLow);')
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
          vec2 slope = vec2(0.0);
          vec2 bp = bent(vSea.xz);
          vec3 ruffle = uLow > 0.5 ? vec3(0.0) : vec3(vnoise(vSea.xz * 0.021), vnoise(TURN * vSea.xz * 0.017 + 50.0), vnoise(TURN * vSea.xz * 0.057));
          for (int i = 0; i < ${WAVES.length}; i++) {
            vec4 w = uWaves[i];
            float ph = dot(bp, w.xy) - w.w;
            float here = 1.0;
            // From above, short seas show as ribs unless they come and go and fall out of step.
            if (i >= ${LONG} && uLow < 0.5) {
              ph += (i == 7 ? ruffle.y : ruffle.x) * 9.0 + ruffle.z * (i == 8 ? -5.0 : 4.0);
              here = smoothstep(0.35, 0.8, i == 7 ? ruffle.x : ruffle.y) * 0.8;
            }
            slope += here * w.xy * w.z * ${PEAK} * cos(ph) * exp(sin(ph) - 1.0);
          }
          float e = 0.7;
          float c0 = chop(vSea.xz);
          vec2 fine = vec2(chop(vSea.xz + vec2(e, 0.0)) - c0, chop(vSea.xz + vec2(0.0, e)) - c0) / e;
          // Ruffled under a gust, slick between them.
          slope = (slope * 1.5 + fine * mix(0.28, 0.95, gust)) * mix(0.22, 1.0, vCalm);
          slope += vec2(stir(vSea.xz + vec2(0.5, 0.0)).x - stirred.x, stir(vSea.xz + vec2(0.0, 0.5)).x - stirred.x) * 2.0;
          normal = normalize((viewMatrix * vec4(normalize(vec3(-slope.x, 1.0, -slope.y)), 0.0)).xyz);
          // Seen at a low angle, water is mostly sky.
          float glance = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 4.0) * uLow;
          if (uLow > 0.5) {
            vec3 tilt = normalize(vec3(-slope.x, 1.0, -slope.y));
            vec3 ray = vSea - cameraPosition;
            float away = length(ray);
            ray /= away;
            vec3 back = reflect(ray, tilt);
            float high = abs(back.y), toSun = max(0.0, dot(vec3(back.x, high, back.z), uSun));
            vec3 seen = mix(vec3(0.30, 0.38, 0.42), vec3(0.07, 0.17, 0.27), pow(smoothstep(0.0, 0.75, high), 0.65)) + vec3(1.0, 0.78, 0.5) * pow(toSun, 7.0) * 0.14;
            // Ships stand in the water upside down, broken up by the waves.
            vec3 bend = back - vec3(ray.x, -ray.y, ray.z);
            vec4 m = uMirrorVP * vec4(vec3(vSea.x, 0.0, vSea.z) + bend * min(away, 150.0) * 0.17, 1.0);
            vec2 mp = m.xy / m.w * 0.5 + 0.5;
            vec2 rim = smoothstep(vec2(0.0), vec2(0.04), mp) * (1.0 - smoothstep(vec2(0.96), vec2(1.0), mp));
            vec4 ship = texture2D(uMirror, mp) * rim.x * rim.y * smoothstep(0.1, 0.45, vCalm + 0.1);
            seen = seen * (1.0 - ship.a) + min(ship.rgb, vec3(6.0));
            float foamy = clamp(froth + cap, 0.0, 1.0);
            glance = min(1.0, glance + 0.05) * (1.0 - foamy * 0.8);
            diffuseColor.rgb *= 1.0 - glance * 0.75;
            totalEmissiveRadiance += seen * glance * 0.8;
            // The sun in ten thousand little mirrors.
            totalEmissiveRadiance += vec3(1.0, 0.84, 0.6) * pow(toSun, 420.0) * 7.0 * smoothstep(0.45, 0.75, vnoise(vSea.xz * 2.6 + uTime)) * (1.0 - foamy);
          }`,
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          float ch = chop(vSea.xz);
          float lift = smoothstep(-1.5, 2.4, vSea.y);
          vec3 deep = vec3(0.012, 0.062, 0.088);
          vec3 shoal = vec3(0.038, 0.170, 0.190);
          float gust = gusting(vSea.xz);
          // Broad drifts of bluer and greener water, and the shadows of clouds passing over it.
          vec2 wide = vSea.xz * 0.0013;
          wide += (vec2(vnoise(wide * 2.3 + 9.0), vnoise(wide * 2.1 + 31.0)) - 0.5) * 1.5;
          float tint = vnoise(wide) * 0.5 + vnoise(TURN * wide * 2.3) * 0.3 + vnoise(TURN * TURN * wide * 5.1) * 0.2;
          vec2 sky = vSea.xz * 0.0017 - uWindDir * uTime * 0.012;
          float shade = smoothstep(0.42, 0.70, vnoise(sky + 40.0) * 0.66 + vnoise(TURN * sky * 2.7) * 0.34);
          vec3 sea = mix(deep, shoal, clamp(lift * 0.70 + (ch - 0.9) * mix(0.10, 0.30, gust) + 0.20, 0.0, 1.3));
          sea *= mix(vec3(0.92, 0.95, 1.07), vec3(1.05, 1.04, 0.95), smoothstep(0.2, 0.8, tint));
          sea *= mix(1.12, 0.84, gust) * mix(1.0, 0.74, shade);
          // Whitecaps break on the crests where it's blowing, wide across the wind, and leave foam streaming down it.
          float px = clamp(length(fwidth(vSea.xz)) * 0.7, 0.0, 4.0);
          vec2 wq = alongWind(vSea.xz) - vec2(uTime * 1.6, 0.0);
          vec2 torn = (vec2(vnoise(wq * 0.34), vnoise(wq * 0.34 + 17.0)) - 0.5) * 4.5;
          float grain = mix(vnoise((wq + torn) * 0.9) * 0.6 + vnoise((wq - torn) * 2.3) * 0.4, 0.5, smoothstep(0.5, 2.5, px));
          float soft = 0.09 + px * 0.12;
          float crest = vSea.y * 0.16 + (ch - 0.98) * 0.35 + (gust - 0.5) * 0.30;
          float rollers = vnoise((wq + torn) * vec2(0.17, 0.060)) * 0.72 + vnoise((wq + torn * 1.4) * vec2(0.46, 0.21)) * 0.28;
          float cap = smoothstep(0.945 - soft, 0.945 + soft, rollers + crest * 0.55 + (grain - 0.5) * 0.42);
          float streak = vnoise((wq + torn * 0.6) * vec2(0.022, 0.30)) * 0.6 + vnoise((wq + torn) * vec2(0.085, 0.62)) * 0.4;
          float trail = smoothstep(0.60, 0.86, streak + (gust - 0.62) * 0.42) * smoothstep(0.30, 0.72, grain) * gust;
          sea = mix(sea, vec3(0.16, 0.34, 0.36), trail * 0.38 / (1.0 + px * 0.5));
          sea = mix(sea, vec3(0.72, 0.80, 0.80), cap * mix(0.40, 0.72, grain) * mix(0.35, 1.0, vCalm) * mix(1.0, 0.3, smoothstep(0.5, 1.5, px)));
          // Foam from wakes and splashes breaks up into lace as it dies.
          vec2 stirred = stir(vSea.xz);
          vec2 fp = vSea.xz + vec2(vnoise(vSea.xz * 0.3 + uTime * 0.2), vnoise(vSea.xz * 0.3 - uTime * 0.17)) * 1.6;
          float lace = vnoise(fp * 0.55) * 0.5 + vnoise(fp * 1.5 + 4.0) * 0.32 + vnoise(fp * 3.7) * 0.18;
          float froth = smoothstep(0.94 - stirred.y - px * 0.05, 1.38 - stirred.y + px * 0.05, lace + 0.12) * step(0.02, stirred.y);
          sea = mix(sea, vec3(0.10, 0.30, 0.31), clamp(stirred.y, 0.0, 1.0) * 0.55);
          sea = mix(sea, vec3(0.80, 0.87, 0.87), froth * 0.85);
          diffuseColor.rgb = sea;`,
        );
    };
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.near = new THREE.Mesh(rings(), mat);
    this.near.receiveShadow = true;
    this.near.frustumCulled = false;
    this.near.visible = false;
  }

  /** Tells the water which ships are moving through it; those first in the list matter most. */
  ships(list: Ship[]) {
    const n = Math.min(WAKES, list.length);
    for (let i = 0; i < n; i++) {
      const s = list[i];
      const turning = clamp(s.yawRate / Math.max(3, Math.abs(s.speed)), -0.012, 0.012);
      this.uniforms.uShips.value[i].set(s.x, s.z, s.speed < 0 ? s.heading + Math.PI : s.heading, s.spec.length / 2);
      this.uniforms.uWay.value[i].set(clamp(Math.abs(s.speed) / 9, 0, 1.15), s.spec.beam / 2, turning, 0);
    }
    this.uniforms.uShipCount.value = n;
  }

  /** Something struck the water here. */
  ring(x: number, z: number, size: number) {
    this.uniforms.uRings.value[this.nextRing].set(x, z, 0, size);
    this.nextRing = (this.nextRing + 1) % RINGS;
  }

  /** `spread` stretches the sheet of water when the camera stands far off. */
  update(dt: number, wind: Wind, focus: THREE.Vector3, spread = 1) {
    this.time += dt;
    this.uniforms.uTime.value = this.time;
    for (const g of this.uniforms.uRings.value) g.z += dt;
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

  /** Swaps to the sheet for a low camera standing here, or back. */
  low(at: THREE.Vector3 | null) {
    this.near.visible = !!at;
    this.mesh.visible = !at;
    this.uniforms.uLow.value = at ? 1 : 0;
    if (at) this.near.position.set(at.x, 0, at.z);
  }

  reset() {
    this.windAngle = null;
    for (const g of this.uniforms.uRings.value) g.z = 99;
  }

  height(x: number, z: number): number {
    let [bx, bz] = [x, z];
    for (const [kx, kz, a, b] of BENDS) {
      const k = Math.sin(x * kx + z * kz);
      bx += a * k;
      bz += b * k;
    }
    let y = 0;
    for (const w of this.uniforms.uWaves.value) y += w.z * swell(bx * w.x + bz * w.y - w.w);
    return y;
  }
}

/** A disc whose cells grow with distance, from half a metre to hundreds. */
function rings() {
  const [R, A] = [260, 256];
  const pos = new Float32Array((R + 1) * A * 3);
  const index: number[] = [];
  for (let i = 0; i <= R; i++)
    for (let j = 0; j < A; j++) {
      const r = 20 * (Math.exp(i * 0.0248) - 1);
      const a = (j / A) * Math.PI * 2;
      pos.set([Math.cos(a) * r, 0, Math.sin(a) * r], (i * A + j) * 3);
      if (i === R) continue;
      const [p, q] = [i * A + j, i * A + ((j + 1) % A)];
      index.push(p, q, p + A, q, q + A, p + A);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(index);
  return g;
}
