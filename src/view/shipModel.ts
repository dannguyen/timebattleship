import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, wrap } from '../sim/math';
import { sideOf } from '../sim/gunnery';
import { portsShut, type Ship, type Side, type Wind } from '../sim/ship';
import { halfWidth, tierCount, type ShipSpec } from '../sim/specs';
import type { Ocean } from './ocean';

/*
 * Model space: bow towards -z, starboard +x, origin at the waterline amidships.
 * So sim `f` maps to -z, and a compass heading h is a rotation of -h about y.
 */

export interface Livery {
  hull: string;
  stripe: string;
  /** Heavy planking along the waterline. */
  wale: string;
  trim: string;
  sail: string;
  flag: [string, string];
}

const BRASS = '#3a3835';
const SPAR = '#9a6b3c';
const DECK = '#b89a6c';

function paint(geo: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.computeVertexNormals();
  return g;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: string) =>
  paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);

/** A tapered pole between two points. */
function spar(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, color = SPAR) {
  const dir = b.clone().sub(a);
  const g = new THREE.CylinderGeometry(r1, r0, dir.length(), 7);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()));
  const mid = a.clone().add(b).multiplyScalar(0.5);
  return paint(g.translate(mid.x, mid.y, mid.z), color);
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Rise of the hull towards the ends, and the step up to the quarterdeck. */
function sheer(spec: ShipSpec, f: number) {
  const t = f / (spec.length / 2);
  return t * t * 0.9 + (t < -0.4 ? 1.1 * clamp((-0.4 - t) / 0.05, 0, 1) : 0) + (t > 0.62 ? 0.7 * clamp((t - 0.62) / 0.05, 0, 1) : 0);
}

/** Raises a height to follow the sheer: none at the waterline, all of it at deck level. */
const lift = (spec: ShipSpec, y: number, f: number) => y + sheer(spec, f) * clamp(y / spec.deckHeight, 0, 1);

function buildHull(spec: ShipSpec, liv: Livery): THREE.BufferGeometry {
  const L = spec.length;
  const d = spec.deckHeight;
  // Each band: bottom y, top y, width at bottom, width at top, colour.
  const bands: [number, number, number, number, string][] = [
    [-2.5, 0.35, 0.5, 0.93, '#6b4a35'],
  ];
  let y = 0.35;
  for (const deck of spec.decks) {
    if (deck.y > d || deck.y < y) continue;
    const low = y === 0.35;
    bands.push([y, deck.y - 1, low ? 0.93 : 1, 1, low ? liv.wale : liv.hull]);
    y = deck.y + 0.85;
    // The paddle frigates were black from rail to waterline.
    bands.push([deck.y - 1, y, 1, 1, spec.steam ? liv.hull : liv.stripe]);
  }
  bands.push([y, d + 0.35, 1, 0.94, liv.hull], [d + 0.35, d + 1.1, 0.94, 0.92, liv.trim]);
  const stations: number[] = [];
  for (let i = 0; i <= 44; i++) stations.push(-L / 2 + (L * i) / 44);
  const parts: THREE.BufferGeometry[] = [];
  const quads = (q: THREE.Vector3[][], color: string) => {
    const p: number[] = [];
    for (const [a, b, c, e] of q) for (const k of [a, b, c, a, c, e]) p.push(k.x, k.y, k.z);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    parts.push(paint(geo, color));
  };
  for (const [y0, y1, w0, w1, color] of bands) {
    const q: THREE.Vector3[][] = [];
    for (let i = 0; i < stations.length - 1; i++) {
      const a = stations[i];
      const b = stations[i + 1];
      for (const s of [1, -1]) {
        const pt = (f: number, y: number, w: number) => v(s * halfWidth(spec, f) * w, lift(spec, y, f), -f);
        const face = [pt(a, y0, w0), pt(b, y0, w0), pt(b, y1, w1), pt(a, y1, w1)];
        q.push(s > 0 ? face : face.reverse());
      }
    }
    // Transom.
    const f = -L / 2;
    const hw = halfWidth(spec, f + 0.001);
    const [lo, hi] = [lift(spec, y0, f), lift(spec, y1, f)];
    q.push([v(-hw * w0, lo, -f), v(hw * w0, lo, -f), v(hw * w1, hi, -f), v(-hw * w1, hi, -f)]);
    quads(q, color);
  }

  // Deck planking, in strips of slightly different timber.
  const tones = [DECK, '#b09163', '#bda176', '#ab8d60'];
  const strips = 10;
  for (let k = 0; k < strips; k++) {
    const q: THREE.Vector3[][] = [];
    for (let i = 0; i < stations.length - 1; i++) {
      const pt = (f: number, u: number) => v((u * 2 - 1) * halfWidth(spec, f) * 0.93, d + sheer(spec, f), -f);
      const [a, b] = [stations[i], stations[i + 1]];
      q.push([pt(a, k / strips), pt(a, (k + 1) / strips), pt(b, (k + 1) / strips), pt(b, k / strips)]);
    }
    quads(q, tones[(k * 7) % 4]);
  }

  // Gun ports: dark squares set just proud of the stripe.
  for (const deck of spec.decks.filter((k) => !k.pivot))
    for (let i = 0; i < deck.guns; i++) {
      const f = L * (deck.from + ((deck.to - deck.from) * i) / Math.max(1, deck.guns - 1));
      const size = deck.y > d ? 0.7 : 0.95;
      const out = halfWidth(spec, f) * (deck.y > d ? 0.95 : 1);
      for (const s of [1, -1]) parts.push(box(0.16, size, size, s * out, lift(spec, deck.y, f), -f, '#14110f'));
    }

  // Stern gallery.
  const sw = halfWidth(spec, -L / 2 + 0.01);
  const sy = d * 0.82 + 1.6;
  parts.push(box(sw * 1.9, 0.25, 0.5, 0, sy + 1.1, L / 2 + 0.2, liv.trim));
  const tiers = tierCount(spec);
  for (let t = 0; t < tiers; t++)
    for (let i = -2; i <= 2; i++) parts.push(box(sw * 0.27, 1.3, 0.2, i * sw * 0.36, sy - t * 2.2, L / 2 + 0.05, '#e8c87a'));
  if (spec.oldRig) {
    // Spritsail yard under the bowsprit, its canvas furled for action.
    const [sy0, sz] = [d + 4, -L * 0.62];
    parts.push(spar(v(-7, sy0, sz), v(7, sy0, sz), 0.2, 0.2), spar(v(-5.5, sy0 - 0.3, sz), v(5.5, sy0 - 0.3, sz), 0.4, 0.4, liv.sail));
  }

  // Deck furniture.
  const at = (f: number) => d + sheer(spec, f);
  if (spec.steam) {
    const { funnelF, wheelF, wheelR } = spec.steam;
    parts.push(spar(v(0, d, -funnelF), v(0, d + 12, -funnelF), 1.35, 1.25, '#17181b'));
    parts.push(spar(v(0, d + 11.3, -funnelF), v(0, d + 12.2, -funnelF), 1.5, 1.5, '#2a2c30'));
    // The bridge: a walkway between the paddle boxes.
    parts.push(box(spec.beam + 4, 0.25, 1.8, 0, Math.max(d + 2.2, wheelR + 1.9), -wheelF, '#8d6f48'));
  }
  // Pivot guns stand on a turntable on the centreline.
  for (const k of spec.decks.filter((q) => q.pivot))
    for (let i = 0; i < k.guns; i++) {
      const f = L * (k.from + ((k.to - k.from) * i) / Math.max(1, k.guns - 1));
      parts.push(paint(new THREE.CylinderGeometry(2.1, 2.1, 0.3, 16).translate(0, at(f) + 0.15, -f), '#4a4038'));
    }
  for (const f of spec.steam ? [L * 0.18] : [L * 0.18, L * 0.08, -L * 0.14]) parts.push(box(3, 0.45, 2.6, 0, at(f) + 0.2, -f, '#5d4630'));
  if (!spec.steam) parts.push(box(2, 0.7, 6.5, -1.3, at(L * 0.12) + 0.9, -L * 0.13, '#e0d6bd'), box(1.7, 0.7, 5.6, 1.3, at(L * 0.12) + 0.9, -L * 0.13, '#8a3b2c'));
  parts.push(box(0.9, 1.3, 0.3, 0, at(-L * 0.36) + 0.7, L * 0.36, SPAR));
  parts.push(box(spec.beam * 0.62, 0.9, 0.25, 0, at(-L * 0.24), L * 0.205, liv.trim));

  // Bowsprit, figurehead and mast stumps (which stay when a mast goes).
  parts.push(spar(v(0, d + 0.9, -L * 0.44), spec.rig === 'lateen' ? v(0, d + 2.6, -L * 0.66) : v(0, d + 7.5, -L * 0.74), 0.5, 0.22));
  parts.push(spar(v(0, d - 0.8, -L * 0.49), v(0, d + 1.2, -L * 0.54), 0.55, 0.3, liv.trim));
  for (const m of spec.masts) parts.push(spar(v(0, d, -m.f), v(0, d + 2.6, -m.f), 0.66, 0.62));
  return mergeGeometries(parts);
}

/** An armoured raft a foot and a half out of the water, with next to nothing on it. */
function buildRaft(spec: ShipSpec, liv: Livery): THREE.BufferGeometry {
  const { length: L, deckHeight: d, turret, steam } = spec;
  const parts: THREE.BufferGeometry[] = [];
  const n = 56;
  const outline = (w: number) => {
    const s = new THREE.Shape();
    for (let i = 0; i <= n; i++) {
      const f = L / 2 - (L * i) / n;
      i ? s.lineTo(halfWidth(spec, f) * w, f) : s.moveTo(halfWidth(spec, f) * w, f);
    }
    for (let i = n; i >= 0; i--) s.lineTo(-halfWidth(spec, L / 2 - (L * i) / n) * w, L / 2 - (L * i) / n);
    return s;
  };
  // Shape space is (starboard, forward); lay it flat with forward along -z.
  const slab = (w: number, y0: number, y1: number, color: string) =>
    parts.push(paint(new THREE.ExtrudeGeometry(outline(w), { depth: y1 - y0, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y0, 0), color));
  slab(0.8, -2.6, -1.1, '#5a3a2c');
  slab(1, -1.1, d, liv.hull);
  slab(0.97, d, d + 0.04, liv.stripe);
  // Deck plate seams.
  for (let f = -L * 0.42; f < L * 0.43; f += 4.2) parts.push(box(halfWidth(spec, f) * 1.9, 0.03, 0.09, 0, d + 0.06, -f, '#1a1c1e'));
  parts.push(box(0.09, 0.03, L * 0.9, 0, d + 0.06, 0, '#1a1c1e'));
  // Pilot house: a box of iron logs with a sight slit.
  const z = -turret!.pilotF;
  parts.push(box(2.8, 1.2, 3.4, 0, d + 0.6, z, liv.trim), box(2.86, 0.12, 3.46, 0, d + 0.85, z, '#0c0d0e'), box(3, 0.12, 3.6, 0, d + 1.24, z, liv.hull));
  // Smoke boxes and blower trunks, cut down for action.
  for (const s of [-1.3, 1.3]) {
    parts.push(box(1.5, 1.9, 1.9, s, d + 0.95, -steam!.funnelF, '#17181b'), box(1.1, 0.06, 1.5, s, d + 1.92, -steam!.funnelF, '#050505'));
    parts.push(box(1, 1.2, 1, s, d + 0.6, -steam!.funnelF + 5, liv.trim));
  }
  for (const f of [L * 0.2, L * 0.13, -L * 0.14]) parts.push(box(1.3, 0.18, 1.3, 2.4, d + 0.12, -f, '#1a1c1e'));
  // Ensign staff.
  parts.push(spar(v(0, d, L * 0.45), v(0, d + 8, L * 0.45), 0.12, 0.07));
  return mergeGeometries(parts);
}

/** Cloth hanging from y=0, curved towards -z. */
function sailGeometry(top: number, bottom: number, drop: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1, 8, 6);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) * 2;
    const t = 0.5 - p.getY(i);
    const w = top + (bottom - top) * t;
    const belly = Math.sin(Math.PI * clamp(t * 0.85 + 0.12, 0, 1)) * (1 - u * u * 0.75);
    p.setXYZ(i, (u * w) / 2, -drop * t * (1 - 0.06 * (1 - u * u) * t), -belly * drop * 0.24);
  }
  g.computeVertexNormals();
  return g;
}

function triangle(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const m = a.clone().add(b).add(c).divideScalar(3).add(v(0.7, 0, 0));
  const pts = [a, b, m, b, c, m, c, a, m];
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap((p) => [p.x, p.y, p.z]), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(pts.flatMap((p) => [p.z / 14, p.y / 14]), 2));
  g.computeVertexNormals();
  return g;
}

/** Blotchy greyscale map; raising alphaTest eats holes through it. */
let holes: THREE.Texture | null = null;
function holeMap(): THREE.Texture {
  if (holes) return holes;
  const n = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, n, n);
  for (let i = 0; i < 46; i++) {
    const r = 3 + Math.random() * 10;
    const [x, y] = [Math.random() * n, Math.random() * n];
    // Every hole has its own threshold, so they open one after another.
    const dark = 20 + Math.random() * 190;
    for (const ox of [-n, 0, n])
      for (const oy of [-n, 0, n]) {
        const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        g.addColorStop(0, `rgba(${dark},${dark},${dark},1)`);
        g.addColorStop(0.75, `rgba(${dark},${dark},${dark},0.9)`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
  }
  holes = new THREE.CanvasTexture(c);
  holes.wrapS = holes.wrapT = THREE.RepeatWrapping;
  return holes;
}

function flagTexture([field, mark]: [string, string]): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 64;
  const x = c.getContext('2d')!;
  x.fillStyle = field;
  x.fillRect(0, 0, 96, 64);
  x.fillStyle = mark;
  x.fillRect(0, 24, 96, 16);
  x.beginPath();
  x.arc(34, 32, 17, 0, 7);
  x.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface MastView {
  root: THREE.Group;
  yards: THREE.Group;
  sails: { mesh: THREE.Object3D; setAt: number }[];
  cloth: THREE.MeshStandardMaterial;
  fallen: number;
  fallSide: number;
}

export class ShipModel {
  readonly root = new THREE.Group();
  private masts: MastView[] = [];
  private barrels: Record<Side, THREE.InstancedMesh>;
  private recoil: Record<Side, number[]>;
  private flag: THREE.Mesh;
  private flagBase: Float32Array;
  private brace = 0;
  private wheels: { side: Side; wheel: THREE.Mesh; cover: THREE.Mesh }[] = [];
  private gunhouse: { root: THREE.Group; guns: THREE.Mesh[] } | null = null;
  private t = Math.random() * 10;

  constructor(
    readonly ship: Ship,
    liv: Livery,
  ) {
    const spec = ship.spec;
    const wood = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
    const hull = new THREE.Mesh(spec.turret ? buildRaft(spec, liv) : buildHull(spec, liv), wood);
    hull.castShadow = hull.receiveShadow = true;
    this.root.add(hull);
    this.root.rotation.order = 'YXZ';

    const barrelGeo = new THREE.CylinderGeometry(0.24, 0.34, 2.4, 8).rotateZ(Math.PI / 2);
    const iron = new THREE.MeshStandardMaterial({ color: BRASS, roughness: 0.5, metalness: 0.4 });
    const battery = () => {
      const m = new THREE.InstancedMesh(barrelGeo, iron, ship.guns[1].length);
      m.castShadow = true;
      m.frustumCulled = false;
      this.root.add(m);
      return m;
    };
    this.barrels = { [-1]: battery(), [1]: battery() } as Record<Side, THREE.InstancedMesh>;
    this.recoil = { [-1]: ship.guns[-1].map(() => 0), [1]: ship.guns[1].map(() => 0) } as Record<Side, number[]>;

    if (spec.steam?.wheelR) this.buildWheels(spec, liv, wood);
    if (spec.turret) this.buildTurret(spec, liv, wood);
    spec.masts.forEach((_, i) => this.masts.push(this.buildMast(i, liv, wood)));

    const flagGeo = new THREE.PlaneGeometry(7.5, 4.8, 10, 3).translate(3.75, 0, 0);
    this.flagBase = Float32Array.from(flagGeo.getAttribute('position').array);
    this.flag = new THREE.Mesh(
      flagGeo,
      new THREE.MeshStandardMaterial({ map: flagTexture(liv.flag), side: THREE.DoubleSide, roughness: 0.9 }),
    );
    this.flag.castShadow = true;
    if (spec.turret) this.flag.position.set(0, spec.deckHeight + 6.2, spec.length * 0.45);
    else this.flag.position.set(0, spec.deckHeight + 9, spec.length * 0.5);
    this.root.add(this.flag);
  }

  private buildTurret(spec: ShipSpec, liv: Livery, wood: THREE.Material) {
    const { f, radius: R, height: H } = spec.turret!;
    const root = new THREE.Group();
    root.position.set(0, spec.deckHeight, -f);
    const parts = [
      paint(new THREE.CylinderGeometry(R, R, H, 40, 1).translate(0, H / 2, 0), liv.hull),
      paint(new THREE.CylinderGeometry(R * 0.94, R * 0.94, 0.06, 40).translate(0, H, 0), liv.stripe),
      paint(new THREE.CylinderGeometry(R + 0.06, R + 0.06, 0.18, 40).translate(0, 0.1, 0), '#101112'),
    ];
    // Overlapping plates, bolted in vertical strips.
    for (let i = 0; i < 20; i++) parts.push(box(0.08, H - 0.1, 0.06, 0, H / 2, -R - 0.01, '#121314').rotateY((i / 20) * Math.PI * 2));
    // Roof of iron rails.
    for (let i = -4; i <= 4; i++) parts.push(box(0.1, 0.07, 2 * Math.sqrt(R * R * 0.85 - (i * 0.65) ** 2), i * 0.65, H + 0.05, 0, '#121314'));
    for (const x of [-1.05, 1.05]) parts.push(box(0.95, 1.15, 0.3, x, 1.25, -R + 0.05, '#060606'));
    const house = new THREE.Mesh(mergeGeometries(parts), wood);
    house.castShadow = house.receiveShadow = true;
    root.add(house);
    const iron = new THREE.MeshStandardMaterial({ color: '#1b1c1e', roughness: 0.5, metalness: 0.4 });
    const guns = [-1.05, 1.05].map((x) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.42, 3, 12).rotateX(-Math.PI / 2), iron);
      m.position.set(x, 1.25, -R);
      m.castShadow = true;
      root.add(m);
      return m;
    });
    this.root.add(root);
    this.gunhouse = { root, guns };
  }

  private buildWheels(spec: ShipSpec, liv: Livery, wood: THREE.Material) {
    const { wheelF, wheelR: R } = spec.steam!;
    for (const side of [-1, 1] as const) {
      const x = side * (halfWidth(spec, wheelF) + 1.5);
      const floats: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        floats.push(paint(new THREE.BoxGeometry(2.5, 0.9, 0.22).translate(0, R - 0.5, 0).rotateX(a), '#7a2f22'));
        floats.push(paint(new THREE.BoxGeometry(0.2, R, 0.2).translate(0, R / 2, 0).rotateX(a), '#2c2a28'));
      }
      const wheel = new THREE.Mesh(mergeGeometries(floats), wood);
      wheel.position.set(x, 2, -wheelF);
      const half = (r: number, w: number, color: string) =>
        paint(new THREE.CylinderGeometry(r, r, w, 22, 1, false, 0, Math.PI).rotateZ(Math.PI / 2), color);
      const sill = box(3.3, 0.35, R * 2 + 1.6, 0, 0, 0, liv.trim);
      const cover = new THREE.Mesh(mergeGeometries([half(R + 0.5, 3, liv.hull), half(R + 0.65, 0.3, liv.stripe).translate(side * 1.5, 0, 0), sill]), wood);
      cover.position.copy(wheel.position);
      cover.castShadow = cover.receiveShadow = true;
      this.root.add(wheel, cover);
      this.wheels.push({ side, wheel, cover });
    }
  }

  private buildMast(i: number, liv: Livery, wood: THREE.Material): MastView {
    const spec = this.ship.spec;
    const lateen = spec.rig === 'lateen';
    const m = spec.masts[i];
    const d = spec.deckHeight;
    const H = m.height - d;
    const root = new THREE.Group();
    root.position.set(0, d + 2.4, -m.f);
    const yards = new THREE.Group();
    const cloth = new THREE.MeshStandardMaterial({
      color: liv.sail,
      roughness: 0.95,
      side: THREE.DoubleSide,
      alphaMap: holeMap(),
      alphaTest: 0.01,
      emissive: liv.sail,
      emissiveIntensity: 0.1,
    });
    const poles = lateen ? [spar(v(0, 0, 0), v(0, H * 0.82, -1), 0.55, 0.25)] : [
      spar(v(0, 0, 0), v(0, H * 0.5, 0.3), 0.6, 0.48),
      spar(v(0, H * 0.45, -0.1), v(0, H * 0.78, 0.2), 0.4, 0.3),
      spar(v(0, H * 0.74, 0), v(0, H - 2.4, 0.3), 0.27, 0.14),
      box(2.8, 0.3, 2, 0, H * 0.47, 0, '#5d4630'),
      box(1.7, 0.22, 1.2, 0, H * 0.76, 0, '#5d4630'),
    ];
    const sails: MastView['sails'] = [];
    const addSail = (geo: THREE.BufferGeometry, setAt: number, parent: THREE.Object3D, y = 0, z = 0) => {
      const mesh = new THREE.Mesh(geo, cloth);
      mesh.position.set(0, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      parent.add(mesh);
      sails.push({ mesh, setAt });
    };

    // Square sails: [yard height, drop, yard width, width at foot, sail order that sets it].
    const k = m.height;
    const plan: [number, number, number, number, number][] = lateen ? [] : [
      [0.42, 0.33, 0.5, 0.5, 3],
      [0.7, 0.265, 0.4, 0.49, 1],
      [0.89, 0.17, 0.28, 0.39, 2],
    ];
    const yardParts: THREE.BufferGeometry[] = [];
    plan.forEach(([y, drop, top, foot, setAt], n) => {
      const w = k * top;
      if (i === 2 && spec.barque) return;
      yardParts.push(spar(v(-w / 2, H * y, -0.8), v(0, H * y, -0.8), 0.12, 0.27), spar(v(w / 2, H * y, -0.8), v(0, H * y, -0.8), 0.12, 0.27));
      if (i === 2 && n === 0) return; // the mizzen carries a spanker instead of a course
      addSail(sailGeometry(w * 0.93, k * foot * 0.93, H * drop), setAt, yards, H * y - 0.2, -0.95);
    });
    if (yardParts.length) {
      const mesh = new THREE.Mesh(mergeGeometries(yardParts), wood);
      mesh.castShadow = true;
      yards.add(mesh);
    }
    if (lateen) {
      // One long yard slung fore and aft, with a triangular sail beneath it.
      const tack = v(0, 0.8, -H * 0.42);
      const peak = v(0, H * 1.12, H * 0.34);
      poles.push(spar(tack, peak, 0.34, 0.14));
      addSail(triangle(tack, peak, v(1.1, 1.6, H * 0.46)), i === 2 ? 2 : 1, root);
    }

    if (i === 0 && !lateen) {
      const tip = (t: number) => v(0, 0.2 + 5 * t, -(spec.length * (0.5 + 0.22 * t) - m.f));
      addSail(triangle(tip(1), v(0, H * 0.82, -0.6), v(1.2, 3.4, -(spec.length * 0.5 - m.f) * 0.5)), 1, root);
      addSail(triangle(tip(0.45), v(0, H * 0.6, -0.6), v(1.2, 2.4, -2.6)), 2, root);
    }
    if (i === 2 && !lateen) {
      const reach = spec.length * 0.26;
      addSail(
        mergeGeometries([
          triangle(v(0, 2.4, 0.8), v(0, H * 0.36, 0.8), v(0.5, 2.9, reach)),
          triangle(v(0, H * 0.36, 0.8), v(0, H * 0.56, reach * 0.72), v(0.5, 2.9, reach)),
        ]),
        1,
        root,
      );
      // The older lateen yard runs on forward of the mast; the later gaff starts at it.
      if (spec.oldRig) poles.push(spar(v(0, H * 0.34, 0.5), v(0, H * 0.34 - 4.5, -5.5), 0.2, 0.12));
      poles.push(spar(v(0, 2.2, 0.5), v(0, 2.8, reach + 1), 0.24, 0.15), spar(v(0, H * 0.34, 0.5), v(0, H * 0.58, reach * 0.76), 0.2, 0.12));
    }

    // Shrouds and stays.
    const line: number[] = [];
    const seg = (a: THREE.Vector3, b: THREE.Vector3) => line.push(a.x, a.y, a.z, b.x, b.y, b.z);
    for (const s of [1, -1])
      for (let n = 0; n < 5; n++) {
        const foot = v(s * halfWidth(spec, m.f - 2), -1.4, 0.4 + n * 1.1);
        seg(foot, v(0, H * (n < 3 ? 0.47 : 0.76), 0));
      }
    const ahead = i === 0 ? spec.length * (lateen ? 0.6 : 0.72) - m.f : spec.masts[i - 1].f - m.f;
    for (const y of lateen ? [0.76] : [0.47, 0.76, 0.95]) seg(v(0, H * y, 0), v(0, i === 0 ? 4 : H * y * 0.45, -ahead));
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(line, 3));
    root.add(new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0x1b1612, transparent: true, opacity: 0.55 })));

    const pole = new THREE.Mesh(mergeGeometries(poles), wood);
    pole.castShadow = true;
    root.add(pole, yards);
    this.root.add(root);
    return { root, yards, sails, cloth, fallen: 0, fallSide: 1 };
  }

  kick(side: Side, gun: number) {
    this.recoil[side][gun] = 1;
  }

  update(dt: number, wind: Wind, ocean: Ocean) {
    const s = this.ship;
    const spec = s.spec;
    this.t += dt;
    this.root.visible = s.status !== 'sunk';

    // Ride the swell: sample under bow, stern and both beams.
    const sin = Math.sin(s.heading);
    const cos = Math.cos(s.heading);
    const q = spec.length * 0.35;
    const bow = ocean.height(s.x + sin * q, s.z - cos * q);
    const stern = ocean.height(s.x - sin * q, s.z + cos * q);
    const down = s.status === 'sinking' ? Math.pow(s.sinkTime / 22, 1.7) : 0;
    this.root.position.set(s.x, (bow + stern) / 2 - s.flood * 1.7 - down * ((spec.masts[1]?.height ?? 8) + 4) * 0.8, s.z);
    const list = (s.flood * 0.08 + down * 0.5) * (s.id % 2 ? 1 : -1);
    this.root.rotation.set(Math.atan2(bow - stern, q * 2) * 0.9 - down * 0.45, -s.heading, -(s.heel + s.roll + list));

    // Yards swing to split the angle between wind and keel, as far as the shrouds allow.
    const to = wrap(wind.from + Math.PI - s.heading);
    this.brace += (clamp(to / 2, -0.85, 0.85) - this.brace) * Math.min(1, dt * 0.9);
    const aback = Math.cos(to - this.brace) < 0.1;
    this.masts.forEach((m, i) => {
      const state = s.masts[i];
      m.yards.rotation.y = -this.brace;
      const order = s.sail >= 0.93 ? 3 : 1 + (s.sail - 0.4) / 0.32;
      for (const sail of m.sails) {
        const set = state.standing || m.fallen > 0 ? clamp(order - sail.setAt + 1, 0, 1) : 0;
        const square = sail.mesh.parent === m.yards;
        if (square) {
          sail.mesh.scale.y = 0.07 + 0.93 * set;
          const flutter = 1 + 0.05 * Math.sin(this.t * 2.3 + sail.setAt + i);
          const want = (aback ? -0.55 : 0.55 + 0.5 * wind.strength) * flutter * (0.25 + 0.75 * set);
          sail.mesh.scale.z += (want - sail.mesh.scale.z) * Math.min(1, dt * 1.6);
        } else {
          sail.mesh.visible = set > 0.4;
          sail.mesh.scale.x += ((to > 0 ? 1 : -1) * 1.6 - sail.mesh.scale.x) * Math.min(1, dt);
        }
      }
      m.cloth.alphaTest = 0.01 + (1 - (state.standing ? state.sail : 0.3)) * 0.84;
      if (!state.standing) this.fall(m, dt, to);
    });

    for (const w of this.wheels) {
      const hp = s.wheels[w.side];
      w.wheel.rotation.x -= dt * 1.7 * s.engine * (hp > 0 ? 1 : 0);
      // A wrecked wheel shows as a collapsed box.
      const sag = hp > 0 ? 1 : 0.45;
      w.cover.scale.y += (sag - w.cover.scale.y) * Math.min(1, dt * 3);
      w.wheel.visible = hp > 0;
    }
    if (this.gunhouse) {
      this.gunhouse.root.rotation.y = -(s.turret - s.heading);
      const side = this.recoil[1].some((r) => r > 0) ? 1 : -1;
      this.gunhouse.guns.forEach((m, i) => (m.position.z = -spec.turret!.radius + 1.6 * Math.max(this.recoil[side][i], s.guns[1][i].timer > 2 ? 0.9 : 0)));
    }
    for (const side of [-1, 1] as const) this.drawGuns(side, dt);
    this.drawFlag(dt, to);
  }

  private fall(m: MastView, dt: number, to: number) {
    if (m.fallen === 0) m.fallSide = Math.sin(to) >= 0 ? 1 : -1;
    m.fallen += dt;
    // Slow to start, then over the lee side with everything it carries.
    const t = clamp(m.fallen / 3, 0, 1);
    m.root.rotation.z = -m.fallSide * t * t * 1.72;
    m.root.rotation.x = 0.22 * t;
    if (m.fallen > 12) m.root.position.y -= dt * 1.2;
    if (m.fallen > 18) m.root.visible = false;
  }

  private drawGuns(side: Side, dt: number) {
    const mesh = this.barrels[side];
    const spec = this.ship.spec;
    const mat = new THREE.Matrix4();
    const shut = portsShut(this.ship, side);
    const engaged = sideOf(this.ship, this.ship.cmd.aim) === side;
    this.ship.guns[side].forEach((g, i) => {
      this.recoil[side][i] = Math.max(0, this.recoil[side][i] - dt * 0.5);
      // Run out when loaded, hauled in while loading.
      const inboard = shut && g.deck === 0 ? 2.6 : this.recoil[side][i] > 0 ? 1.5 * this.recoil[side][i] : g.timer > 1 ? 0.8 : 0;
      const x = side * (halfWidth(spec, g.f) + 0.5 - inboard);
      if (this.gunhouse) {
        mesh.setMatrixAt(i, mat.makeScale(0, 0, 0));
        return;
      }
      if (g.pivot) {
        const k = g.alive && engaged ? 1.9 : 0;
        mat.makeScale(side * k, k, k).setPosition(side * (1.4 - this.recoil[side][i] * 1.5), spec.deckHeight + sheer(spec, g.f) + 1.2, -g.f);
        mesh.setMatrixAt(i, mat);
        return;
      }
      const y = lift(spec, g.y, g.f);
      const k = g.alive ? Math.pow(g.shot / 18, 0.33) : 0;
      mat.makeScale(side * k, k, k).setPosition(x, y, -g.f);
      mesh.setMatrixAt(i, mat);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }

  private drawFlag(dt: number, to: number) {
    // Fly out downwind: +x of the flag points where the wind is going.
    this.flag.rotation.y = -(to - Math.PI / 2);
    const p = this.flag.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = this.flagBase[i * 3];
      p.setZ(i, Math.sin(x * 1.1 - this.t * 7) * 0.13 * x);
    }
    p.needsUpdate = true;
    this.flag.geometry.computeVertexNormals();
    if (this.ship.status !== 'fighting') {
      this.flag.position.y = Math.max(this.ship.spec.deckHeight, this.flag.position.y - dt * 2.2);
      if (this.flag.position.y <= this.ship.spec.deckHeight + 0.5) this.flag.visible = false;
    }
  }

  dispose() {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
        o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
      }
    });
  }
}
