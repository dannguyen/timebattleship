import * as THREE from 'three';
import { Rng } from '../sim/math';

/*
 * The small waves of the sea, as a patch of water that repeats. Dozens of wave trains of
 * whole-number wavelengths across the patch, each moving at the speed real deep-water waves
 * of its length do, are summed into a texture every frame: height, slope, and how lately
 * the water there has broken into foam.
 */

const COUNT = 44;
const SIZE = 256;

interface Train {
  nx: number;
  nz: number;
  amp: number;
  phase: number;
  /** Radians a second. */
  speed: number;
}

interface Band {
  /** Metres across before it repeats. */
  tile: number;
  trains: Train[];
  /** Typical steepness of the crests, to judge which are breaking. */
  sigma: number;
}

function band(seed: number, tile: number, shortest: number, longest: number, steepness: number, spread: number): Band {
  const rng = new Rng(seed);
  const trains: Train[] = [];
  const used = new Set<string>();
  for (let tries = 0; trains.length < COUNT && tries < 4000; tries++) {
    const m = shortest * Math.pow(longest / shortest, rng.next());
    // Mostly downwind, which is +x here, thinning out to either side.
    const off = ((rng.next() + rng.next() + rng.next()) / 1.5 - 1) * spread;
    const [nx, nz] = [Math.round(m * Math.cos(off)), Math.round(m * Math.sin(off))];
    const key = `${nx},${nz}`;
    if (nx <= 0 || used.has(key)) continue;
    used.add(key);
    const k = (Math.PI * 2 * Math.hypot(nx, nz)) / tile;
    trains.push({ nx, nz, amp: Math.pow(k, -1.6) * (0.55 + 0.9 * rng.next()), phase: rng.next() * Math.PI * 2, speed: Math.sqrt(9.8 * k) });
  }
  const k = (t: Train) => (Math.PI * 2 * Math.hypot(t.nx, t.nz)) / tile;
  const sigma = Math.sqrt(trains.reduce((a, t) => a + (t.amp * k(t)) ** 2 / 2, 0));
  for (const t of trains) t.amp *= steepness / sigma;
  return { tile, trains, sigma: steepness };
}

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

const FRAG = /* glsl */ `
  precision highp float;
  uniform vec4 uTrains[${COUNT}];
  uniform sampler2D uBefore;
  uniform float uPerMetre, uPerSigma, uFade;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 6.28318530718;
    float h = 0.0, fold = 0.0;
    vec2 s = vec2(0.0);
    for (int i = 0; i < ${COUNT}; i++) {
      vec4 w = uTrains[i];
      float th = dot(w.xy, p) + w.w;
      vec2 k = w.xy * uPerMetre;
      float c = cos(th);
      h += w.z * c;
      s -= w.z * sin(th) * k;
      fold += w.z * length(k) * c;
    }
    // Real waves are pinched at the crest and stretched in the trough.
    float pinch = 1.0 / max(0.4, 1.0 - 1.25 * fold);
    // Where the crest folds over it breaks, and the foam it leaves takes a while to go.
    float foam = max(fold * uPerSigma, texture2D(uBefore, vUv).a - uFade);
    gl_FragColor = vec4(h, s * pinch, foam);
  }`;

class Patch {
  readonly uniform = { value: null as THREE.Texture | null };
  private targets: THREE.WebGLRenderTarget[];
  private material: THREE.ShaderMaterial;
  private now = 0;

  constructor(readonly band: Band) {
    this.targets = [0, 1].map(() => {
      const t = new THREE.WebGLRenderTarget(SIZE, SIZE, {
        type: THREE.HalfFloatType,
        wrapS: THREE.RepeatWrapping,
        wrapT: THREE.RepeatWrapping,
        minFilter: THREE.LinearMipmapLinearFilter,
        magFilter: THREE.LinearFilter,
        generateMipmaps: true,
        depthBuffer: false,
      });
      return t;
    });
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uTrains: { value: band.trains.map(() => new THREE.Vector4()) },
        uBefore: { value: null },
        uPerMetre: { value: (Math.PI * 2) / band.tile },
        uPerSigma: { value: 1 / band.sigma },
        uFade: { value: 0 },
      },
    });
    this.uniform.value = this.targets[0].texture;
  }

  draw(renderer: THREE.WebGLRenderer, quad: THREE.Mesh, camera: THREE.Camera, time: number, dt: number) {
    const u = this.material.uniforms;
    this.band.trains.forEach((t, i) => u.uTrains.value[i].set(t.nx, t.nz, t.amp, (t.phase - t.speed * time) % (Math.PI * 2)));
    const [from, to] = [this.targets[this.now], this.targets[1 - this.now]];
    this.now = 1 - this.now;
    for (const t of this.targets) t.texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    u.uBefore.value = from.texture;
    u.uFade.value = dt * 0.17;
    quad.material = this.material;
    renderer.setRenderTarget(to);
    renderer.render(quad, camera);
    this.uniform.value = to.texture;
  }

  height(along: number, across: number, time: number): number {
    const k = (Math.PI * 2) / this.band.tile;
    let h = 0;
    for (const t of this.band.trains) h += t.amp * Math.cos((t.nx * along + t.nz * across) * k + t.phase - t.speed * time);
    return h;
  }
}

/** Foam seen close: a web of bubble walls, which repeats. Two sizes of cell in one picture. */
function lace(): THREE.DataTexture {
  const N = 256;
  const rng = new Rng(77);
  const cells = (count: number) => {
    const pts = Array.from({ length: count }, () => [rng.next() * N, rng.next() * N]);
    // Sorted into a grid, so that each pixel only looks at its neighbours.
    const G = Math.max(1, Math.floor(Math.sqrt(count / 2)));
    const grid: number[][][] = Array.from({ length: G * G }, () => []);
    for (const p of pts) grid[Math.floor((p[1] / N) * G) * G + Math.floor((p[0] / N) * G)].push(p);
    const out = new Float32Array(N * N);
    let most = 0;
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        let [a, b] = [1e9, 1e9];
        const [gx, gy] = [Math.floor((x / N) * G), Math.floor((y / N) * G)];
        for (let j = -2; j <= 2; j++)
          for (let i = -2; i <= 2; i++)
            for (const p of grid[((gy + j + G) % G) * G + ((gx + i + G) % G)]) {
              let [dx, dy] = [Math.abs(p[0] - x), Math.abs(p[1] - y)];
              if (dx > N / 2) dx = N - dx;
              if (dy > N / 2) dy = N - dy;
              const d = Math.hypot(dx, dy);
              if (d < a) [a, b] = [d, a];
              else if (d < b) b = d;
            }
        // Brightest on the wall between two bubbles.
        const v = a / Math.max(1e-6, b);
        out[y * N + x] = v;
        most = Math.max(most, v);
      }
    return out.map((v) => v / most);
  };
  const [big, small] = [cells(150), cells(1300)];
  const data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    data[i * 4] = Math.round(255 * Math.pow(big[i], 1.6));
    data[i * 4 + 1] = Math.round(255 * Math.pow(small[i], 1.4));
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export class SeaField {
  /** Waves from five metres to twenty-five. */
  readonly waves = new Patch(band(11, 96, 4, 20, 0.125, 1.1));
  /** Ripples from under a metre to six. */
  readonly ripples = new Patch(band(23, 19, 3, 24, 0.17, 1.4));
  readonly uniforms = { uWaves2: this.waves.uniform, uRipples: this.ripples.uniform, uLace: { value: lace() } };
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private camera = new THREE.Camera();
  private time = 0;

  constructor() {
    this.quad.frustumCulled = false;
  }

  draw(renderer: THREE.WebGLRenderer, time: number, dt: number) {
    this.time = time;
    const before = renderer.getRenderTarget();
    this.waves.draw(renderer, this.quad, this.camera, time, dt);
    this.ripples.draw(renderer, this.quad, this.camera, time, dt);
    renderer.setRenderTarget(before);
  }

  /** Height of the larger of the small waves, `along` and `across` the way the sea is running. */
  height(along: number, across: number): number {
    return this.waves.height(along, across, this.time);
  }
}
