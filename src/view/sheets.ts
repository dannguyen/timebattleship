import * as THREE from 'three';
import { LAMPS, lampUniforms } from './lamps';

/*
 * The curtain of water thrown up round a splash. It leaves the sea from the lip
 * inwards, thins as it spreads and tears into rags. After the breaking sheets in the
 * realistic water lab in github.com/dxu/wobble-fx (MIT; see NOTICE), but worked out
 * in the shader, so that a broadside's worth costs nothing to speak of.
 */
const MOST = 48;
const AROUND = 56;
const ROWS = 12;

export class Sheets {
  readonly mesh: THREE.Mesh;
  private next = 0;
  private now = { value: 0 };
  private at: THREE.InstancedBufferAttribute;
  private look: THREE.InstancedBufferAttribute;

  constructor(sun: THREE.Vector3) {
    const plane = new THREE.PlaneGeometry(1, 1, AROUND, ROWS).translate(0.5, 0.5, 0);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = plane.index;
    geo.setAttribute('position', plane.getAttribute('position'));
    geo.setAttribute('aAt', (this.at = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4).fill(-99), 4).setUsage(THREE.DynamicDrawUsage)));
    geo.setAttribute('aLook', (this.look = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 2), 2).setUsage(THREE.DynamicDrawUsage)));
    geo.instanceCount = MOST;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uNow: this.now, uSun: { value: sun }, ...lampUniforms },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec4 aAt; attribute vec2 aLook;
        uniform float uNow;
        varying vec3 vAt; varying vec3 vFilm;
        const float G = 27.0;
        void main() {
          float k = aLook.x, seed = aLook.y, t = uNow - aAt.w;
          float ang = position.x * 6.2831853, u = position.y;
          float big = max(1.0, k);
          float lift = 21.0 * (k > 1.0 ? 1.0 + (k - 1.0) * 0.34 : 0.45 + k * 0.55);
          float last = 2.0 * lift / G * 1.15;
          vFilm = vec3(t / last, u, ang + seed);
          if (t < 0.0 || t > last) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          float arc = 0.44 * sin(3.0 * ang + seed) + 0.27 * cos(5.0 * ang - seed) + 0.18 * sin(8.0 * ang - 3.0 * seed);
          float finger = 0.52 * cos(12.0 * ang - seed) + 0.33 * sin(19.0 * ang + seed);
          // The lip, where u is 1, goes first and fastest.
          float a = max(0.0, t - (1.0 - u) * last * 0.3);
          float up = lift * (0.2 + 0.62 * u) * (0.84 + 0.3 * arc + 0.09 * finger * u);
          float out_ = (0.9 + 0.5 * u + 0.5 * arc + 0.35 * finger * u) * sqrt(big);
          float r = (1.25 + 0.3 * arc + 0.16 * finger) * big + out_ * a;
          vec3 p = vec3(aAt.x + cos(ang) * r, aAt.y - 0.3 + up * a - 0.5 * G * a * a, aAt.z + sin(ang) * r);
          vAt = p;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun;
        varying vec3 vAt; varying vec3 vFilm;
        ${LAMPS}
        float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
        }
        void main() {
          // Sampled round a circle, so that it has no seam.
          vec2 ring = vec2(cos(vFilm.z), sin(vFilm.z));
          float n = noise(ring * 3.4 + vFilm.y * 2.0 + 9.0) * 0.5 + noise(ring * 9.0 + vec2(vFilm.y * 7.0, -vFilm.y * 5.0) + 31.0) * 0.32 + noise(ring * 24.0 + vec2(vFilm.y * 19.0, vFilm.y * -15.0) + 70.0) * 0.18;
          // It tears as it thins, from the lip down.
          float left = n - 0.1 - vFilm.x * 0.42 - vFilm.y * 0.2;
          if (left <= 0.0) discard;
          vec3 nrm = normalize(cross(dFdx(vAt), dFdy(vAt)) + 1e-5);
          float lit = abs(dot(nrm, uSun));
          vec3 c = mix(vec3(0.24, 0.42, 0.45), vec3(0.95, 1.02, 1.02), clamp(lit * 0.75 + 0.2 + (1.0 - smoothstep(0.0, 0.16, left)) * 0.35, 0.0, 1.0));
          c += min(lampsAt(vAt) * 0.06, vec3(0.9));
          gl_FragColor = vec4(c, smoothstep(0.0, 0.22, left) * 0.5 * smoothstep(0.0, 0.45, vFilm.y) * (1.0 - smoothstep(0.75, 1.0, vFilm.x)));
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  cast(x: number, y: number, z: number, size: number) {
    const i = this.next;
    this.next = (i + 1) % MOST;
    this.at.setXYZW(i, x, y, z, this.now.value);
    this.look.setXY(i, size, Math.random() * 6.28);
    this.at.needsUpdate = this.look.needsUpdate = true;
  }

  clear() {
    this.at.array.fill(-99);
    this.at.needsUpdate = true;
  }

  update(dt: number) {
    this.now.value += dt;
  }
}
