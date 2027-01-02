import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toLocal } from '../sim/damage';
import { PLUNGE } from '../sim/death';
import { clamp, wrap } from '../sim/math';
import { sideOf } from '../sim/gunnery';
import { portsShut, type Ship, type Side, type Wind } from '../sim/ship';
import { halfWidth, tierCount, type SecondarySpec, paddles, type ShipSpec, type TurretSpec } from '../sim/specs';
import { steelSheer } from './deck';
import { upperworks } from './warship';
import { topOf, worksOf } from './works';
import { CrewModel } from './crewModel';
import { crewSpots, hullDetail, mastDetail, sailMap, shipsBoat } from './details';
import type { Marks } from '../sim/smallarms';
import type { Ocean } from './ocean';
import { BRIDGE, BULWARK, RUN_OUT, SIDE_PLANK, deckBoats, ensign, gunSize, mastRadius, portSize, sideAt, steamBridge, sternLights, topSize, yardRadius } from './scale';
import { SPAR, box, fair, lift, paint, sheer, spar, v, sternTop } from './shapes';
import { DECK, translucent, weathered } from './surface';
import { hatches } from './walk';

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

function buildHull(spec: ShipSpec, liv: Livery): THREE.BufferGeometry {
  const L = spec.length;
  const d = spec.deckHeight;
  // Each band: bottom y, top y, width at bottom, width at top, colour.
  const bands: [number, number, number, number, string][] = [
    // Coppered from the 1780s; before that, a pale coat of tallow and sulphur.
    [-2.5, 0.35, 0.5, 0.93, spec.year >= 1780 ? '#8a5c3c' : '#a39a80'],
  ];
  let y = 0.35;
  for (const deck of spec.decks) {
    if (deck.y > d || deck.y < y) continue;
    const low = y === 0.35;
    bands.push([y, deck.y - 1, low ? 0.93 : 1, 1, low ? liv.wale : liv.hull]);
    y = deck.y + 0.85;
    // The paddle frigates were black from rail to waterline.
    bands.push([deck.y - 1, y, 1, 1, paddles(spec) ? liv.hull : liv.stripe]);
  }
  bands.push([y, d + 0.35, 1, 0.94, spec.castle ? liv.trim : liv.hull], [d + 0.35, d + BULWARK - 0.14, 0.94, 0.92, liv.trim]);
  const stations: number[] = [];
  // Closer together round the curve of the bow.
  for (let i = 0; i <= 44; i++) for (let k = 0; k < (i < 36 || i === 44 ? 1 : 4); k++) stations.push(-L / 2 + (L * (i + k / 4)) / 44);
  const parts: THREE.BufferGeometry[] = [];
  const quads = (q: THREE.Vector3[][], color: string) => {
    const p: number[] = [];
    for (const [a, b, c, e] of q) for (const k of [a, b, c, a, c, e]) p.push(k.x, k.y, k.z);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    parts.push(paint(geo, color));
  };
  const strakes = bands.flatMap(([y0, y1, w0, w1, color], b): typeof bands => {
    const n = b ? Math.max(1, Math.round((y1 - y0) / SIDE_PLANK)) : 1;
    return Array.from({ length: n }, (_, k) => {
      const tone = new THREE.Color(color).multiplyScalar(n > 1 ? [1, 0.86, 1.06, 0.92][(k * 3 + b) % 4] : 1);
      const at = (t: number, lo: number, hi: number) => lo + (hi - lo) * t;
      return [at(k / n, y0, y1), at((k + 1) / n, y0, y1), at(k / n, w0, w1), at((k + 1) / n, w0, w1), `#${tone.getHexString()}`];
    });
  });
  for (let [y0, y1, w0, w1, color] of strakes) {
    const q: THREE.Vector3[][] = [];
    for (let i = 0; i < stations.length - 1; i++) {
      const a = stations[i];
      const b = stations[i + 1];
      for (const s of [1, -1]) {
        const pt = (f: number, y: number, w: number) => {
          const q = fair(spec, f, y);
          return v(s * halfWidth(spec, f) * w * q.w, lift(spec, y, f), -q.f);
        };
        const face = [pt(a, y0, w0), pt(b, y0, w0), pt(b, y1, w1), pt(a, y1, w1)];
        q.push(s > 0 ? face : face.reverse());
      }
    }
    // Transom.
    const f = -L / 2;
    const hw = halfWidth(spec, f + 0.001);
    w0 *= fair(spec, f, y0).w;
    w1 *= fair(spec, f, y1).w;
    const [lo, hi] = [lift(spec, y0, f), lift(spec, y1, f)];
    q.push([v(-hw * w0, lo, -f), v(hw * w0, lo, -f), v(hw * w1, hi, -f), v(-hw * w1, hi, -f)]);
    quads(q, color);
  }

  // The deck. Its planks are drawn by the surface.
  const edge = (f: number, s: number) => v(s * halfWidth(spec, f) * 0.93, d + sheer(spec, f), -f);
  quads(stations.slice(1).map((b, i) => [edge(stations[i], -1), edge(stations[i], 1), edge(b, 1), edge(b, -1)]), DECK);

  // Gun ports: dark squares set just proud of the stripe.
  for (const deck of spec.decks.filter((k) => !k.pivot))
    for (let i = 0; i < deck.guns; i++) {
      const f = L * (deck.from + ((deck.to - deck.from) * i) / Math.max(1, deck.guns - 1));
      const { w, h } = portSize(deck);
      const out = sideAt(spec, f, deck.y);
      for (const s of [1, -1]) parts.push(box(0.16, h, w, s * out, lift(spec, deck.y, f), -f, '#14110f'));
    }

  // Stern gallery.
  const sw = halfWidth(spec, -L / 2 + 0.01);
  const sy = sternTop(spec);
  parts.push(box(sw * 1.9, 0.25, 0.5, 0, sy + 1.1, L / 2 + 0.2, liv.trim));
  const tiers = tierCount(spec) + (spec.castle > 3 ? 1 : 0);
  const lights = sternLights(sw);
  for (let t = 0; t < tiers; t++)
    for (const x of lights.at) parts.push(box(lights.w, lights.h, 0.2, x, sy - t * 2.2, L / 2 + 0.05, '#e8c87a'));
  if (spec.oldRig) {
    // Spritsail yard under the bowsprit, its canvas furled for action.
    const [sy0, sz] = [d + 4, -L * 0.62];
    parts.push(spar(v(-7, sy0, sz), v(7, sy0, sz), 0.13, 0.13));
    if (!spec.castle) parts.push(spar(v(-5.5, sy0 - 0.3, sz), v(5.5, sy0 - 0.3, sz), 0.4, 0.4, liv.sail));
    else {
      // A little mast at the very end of the bowsprit, with its own top and yard.
      const [ty, tz] = [d + 7.2, -L * 0.72];
      parts.push(spar(v(0, ty - 0.6, tz), v(0, ty + 7.5, tz), 0.24, 0.12), paint(new THREE.CylinderGeometry(1, 0.7, 0.7, 10).translate(0, ty + 0.9, tz), '#5d4630'));
      parts.push(spar(v(-3, ty + 5.2, tz - 0.3), v(3, ty + 5.2, tz - 0.3), 0.12, 0.12), spar(v(-2.4, ty + 4.95, tz - 0.3), v(2.4, ty + 4.95, tz - 0.3), 0.24, 0.24, liv.sail));
      // The long low beakhead.
      const head = (y: number, w: number, color: string) => parts.push(spar(v(0, d - y, -L * 0.46), v(0, d - y + 1, -L * 0.6), w, w * 0.6, color));
      head(2.6, 0.6, liv.wale);
      head(1.7, 0.35, '#c9a040');
      for (const s of [1, -1]) parts.push(spar(v(s * halfWidth(spec, L * 0.44), d - 0.3, -L * 0.44), v(s * 0.3, d - 0.9, -L * 0.6), 0.16, 0.12, '#c9a040'));
    }
  }

  // Deck furniture.
  const at = (f: number) => d + sheer(spec, f);
  if (spec.steam) {
    const { funnelF, wheelF } = spec.steam;
    parts.push(spar(v(0, d, -funnelF), v(0, d + 12, -funnelF), 1.35, 1.25, '#17181b', 20));
    parts.push(spar(v(0, d + 11.3, -funnelF), v(0, d + 12.2, -funnelF), 1.5, 1.5, '#2a2c30', 20));
    // The bridge: a walkway between the paddle boxes.
    if (paddles(spec)) parts.push(box(spec.beam + 4, 0.25, 1.8, 0, steamBridge(spec) - 0.125, -wheelF, '#8d6f48'));
  }
  // Pivot guns stand on a turntable on the centreline.
  for (const k of spec.decks.filter((q) => q.pivot))
    for (let i = 0; i < k.guns; i++) {
      const f = L * (k.from + ((k.to - k.from) * i) / Math.max(1, k.guns - 1));
      parts.push(paint(new THREE.CylinderGeometry(2.1, 2.1, 0.3, 16).translate(0, at(f) + 0.15, -f), '#4a4038'));
    }
  for (const { f, half } of hatches(spec)) parts.push(box(3, 0.45, half * 2, 0, at(f) + 0.2, -f, '#5d4630'));
  // The boats, on chocks that clear the gratings.
  if (!spec.steam) {
    const y = at(L * 0.13);
    const boats = deckBoats(spec);
    boats.forEach((b, i) => parts.push(shipsBoat(b.length, b.beam, i ? '#8a3b2c' : '#e0d6bd').translate(b.s, y + 0.6, -L * 0.13)));
    for (const k of [-0.27, 0.27]) parts.push(box(boats[0].beam + boats[1].beam, 0.7, 0.2, (boats[1].beam - boats[0].beam) / 2, y + 0.35, -L * 0.13 + k * boats[1].length, '#5d4630'));
  }
  parts.push(box(0.9, 1.3, 0.3, 0, at(-L * 0.36) + 0.7, L * 0.36, SPAR));

  // The stem, following the curve of the bow down to the water.
  const stem = (y: number) => v(0, lift(spec, y, L / 2), -fair(spec, L / 2, y).f - 0.1);
  for (let i = 0; i < 6; i++) parts.push(spar(stem(-1.5 + ((d + 1.8) * i) / 6), stem(-1.5 + ((d + 1.8) * (i + 1.1)) / 6), 0.34, 0.34, liv.wale));
  // Bowsprit, figurehead and mast stumps (which stay when a mast goes).
  const girth = mastRadius(Math.max(...spec.masts.map((m) => m.height)));
  parts.push(spar(v(0, d + 0.9, -L * 0.44), spec.rig === 'lateen' ? v(0, d + 2.6, -L * 0.66) : v(0, d + 7.5, -L * 0.74), girth, girth * 0.45));
  parts.push(spar(v(0, d - 0.8, -L * 0.49), v(0, d + 1.2, -L * 0.54), 0.55, 0.3, liv.trim));
  for (const m of spec.masts) parts.push(spar(v(0, d, -m.f), v(0, d + 2.6, -m.f), mastRadius(m.height) * 1.1, mastRadius(m.height) * 1.03));
  return mergeGeometries(parts);
}

/** An armoured raft a foot and a half out of the water, with next to nothing on it. */
function buildRaft(spec: ShipSpec, liv: Livery): THREE.BufferGeometry {
  const { length: L, deckHeight: d, steam } = spec;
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
  const z = -spec.pilotF;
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

/** A steel hull with a wooden deck, a tower of bridges, and a raked funnel. */
function buildSteel(spec: ShipSpec, liv: Livery): THREE.BufferGeometry {
  const { length: L, deckHeight: d } = spec;
  const parts: THREE.BufferGeometry[] = [];
  const N = 72;
  const at = (i: number) => -L / 2 + (L * i) / N;
  const top = (f: number) => d + steelSheer(spec, f);
  const quads = (q: THREE.Vector3[][], color: string) => {
    const p = q.flatMap(([a, b, c, e]) => [a, b, c, a, c, e].flatMap((k) => [k.x, k.y, k.z]));
    parts.push(paint(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3)), color));
  };
  const grey = liv.hull;
  const bands: [number, number, number, number, string][] = [
    [-4, 0.3, 0.8, 0.95, '#5f2822'],
    [0.3, 1.3, 0.95, 0.97, '#191a1b'],
    [1.3, d + 0.25, 0.97, 1, grey],
  ];
  for (const [y0, y1, w0, w1, color] of bands) {
    const q: THREE.Vector3[][] = [];
    for (let i = 0; i < N; i++)
      for (const s of [1, -1]) {
        const pt = (f: number, y: number, w: number) => v(s * halfWidth(spec, f) * w, y + steelSheer(spec, f) * clamp(y / d, 0, 1), -f);
        const face = [pt(at(i), y0, w0), pt(at(i + 1), y0, w0), pt(at(i + 1), y1, w1), pt(at(i), y1, w1)];
        q.push(s > 0 ? face : face.reverse());
      }
    quads(q, color);
  }
  const hw = halfWidth(spec, -L / 2 + 0.01);
  quads([[v(-hw, 0, L / 2), v(hw, 0, L / 2), v(hw, top(-L / 2), L / 2), v(-hw, top(-L / 2), L / 2)]], grey);
  // Planked amidships, bare steel at the ends.
  const works = worksOf(spec);
  const tones = ['#a98c60', '#a18458', '#b09468', '#9c8056'];
  for (let k = 0; k < 14; k++) {
    const wood: THREE.Vector3[][] = [];
    const steel: THREE.Vector3[][] = [];
    for (let i = 0; i < N; i++) {
      const pt = (f: number, u: number) => v((u * 2 - 1) * halfWidth(spec, f) * 0.985, top(f), -f);
      ((works && !works.planked) || at(i) > L * 0.36 || at(i) < -L * 0.37 ? steel : wood).push([pt(at(i), k / 14), pt(at(i), (k + 1) / 14), pt(at(i + 1), (k + 1) / 14), pt(at(i + 1), k / 14)]);
    }
    quads(wood, tones[(k * 5) % 4]);
    quads(steel, liv.stripe);
  }

  if (works) return mergeGeometries([...parts, ...upperworks(spec, liv, works)]);

  const pillar = (r0: number, r1: number, h: number, y: number, f: number, color: string, x = 0) =>
    parts.push(paint(new THREE.CylinderGeometry(r1, r0, h, 24).translate(x, y + h / 2, -f), color));
  for (const t of spec.turrets) pillar(t.radius * 0.86, t.radius * 0.86, t.base + 1, d - 1, t.f, grey);
  for (const m of spec.secondary) pillar(m.radius * 0.8, m.radius * 0.8, m.y - d - 0.6, d - 0.4, m.f, grey, m.s);
  const block = (w: number, h: number, len: number, y: number, f: number, color = grey) => parts.push(box(w, h, len, 0, d + y + h / 2, -f, color));
  // Deckhouses, stepped like a cake.
  block(19, 3.6, 66, 0, -14);
  block(14, 3.2, 48, 3.6, -13, liv.trim);
  block(9, 2.4, 9, 0, 27);
  // The bridge tower.
  const F = 8;
  for (let i = 0; i < 9; i++) {
    const r = 5.4 - i * 0.34;
    pillar(r, r * 0.97, 2.7, d + 5 + i * 2.7, F - i * 0.12, i % 2 ? liv.trim : grey);
    if (i > 1) pillar(r * 1.04, r * 1.04, 0.55, d + 6.5 + i * 2.7, F - i * 0.12, '#15181a');
  }
  // The gallery you steer from, with its screen.
  pillar(BRIDGE.gallery, BRIDGE.gallery, 0.25, d + BRIDGE.floor - 0.25, BRIDGE.f, liv.trim);
  parts.push(paint(new THREE.CylinderGeometry(BRIDGE.gallery, BRIDGE.gallery, 1.1, 24, 1, true).translate(0, d + BRIDGE.floor + 0.55, -BRIDGE.f), grey));
  block(13, 2, 2.6, 29.6, F - 1);
  block(4.5, 2.6, 4.5, 31.4, F - 1, liv.trim);
  parts.push(spar(v(0, d + 33, -F + 1), v(0, d + 39, -F + 1), 0.25, 0.1, grey));
  // Funnel, raked aft, with its cap.
  const u = spec.steam!.funnelF;
  parts.push(spar(v(0, d + 4, -u - 2), v(0, d + 23, -u + 5), 4.7, 4, grey));
  parts.push(spar(v(0, d + 20.6, -u + 4.1), v(0, d + 23.4, -u + 5.15), 4.2, 4.15, '#161718'));
  for (const s of [-1, 1]) {
    // Searchlights, boats and light anti-aircraft guns.
    for (const f of [-9, -17, -25]) pillar(1.1, 1.1, 1.6, d + 8.5, f, liv.trim, s * 6.4);
    for (const f of [30, 13, -34, -52, -84, 84]) {
      const x = f > 80 || f < -80 ? 3 : Math.min(halfWidth(spec, f) - 3, 13);
      pillar(1.5, 1.5, 0.9, top(f), f, liv.trim, s * x);
      parts.push(spar(v(s * x, top(f) + 1, -f), v(s * (x + 1.3), top(f) + 1.9, -f), 0.06, 0.04, '#1d1f21'));
    }
    // Anchor chains, breakwater, catapults.
    parts.push(box(0.5, 0.25, 24, s * 2.1, top(100) - 0.1, -98, '#22262a'));
    parts.push(box(13, 1.6, 0.5, s * 5.4, top(80) + 0.6, -78, grey).rotateY(0));
    parts.push(box(1.5, 1.1, 18, s * 8.4, top(-108) + 0.9, 108, liv.trim));
  }
  // Mainmast tripod leaning aft, and the after control tower.
  for (const x of [-3, 0, 3]) parts.push(spar(v(x, d + 6, x ? 29 : 34), v(0, d + 27, 38), 0.45, 0.3, grey));
  parts.push(spar(v(0, d + 27, 38), v(0, d + 37, 41), 0.28, 0.12, grey), spar(v(-7, d + 27, 38), v(7, d + 27, 38), 0.2, 0.2, grey));
  pillar(3.2, 2.7, 8, d + 5.5, -37, grey);
  block(9, 1.3, 1.9, 13.4, -37, liv.trim);
  // Aircraft crane and ensign staff at the stern.
  parts.push(spar(v(0, top(-126), 126), v(0, top(-126) + 9, 131), 0.4, 0.25, grey));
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

/**
 * A muzzle-loading gun, one unit long with its muzzle at +x, and as thick as its muzzle is one unit through:
 * cascabel, base ring, two reinforces stepping down to the chase, the swell of the muzzle, the bore and the trunnions.
 */
function cannon(): THREE.BufferGeometry {
  const profile: [number, number][] = [
    [0, -0.6], [0.42, -0.592], [0.55, -0.57], [0.5, -0.55], [0.32, -0.535], [0.95, -0.515],
    [1.62, -0.5], [1.62, -0.482], [1.5, -0.478], [1.4, -0.2], [1.5, -0.196], [1.5, -0.182], [1.32, -0.178],
    [1.24, 0.05], [1.32, 0.054], [1.32, 0.066], [1.16, 0.07], [0.93, 0.4], [1.0, 0.43], [1.24, 0.468], [1.26, 0.488], [1.08, 0.5], [0.52, 0.5],
  ];
  const tube = paint(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 12), '#ffffff');
  const bore = paint(new THREE.CylinderGeometry(0.52, 0.52, 0.02, 12).translate(0, 0.489, 0), '#050505');
  const trunnions = paint(new THREE.CylinderGeometry(0.5, 0.5, 4.1, 8).rotateX(Math.PI / 2).translate(0, -0.07, 0), '#ffffff');
  return mergeGeometries([tube, bore, trunnions]).rotateZ(-Math.PI / 2);
}

/** A built-up naval rifle lying along -z, its breech at the origin: hoops stepping down to the chase, and a slight swell at the muzzle. */
function rifle(length: number, bore: number, color: string): THREE.BufferGeometry {
  const r = (k: number) => k * bore;
  const profile: [number, number][] = [
    [r(0.98), 0], [r(0.98), 0.16], [r(0.86), 0.165], [r(0.84), 0.36], [r(0.74), 0.365], [r(0.68), 0.6], [r(0.62), 0.605],
    [r(0.5), 0.955], [r(0.56), 0.97], [r(0.56), 1], [r(0.3), 1],
  ];
  const tube = paint(new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y * length)), 16), color);
  const dark = paint(new THREE.CylinderGeometry(r(0.3), r(0.3), 0.05, 12).translate(0, length - 0.06, 0), '#050505');
  return mergeGeometries([tube, dark]).rotateX(-Math.PI / 2);
}

interface MastView {
  root: THREE.Group;
  yards: THREE.Group;
  sails: { mesh: THREE.Object3D; setAt: number }[];
  cloth: THREE.MeshStandardMaterial;
  fallen: number;
  fallSide: number;
}

const MAX_HOLES = 220;

/** A ragged black hole with torn, pale wood round it, facing +z. */
function holeShape() {
  const pos: number[] = [];
  const col: number[] = [];
  const tri = (c: string, ...p: [number, number, number][]) => {
    const k = new THREE.Color(c);
    for (const q of p) {
      pos.push(...q);
      col.push(k.r, k.g, k.b);
    }
  };
  const N = 11;
  const at = (i: number, r: number, z: number): [number, number, number] => [Math.cos((i / N) * 6.283) * r, Math.sin((i / N) * 6.283) * r, z];
  const out = Array.from({ length: N }, (_, i) => 0.42 + 0.16 * ((i * 7) % 5) / 4);
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    tri('#060403', [0, 0, 0.03], at(i, out[i], 0.03), at(j, out[j], 0.03));
    // Splinters stand out from the edge.
    tri(i % 3 ? '#8f6a42' : '#5a4028', at(i - 0.1, out[i] * 0.95, 0.02), at(i + 0.85, out[j] * 0.95, 0.02), at(i + 0.4, 0.62 + 0.2 * ((i * 5) % 4) / 3, 0.06));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

const smooth = (t: number) => {
  const k = clamp(t, 0, 1);
  return k * k * (3 - 2 * k);
};

export class ShipModel {
  readonly root = new THREE.Group();
  private masts: MastView[] = [];
  private barrels: Record<Side, THREE.InstancedMesh>;
  private recoil: Record<Side, number[]>;
  private flag: THREE.Mesh;
  private flagBase: Float32Array;
  private brace = 0;
  /** How far a blow has knocked her over, and how fast she is still going. */
  private knock = 0;
  private knocking = 0;
  private wheels: { side: Side; wheel: THREE.Mesh; cover: THREE.Mesh }[] = [];
  private gunhouses: { root: THREE.Group; guns: THREE.Mesh[]; out: number; kick: number }[] = [];
  private small: THREE.Group[] = [];
  private t = Math.random() * 10;
  /** Small work that is only worth drawing close to. */
  private fine: THREE.Object3D[] = [];
  readonly crew: CrewModel;
  private pennant: THREE.Object3D | null = null;
  private hull: THREE.Mesh;
  private small3: THREE.Mesh;
  private holes: THREE.InstancedMesh | null = null;
  private holed = 0;
  /** Once her back is broken: each part, the plane it is cut off at, and how she was before. */
  private halves: { part: THREE.Group; end: 1 | -1; middle: number; long: number; cut: THREE.Plane; local: THREE.Plane }[] = [];

  constructor(
    readonly ship: Ship,
    liv: Livery,
  ) {
    const spec = ship.spec;
    const wood = weathered(spec.form === 'timber' ? 'timber' : 'metal');
    const hull = new THREE.Mesh({ raft: buildRaft, steel: buildSteel, timber: buildHull }[spec.form](spec, liv), wood);
    hull.castShadow = hull.receiveShadow = true;
    this.hull = hull;
    this.root.add(hull);
    this.root.rotation.order = 'YXZ';
    const { solid, lines } = hullDetail(spec, liv);
    const small = new THREE.Mesh(solid, wood);
    small.receiveShadow = true;
    this.small3 = small;
    const ropes = new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ color: spec.form === 'steel' ? 0xb9c0c2 : 0x1b1612, transparent: true, opacity: 0.6 }));
    this.crew = new CrewModel(ship, crewSpots(spec), liv.flag[0]);
    this.addFine(this.root, small, ropes, this.crew.group);

    const barrelGeo = cannon();
    // Before iron founding was trusted, great guns were cast in bronze.
    const iron = new THREE.MeshStandardMaterial(spec.year < 1700
      ? { color: '#8a6a34', roughness: 0.42, metalness: 0.55, vertexColors: true }
      : { color: BRASS, roughness: 0.46, metalness: 0.45, vertexColors: true });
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
    const steel = new THREE.MeshStandardMaterial({ color: '#1b1c1e', roughness: 0.5, metalness: 0.4 });
    for (const t of spec.turrets) spec.form === 'raft' ? this.buildTurret(spec, t, liv, wood, steel) : this.buildGreatTurret(spec, t, liv, wood);
    for (const m of spec.secondary) this.buildSmallMount(m, liv, wood);
    const sticks = spec.form === 'timber' ? { pole: weathered('timber', 'up'), yard: weathered('timber', 'athwart') } : { pole: wood, yard: wood };
    spec.masts.forEach((_, i) => this.masts.push(this.buildMast(i, liv, wood, sticks)));

    const fly = ensign(spec);
    const flagGeo = new THREE.PlaneGeometry(fly, fly * 0.64, 10, 3).translate(fly / 2, 0, 0);
    this.flagBase = Float32Array.from(flagGeo.getAttribute('position').array);
    this.flag = new THREE.Mesh(
      flagGeo,
      new THREE.MeshStandardMaterial({ map: flagTexture(liv.flag), side: THREE.DoubleSide, roughness: 0.9 }),
    );
    this.flag.castShadow = true;
    const works = worksOf(spec);
    if (works) this.flag.position.set(0, spec.deckHeight + works.masts[works.masts.length - 1].top * 0.86, -works.masts[works.masts.length - 1].f + 0.3);
    else if (spec.form === 'steel') this.flag.position.set(0, spec.deckHeight + 34, 40);
    else if (spec.form === 'raft') this.flag.position.set(0, spec.deckHeight + 6.2, spec.length * 0.45);
    else this.flag.position.set(0, spec.deckHeight + 9, spec.length * 0.5);
    this.root.add(this.flag);
  }

  /** Puts small work on a wrapper of its own, so hiding it doesn't upset anything else that shows or hides. */
  private addFine(parent: THREE.Object3D, ...things: THREE.Object3D[]) {
    const g = new THREE.Group();
    g.add(...things);
    parent.add(g);
    this.fine.push(g);
  }

  setFine(on: boolean) {
    if (this.halves.length) return;
    for (const g of this.fine) g.visible = on;
  }

  /** Great guns in a wedge of armour, drawn pointing at the bow. */
  private buildGreatTurret(spec: ShipSpec, t: TurretSpec, liv: Livery, wood: THREE.Material) {
    const { f, radius: R, height: H, barrel } = t;
    const root = new THREE.Group();
    root.position.set(t.s ?? 0, spec.deckHeight + t.base, -f);
    // Everything in proportion to Yamato's.
    const q = R / 7.6;
    const slab = (k: number, y0: number, y1: number, color: string) => {
      const pts = [[-0.62, 0.95], [0.62, 0.95], [0.9, 0.25], [0.84, -1.15], [-0.84, -1.15], [-0.9, 0.25]].map(([x, y]) => new THREE.Vector2(x * R * k, y * R * k));
      return paint(new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: y1 - y0, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y0, 0), color);
    };
    const house = new THREE.Mesh(
      mergeGeometries([
        slab(1, 0, H * 0.8, liv.hull), slab(0.92, H * 0.8, H, liv.trim), box(R * 2.15, 1.1 * q, 1.5 * q, 0, H * 0.85, R * 0.72, liv.hull),
        // Rangefinder lenses, sighting hoods, roof plates, ladders and a dark skirt.
        ...[-1, 1].flatMap((k) => [
          box(0.5 * q, 0.8 * q, 0.9 * q, k * R * 1.08, H * 0.85, R * 0.72 - 0.5 * q, '#15181a'),
          box(q, 0.6 * q, 1.4 * q, k * R * 0.5, H + 0.25 * q, -R * 0.35, liv.hull),
          box(0.7 * q, 0.3 * q, 0.12, k * R * 0.5, H + 0.3 * q, -R * 0.35 - 0.72 * q, '#101214'),
          box(0.1, H * 0.75, 0.6, k * R * 0.88, H * 0.4, R * 0.35, '#3c4246'),
          box(R * 0.05, 0.05, R * 1.7, k * R * 0.28, H + 0.02, R * 0.05, '#3c4246'),
        ]),
        box(R * 1.5, 0.05, 0.14, 0, H + 0.02, R * 0.1, '#3c4246'),
        slab(1.02, -0.15, 0.15, '#2a2e31'),
        // Light triple mounts on the roof of the raised ones.
        ...(!worksOf(spec) && (t.base > 2 || f < 0) ? [-1, 1].flatMap((k) => [
          paint(new THREE.CylinderGeometry(1.5, 1.5, 0.9, 12).translate(k * R * 0.45, H + 0.45, R * 0.35), liv.trim),
          ...[-0.35, 0, 0.35].map((q) => spar(v(k * R * 0.45 + q, H + 1, R * 0.35), v(k * R * 0.45 + q, H + 1.9, R * 0.35 - 1.3), 0.06, 0.04, '#1d1f21')),
        ]) : []),
      ]),
      wood,
    );
    house.castShadow = house.receiveShadow = true;
    root.add(house);
    const length = barrel + 3 * q;
    const out = -(R * 0.95 + length / 2 - 2.5 * q);
    const mine = this.ship.guns[1].filter((g) => g.mount === spec.turrets.indexOf(t));
    const bore = Math.cbrt(mine[0].shot / 2998);
    const guns = mine.map((_, i) => {
      const k = i - (mine.length - 1) / 2;
      const tube = rifle(length, bore, liv.hull).translate(0, 0, length / 2);
      const bag = paint(new THREE.CylinderGeometry(0.95 * bore, 1.15 * bore, 2.4 * q, 14).rotateX(-Math.PI / 2).translate(0, 0, length / 2 - 2 * q), '#cfc6b0');
      const m = new THREE.Mesh(mergeGeometries([tube, bag]), wood);
      m.position.set(k * t.gap, H * 0.45, out);
      m.castShadow = true;
      root.add(m);
      return m;
    });
    this.root.add(root);
    this.gunhouses.push({ root, guns, out, kick: 3 * q });
  }

  private buildSmallMount(m: SecondarySpec, liv: Livery, wood: THREE.Material) {
    const R = m.radius;
    const parts = [box(R * 1.6, R * 0.7, R * 1.9, 0, 0, R * 0.1, liv.hull), box(R * 1.4, 0.2, R * 1.6, 0, R * 0.38, R * 0.1, liv.trim)];
    for (let i = 0; i < m.guns; i++) {
      const x = (i - (m.guns - 1) / 2) * R * 0.42;
      parts.push(spar(v(x, 0.1, -R * 0.7), v(x, 0.5, -R * 0.7 - R * 1.7), m.shot > 60 ? 0.26 : m.shot < 20 ? 0.07 : 0.15, m.shot > 60 ? 0.17 : m.shot < 20 ? 0.05 : 0.1, liv.hull));
    }
    parts.push(box(R * 0.3, 0.3, R * 0.4, -R * 0.45, R * 0.55, 0, liv.hull), box(R * 0.3, 0.3, R * 0.4, R * 0.45, R * 0.55, 0, liv.hull), box(R * 1.62, 0.12, 0.1, 0, -0.1, -R * 0.86, '#2a2e31'), box(R * 0.5, R * 0.45, 0.1, 0, -0.1, R * 1.06, '#3c4246'));
    const mesh = new THREE.Mesh(mergeGeometries(parts), wood);
    mesh.castShadow = true;
    const root = new THREE.Group();
    root.position.set(m.s, m.y, -m.f);
    root.add(mesh);
    this.root.add(root);
    this.small.push(root);
  }

  private buildTurret(spec: ShipSpec, t: TurretSpec, liv: Livery, wood: THREE.Material, iron: THREE.Material) {
    const { f, radius: R, height: H } = t;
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
    const guns = [-1.05, 1.05].map((x) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.42, 3, 12).rotateX(-Math.PI / 2), iron);
      m.position.set(x, 1.25, -R);
      m.castShadow = true;
      root.add(m);
      return m;
    });
    this.root.add(root);
    this.gunhouses.push({ root, guns, out: -R, kick: 0 });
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
      // A gilt sunburst on the outer face of the box.
      const rays = Array.from({ length: 9 }, (_, i) => box(0.12, R * 0.62, 0.24, 0, R * 0.62, 0, i % 2 ? '#c9a040' : '#e8e0cc').rotateX(((i - 4) / 9) * Math.PI).translate(side * 1.72, 0, 0));
      const cover = new THREE.Mesh(mergeGeometries([...rays, half(1.1, 0.3, '#c9a040').translate(side * 1.7, 0, 0), half(R + 0.5, 3, liv.hull), half(R + 0.65, 0.3, liv.stripe).translate(side * 1.5, 0, 0), sill]), wood);
      cover.position.copy(wheel.position);
      cover.castShadow = cover.receiveShadow = true;
      this.root.add(wheel, cover);
      this.wheels.push({ side, wheel, cover });
    }
  }

  private buildMast(i: number, liv: Livery, wood: THREE.Material, sticks: { pole: THREE.Material; yard: THREE.Material }): MastView {
    const spec = this.ship.spec;
    const lateen = spec.rig === 'lateen' || (spec.castle > 0 && i === 2);
    const m = spec.masts[i];
    const d = spec.deckHeight;
    const H = m.height - d;
    const root = new THREE.Group();
    root.position.set(0, d + 2.4, -m.f);
    const yards = new THREE.Group();
    const cloth = translucent(new THREE.MeshStandardMaterial({
      color: liv.sail,
      roughness: 0.95,
      side: THREE.DoubleSide,
      map: sailMap(),
      alphaMap: holeMap(),
      alphaTest: 0.01,
      emissive: liv.sail,
      emissiveIntensity: 0.06,
    }));
    const r = mastRadius(m.height);
    const top = topSize(H);
    const poles = lateen ? [spar(v(0, 0, 0), v(0, H * 0.82, -1), r, r * 0.5)] : [
      spar(v(0, 0, 0), v(0, H * 0.5, 0.3), r, r * 0.8),
      spar(v(0, H * 0.45, -0.1), v(0, H * 0.78, 0.2), r * 0.6, r * 0.45),
      spar(v(0, H * 0.74, 0), v(0, H - 2.4, 0.3), r * 0.36, r * 0.18),
      box(top.breadth, 0.2, top.length, 0, H * 0.47, 0, '#5d4630'),
      box(top.breadth * 0.5, 0.15, top.length * 0.5, 0, H * 0.76, 0, '#5d4630'),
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
    plan.forEach(([y, drop, across, foot, setAt], n) => {
      const w = k * across;
      const thick = yardRadius(w, n);
      if (i === 2 && spec.barque) return;
      yardParts.push(spar(v(-w / 2, H * y, -0.8), v(0, H * y, -0.8), thick * 0.45, thick), spar(v(w / 2, H * y, -0.8), v(0, H * y, -0.8), thick * 0.45, thick));
      if (i === 2 && n === 0) return; // the mizzen carries a spanker instead of a course
      addSail(sailGeometry(w * 0.93, k * foot * 0.93, H * drop), setAt, yards, H * y - 0.2, -0.95);
    });
    if (yardParts.length) {
      const mesh = new THREE.Mesh(mergeGeometries(yardParts), sticks.yard);
      mesh.castShadow = true;
      yards.add(mesh);
    }
    if (lateen) {
      // One long yard slung fore and aft, with a triangular sail beneath it.
      const up = i === 2 ? spec.castle * 0.75 : 0;
      const tack = v(0, 0.8 + up, -H * 0.42);
      const peak = v(0, H * (up ? 0.98 : 1.12), H * 0.34);
      poles.push(spar(tack, peak, r * 0.7, r * 0.3));
      addSail(triangle(tack, peak, v(1.1, 1.6 + up, H * 0.46)), i === 2 ? 2 : 1, root);
    }

    if (i === 0 && spec.castle) {
      // No jibs yet: a square spritsail hangs under the bowsprit instead.
      const sprit = new THREE.Group();
      sprit.position.set(0, 1.5, -(spec.length * 0.62 - m.f));
      addSail(sailGeometry(12.5, 12.5, 4.6), 2, sprit);
      sails[sails.length - 1].mesh.userData.square = true;
      root.add(sprit);
    } else if (i === 0 && !lateen) {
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
      if (spec.oldRig) poles.push(spar(v(0, H * 0.34, 0.5), v(0, H * 0.34 - 4.5, -5.5), r * 0.5, r * 0.3));
      poles.push(spar(v(0, 2.2, 0.5), v(0, 2.8, reach + 1), r * 0.55, r * 0.35), spar(v(0, H * 0.34, 0.5), v(0, H * 0.58, reach * 0.76), r * 0.5, r * 0.3));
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

    const fine = mastDetail(spec, i, plan.map(([y, , across], n) => ({ y: H * y, half: (k * across) / 2, sail: n })));
    const fittings = new THREE.Mesh(fine.solid, wood);
    const rope = () => new THREE.LineBasicMaterial({ color: 0x1b1612, transparent: true, opacity: 0.42 });
    this.addFine(root, fittings, new THREE.LineSegments(fine.lines, rope()));
    if (fine.yardSolid) this.addFine(yards, new THREE.Mesh(fine.yardSolid, wood), new THREE.LineSegments(fine.yardLines, rope()));
    if (i === Math.min(1, spec.masts.length - 1)) {
      // The long pennant of a ship in commission.
      const g = new THREE.BufferGeometry().setFromPoints([v(0, 0.35, 0), v(0, -0.35, 0), v(9, 0, 0.5)]);
      g.computeVertexNormals();
      this.pennant = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: liv.flag[1], side: THREE.DoubleSide, roughness: 0.9 }));
      this.pennant.position.set(0, H - 2.6, 0.3);
      root.add(this.pennant);
    }

    const pole = new THREE.Mesh(mergeGeometries(poles), sticks.pole);
    pole.castShadow = true;
    root.add(pole, yards);
    this.root.add(root);
    return { root, yards, sails, cloth, fallen: 0, fallSide: 1 };
  }

  kick(side: Side, gun: number) {
    // The smaller mounts keep no recoil.
    if (gun >= 0) this.recoil[side][gun] = 1;
  }

  /** Hands near you on deck step back to let you by. Call with null once you've gone. */
  makeWay(you: { f: number; s: number } | null) {
    this.crew.hands.you = you;
  }

  private plain = false;
  /** Seen small in a crowd, she does without rigging, gun barrels, flag and fine shadows. */
  setPlain(on: boolean) {
    if (on === this.plain) return;
    this.plain = on;
    this.root.traverse((o) => {
      if (o instanceof THREE.LineSegments || o instanceof THREE.InstancedMesh || o === this.flag) o.visible = !on;
      if (o instanceof THREE.Mesh) {
        o.userData.cast ??= o.castShadow;
        o.castShadow = o.userData.cast && !on;
      }
    });
  }

  /** Struck on this side by shot of this weight: she shudders and rolls away from it. */
  jolt(side: number, weight: number) {
    this.knocking = clamp(this.knocking + side * 0.011 * (weight / 24) * (45 / this.ship.spec.length) ** 2, -0.3, 0.3);
  }

  update(dt: number, wind: Wind, ocean: Ocean, marks: Marks | null) {
    const h = Math.min(dt, 0.05);
    this.knocking += (-34 * this.knock - 3.4 * this.knocking) * h;
    this.knock += this.knocking * h;
    const s = this.ship;
    const spec = s.spec;
    this.t += dt;
    this.root.visible = s.status !== 'sunk';
    const d = s.death;
    if (d?.split != null && !this.halves.length) this.breakUp(d.split);

    // Ride the swell: sample under bow, stern and both beams.
    const sin = Math.sin(s.heading);
    const cos = Math.cos(s.heading);
    const q = spec.length * 0.35;
    const bow = ocean.height(s.x + sin * q, s.z - cos * q);
    const stern = ocean.height(s.x - sin * q, s.z + cos * q);
    // The sea lifting one side of her, less for a broad ship.
    const b = spec.beam * 0.7;
    const lean = Math.atan2(ocean.height(s.x + cos * b, s.z + sin * b) - ocean.height(s.x - cos * b, s.z - sin * b), b * 2) * 0.45;
    // She settles slowly, groaning from side to side, then goes all at once.
    const p = d?.progress ?? 0;
    const settle = d ? smooth(p / PLUNGE) : 0;
    const plunge = d ? clamp((p - PLUNGE) / (1 - PLUNGE), 0, 1) ** 2 : 0;
    const whole = !this.halves.length;
    const lurch = settle * (1 - plunge) * (0.02 * Math.sin(this.t * 0.55) + 0.012 * Math.sin(this.t * 1.3));
    const trim = d && whole ? -d.trim * (0.085 * settle + 0.85 * plunge) : 0;
    // Hit all down one side, she rolls right over.
    const list = d ? d.list * (0.3 * settle + (whole ? 1.3 * (1 - 0.6 * Math.abs(d.trim)) : 0.15) * plunge) + lurch : s.flood * 0.08 * (s.id % 2 ? 1 : -1);
    const tall = Math.max(spec.form === 'steel' ? topOf(spec) : 6, ...spec.masts.filter((_, i) => s.masts[i].standing).map((m) => m.height));
    const depth = settle * spec.deckHeight * 0.62 + (whole ? plunge * ((spec.length / 2) * Math.abs(Math.sin(trim)) + tall * Math.abs(Math.cos(trim) * Math.cos(list)) + 5) : 0);
    this.root.position.set(s.x, (bow + stern) / 2 - s.flood * 1.7 - depth, s.z);
    this.root.rotation.set(Math.atan2(bow - stern, q * 2) * 0.9 * (1 - plunge) + trim, -s.heading, -((s.heel + s.roll) * (1 - settle * 0.7) + list) + this.knock + lean);
    for (const h of this.halves) this.poseHalf(h, p);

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
        const square = sail.mesh.parent === m.yards || sail.mesh.userData.square;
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

    this.crew.update(dt, marks);
    if (this.pennant) this.pennant.rotation.y = -(to - Math.PI / 2) + Math.sin(this.t * 3) * 0.12;

    for (const w of this.wheels) {
      const hp = s.wheels[w.side];
      w.wheel.rotation.x -= dt * 1.7 * s.engine * (hp > 0 ? 1 : 0);
      // A wrecked wheel shows as a collapsed box.
      const sag = hp > 0 ? 1 : 0.45;
      w.cover.scale.y += (sag - w.cover.scale.y) * Math.min(1, dt * 3);
      w.wheel.visible = hp > 0;
    }
    this.gunhouses.forEach((h, k) => {
      h.root.rotation.y = -(s.turrets[k] - s.heading);
      const first = s.guns[1].findIndex((g) => g.mount === k);
      h.guns.forEach((m, i) => {
        const back = Math.max(this.recoil[1][first + i], this.recoil[-1][first + i]);
        // A monitor hauls her guns right in to load.
        m.position.z = h.out + (spec.form === 'raft' ? 1.6 * Math.max(back, s.guns[1][i].timer > 2 ? 0.9 : 0) : h.kick * back * back);
      });
    });
    this.small.forEach((g, i) => {
      g.rotation.y = -(s.secondary[i].bearing - s.heading);
      // A wrecked mount slumps in its ring.
      if (s.secondary[i].hp <= 0) {
        g.rotation.z = 0.28;
        g.position.y = spec.secondary[i].y - 0.7;
      }
    });
    if (!this.plain) for (const side of [-1, 1] as const) this.drawGuns(side, dt);
    if (!this.plain) this.drawFlag(dt, to);
  }

  /** Her back is broken. Each part keeps what stands on it, and the hull is drawn twice, cut at the break. */
  private breakUp(split: number) {
    const spec = this.ship.spec;
    const L = spec.length;
    for (const end of [1, -1] as const) {
      const middle = (split + (end * L) / 2) / 2;
      const part = new THREE.Group();
      part.position.z = -middle;
      const cut = new THREE.Plane();
      const mat = (this.hull.material as THREE.MeshStandardMaterial).clone();
      mat.clippingPlanes = [cut];
      mat.clipShadows = true;
      for (const from of [this.hull, this.small3]) {
        const m = new THREE.Mesh(from.geometry, mat);
        m.position.z = middle;
        m.castShadow = from.castShadow;
        m.receiveShadow = true;
        part.add(m);
      }
      // The torn end: charred decks and frames sticking out at all lengths.
      const torn: THREE.BufferGeometry[] = [];
      const hw = halfWidth(spec, split) * 0.9;
      const steel = spec.form === 'steel';
      for (let y = -1.5; y < spec.deckHeight; y += steel ? 2.2 : 1.5) torn.push(box(hw * 1.9, 0.3, 3, 0, y, 0, steel ? '#2b2422' : '#2a1c12'));
      for (let i = 0; i < 34; i++) {
        const out = 0.6 + Math.random() * (steel ? 4.5 : 3);
        torn.push(box(steel ? 0.5 : 0.3, 0.2 + Math.random() * (steel ? 1.8 : 0.7), out * 2, (Math.random() * 2 - 1) * hw, -1 + Math.random() * (spec.deckHeight + 1), 0, ['#1a1411', '#3b2a1c', steel ? '#4a4f52' : '#8a6238'][i % 3]));
      }
      const wreck = new THREE.Mesh(mergeGeometries(torn), this.hull.material);
      wreck.position.z = middle - split;
      wreck.castShadow = true;
      part.add(wreck);
      const on = (f: number) => (f - split) * end > 0;
      spec.turrets.forEach((t, i) => on(t.f) && this.carry(part, this.gunhouses[i].root, middle));
      spec.secondary.forEach((m, i) => on(m.f) && this.carry(part, this.small[i], middle));
      this.root.add(part);
      // Keep what lies on this part's side of the break.
      const local = new THREE.Plane(new THREE.Vector3(0, 0, -end), end * (middle - split));
      this.halves.push({ part, end, middle, long: L / 2 - end * split, cut, local });
    }
    this.hull.visible = this.small3.visible = false;
    if (this.holes) this.holes.visible = false;
    for (const g of this.fine) g.visible = false;
    for (const side of [-1, 1] as const) this.barrels[side].visible = false;
    for (const w of this.wheels) w.wheel.visible = w.cover.visible = false;
  }

  /** Leaves a hole in her side where a shot went in. The height is above the sea. */
  scar(x: number, y: number, z: number, size: number) {
    const { spec } = this.ship;
    if (this.halves.length || this.ship.status === 'sunk') return;
    const at = toLocal(this.ship, x, y, z);
    const L = spec.length;
    const f = clamp(at.f, -L * 0.48, L * 0.48);
    const h = clamp(at.y, 0.2, spec.deckHeight + 0.8);
    // Feel for the planking from outside: from astern or ahead for raking shot, otherwise from the beam.
    const raking = Math.abs(at.f) > L * 0.47;
    const side = at.s < 0 ? -1 : 1;
    const from = raking ? new THREE.Vector3(clamp(at.s, -spec.beam * 0.3, spec.beam * 0.3), h, -Math.sign(at.f) * L) : new THREE.Vector3(side * spec.beam, h, -f);
    const way = raking ? new THREE.Vector3(0, 0, Math.sign(at.f)) : new THREE.Vector3(-side, 0, 0);
    this.root.updateWorldMatrix(true, false);
    const hit = new THREE.Raycaster(from.applyMatrix4(this.root.matrixWorld), way.clone().transformDirection(this.root.matrixWorld)).intersectObject(this.hull, false)[0];
    if (!hit?.face) return;
    if (!this.holes) {
      this.holes = new THREE.InstancedMesh(holeShape(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }), MAX_HOLES);
      this.holes.count = 0;
      this.holes.frustumCulled = false;
      this.root.add(this.holes);
    }
    const n = hit.face.normal.clone();
    if (n.dot(way) > 0) n.negate();
    const o = new THREE.Object3D();
    o.position.copy(this.root.worldToLocal(hit.point)).addScaledVector(n, 0.05);
    o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.random() * 6.3));
    o.scale.set(size * (0.8 + Math.random() * 0.4), size * (0.8 + Math.random() * 0.4), 1);
    o.updateMatrix();
    // Past the limit, the oldest are forgotten.
    this.holes.setMatrixAt(this.holed++ % MAX_HOLES, o.matrix);
    this.holes.count = Math.min(MAX_HOLES, this.holed);
    this.holes.instanceMatrix.needsUpdate = true;
  }

  private carry(part: THREE.Group, thing: THREE.Object3D, middle: number) {
    part.add(thing);
    thing.position.z += middle;
  }

  /** The broken ends go down first, lifting bow and stern out of the water before each slides under. */
  private poseHalf(h: ShipModel['halves'][number], p: number) {
    // The end she was hit worst in goes first.
    const d = this.ship.death!;
    const q = clamp(p * (h.end * d.trim > 0 ? 1.15 : 1), 0, 1);
    const settle = smooth(q / PLUNGE);
    const plunge = clamp((q - PLUNGE) / (1 - PLUNGE), 0, 1) ** 2;
    const tilt = 0.2 * settle + 0.95 * plunge;
    h.part.rotation.set(h.end * tilt, 0, h.end * 0.12 * settle + d.list * 0.5 * plunge);
    h.part.position.set(0, -plunge * (h.long * 0.5 * Math.sin(tilt) + (this.ship.spec.form === 'steel' ? topOf(this.ship.spec) - 10 : 9) + 3), -h.middle - h.end * settle * this.ship.spec.length * 0.06);
    h.part.updateWorldMatrix(true, false);
    h.cut.copy(h.local).applyMatrix4(h.part.matrixWorld);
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
      const size = gunSize(spec.decks[g.deck]);
      const x = side * (sideAt(spec, g.f, g.y) + (RUN_OUT - 0.5) * size.length - inboard);
      if (g.mount >= 0) {
        mesh.setMatrixAt(i, mat.makeScale(0, 0, 0));
        return;
      }
      if (g.pivot) {
        const k = g.alive && engaged ? 1 : 0;
        mat.makeScale(side * k * size.length, k * size.muzzle, k * size.muzzle).setPosition(side * (0.6 - this.recoil[side][i]), lift(spec, g.y, g.f), -g.f);
        mesh.setMatrixAt(i, mat);
        return;
      }
      const y = lift(spec, g.y, g.f);
      const k = g.alive ? 1 : 0;
      mat.makeScale(side * k * size.length, k * size.muzzle, k * size.muzzle).setPosition(x, y, -g.f);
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
    // Lost ships go down with their colours flying, unless they struck first.
    if (this.ship.blownUp) this.flag.visible = false;
    if (this.ship.status === 'struck') {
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
