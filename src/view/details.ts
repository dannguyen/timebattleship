import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp } from '../sim/math';
import { halfWidth, tierCount, type ShipSpec } from '../sim/specs';
import { lightGuns } from './deck';
import { fair, SPAR, box, lift, paint, sheer, spar, v, sternTop } from './shapes';
import { quarterRail } from './walk';
import type { Livery } from './shipModel';

/* The small work on a ship: port lids, anchors, boats, rails, rigging and people. */

const GILT = '#c9a040';
const IRON = '#1c1b1a';
const PORT_RED = '#8d2a20';

type Solid = THREE.BufferGeometry;

class Lines {
  private p: number[] = [];
  seg(a: THREE.Vector3, b: THREE.Vector3) {
    this.p.push(a.x, a.y, a.z, b.x, b.y, b.z);
  }
  path(...pts: THREE.Vector3[]) {
    for (let i = 1; i < pts.length; i++) this.seg(pts[i - 1], pts[i]);
  }
  build() {
    return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
  }
}

const drum = (r: number, h: number, x: number, y: number, z: number, color: string, sides = 10, top = r) =>
  paint(new THREE.CylinderGeometry(top, r, h, sides).translate(x, y, z), color);
const ball = (r: number, x: number, y: number, z: number, color: string) => paint(new THREE.IcosahedronGeometry(r, 1).translate(x, y, z), color);

function surface(q: THREE.Vector3[][], color: string): Solid {
  const p = q.flatMap(([a, b, c, d]) => [a, b, c, a, c, d].flatMap((k) => [k.x, k.y, k.z]));
  return paint(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3)), color);
}

/** An open rowing boat with thwarts, keel at y = 0. */
export function shipsBoat(length: number, beam: number, color: string): Solid {
  const n = 10;
  const outer: THREE.Vector3[][] = [];
  const inner: THREE.Vector3[][] = [];
  const half = (t: number) => (beam / 2) * Math.max(0.06, 1 - Math.pow(Math.abs(t), t < 0 ? 2.4 : 5));
  const rim = (t: number) => 1 + 0.3 * t * t;
  for (let i = 0; i < n; i++) {
    const [a, b] = [(i / n) * 2 - 1, ((i + 1) / n) * 2 - 1];
    const z = (t: number) => (t * length) / 2;
    for (const s of [-1, 1]) {
      outer.push([v(0, 0, z(a)), v(0, 0, z(b)), v(s * half(b), rim(b), z(b)), v(s * half(a), rim(a), z(a))]);
      inner.push([v(0, 0.3, z(a)), v(0, 0.3, z(b)), v(s * half(b) * 0.86, rim(b), z(b)), v(s * half(a) * 0.86, rim(a), z(a))]);
    }
  }
  const parts = [surface(outer, color), surface(inner, '#5f4329')];
  for (const t of [-0.6, -0.25, 0.1, 0.45]) parts.push(box(half(t) * 1.8, 0.1, 0.35, 0, 0.8, (t * length) / 2, '#c9a978'));
  // Oars stowed along the thwarts.
  for (const x of [-0.25, 0.25]) parts.push(spar(v(x, 0.95, -length * 0.32), v(x, 0.95, length * 0.32), 0.06, 0.06, '#d8c094'));
  return mergeGeometries(parts);
}

/** Shank, stock, ring and arms, hanging with the crown down. */
function anchor(x: number, y: number, z: number, h: number): Solid[] {
  return [
    spar(v(x, y, z), v(x, y + h, z), 0.16, 0.13, IRON),
    spar(v(x, y + h * 0.9, z - h * 0.42), v(x, y + h * 0.9, z + h * 0.42), 0.17, 0.17, '#5d4630'),
    spar(v(x, y, z), v(x, y + h * 0.32, z - h * 0.4), 0.17, 0.08, IRON),
    spar(v(x, y, z), v(x, y + h * 0.32, z + h * 0.4), 0.17, 0.08, IRON),
  ];
}

const cache = new Map<string, { solid: Solid; lines: Solid }>();
/** Ships of a class in the same paint share one set. */
export function hullDetail(spec: ShipSpec, liv: Livery) {
  const key = `${spec.id}|${liv.hull}|${liv.stripe}|${liv.trim}`;
  let d = cache.get(key);
  if (!d) {
    const lines = new Lines();
    const parts = { timber, raft, steel }[spec.form](spec, liv, lines);
    cache.set(key, (d = { solid: mergeGeometries(parts), lines: lines.build() }));
  }
  return d;
}

function timber(spec: ShipSpec, liv: Livery, lines: Lines): Solid[] {
  const { length: L, deckHeight: d, beam: B } = spec;
  const parts: Solid[] = [];
  const at = (f: number) => d + sheer(spec, f);
  const hw = (f: number) => halfWidth(spec, clamp(f, -L / 2 + 0.01, L / 2 - 0.01));
  /** A moulding that follows the side of the ship. */
  const moulding = (y: number, h: number, out: number, color: string, from = -0.5, to = 0.47, w = 1) => {
    const q: THREE.Vector3[][] = [];
    const n = 30;
    for (let i = 0; i < n; i++)
      for (const s of [-1, 1]) {
        const p = (k: number, up: number, o: number) => {
          const f = L * (from + ((to - from) * k) / n);
          const c = fair(spec, f, y);
          return v(s * (hw(f) * w * c.w + o), lift(spec, y, f) + up, -c.f);
        };
        q.push([p(i, 0, out), p(i + 1, 0, out), p(i + 1, h, out), p(i, h, out)], [p(i, h, out), p(i + 1, h, out), p(i + 1, h, -0.15), p(i, h, -0.15)]);
      }
    parts.push(surface(q, color));
  };
  moulding(1.25, 0.28, 0.14, liv.wale);
  moulding(d + 0.3, 0.16, 0.16, spec.steam ? liv.trim : GILT, -0.5, 0.47, 0.96);
  moulding(d + 1.1, 0.14, 0.14, '#6b4a2c', -0.5, 0.47, 0.92);

  for (const deck of spec.decks.filter((k) => !k.pivot))
    for (let i = 0; i < deck.guns; i++) {
      const f = L * (deck.from + ((deck.to - deck.from) * i) / Math.max(1, deck.guns - 1));
      const y = lift(spec, deck.y, f);
      const open = deck.y > d;
      for (const s of [1, -1]) {
        if (open) {
          // Guns in the open stand on carriages with trucks.
          const x = s * (hw(f) - 1.5);
          parts.push(box(1.9, 0.45, 0.85, x, y - 0.4, -f, '#7d4028'), box(0.3, 0.35, 1.15, x - 0.6, y - 0.65, -f, IRON), box(0.3, 0.35, 1.15, x + 0.6, y - 0.65, -f, IRON));
        } else {
          // Lids triced up, painted red inside.
          const lid = (dy: number, color: string) =>
            paint(new THREE.BoxGeometry(0.95, 0.08, 1).translate(s * 0.48, dy, 0).rotateZ(s * 0.3).translate(s * (hw(f) + 0.06), y + 0.55, -f), color);
          parts.push(lid(0, liv.hull), lid(-0.08, PORT_RED));
        }
      }
    }

  // Channels: the ledges that spread the shrouds, with deadeyes along them.
  for (const m of spec.masts)
    for (const s of [1, -1]) {
      const x = hw(m.f - 2);
      parts.push(box(0.9, 0.16, 6, s * (x + 0.25), d + 0.8, -m.f + 2.6, '#3a2a1c'));
      for (let n = 0; n < 5; n++) {
        parts.push(box(0.16, 0.5, 0.3, s * x, d + 1.15, -m.f + 0.4 + n * 1.1, IRON));
        lines.seg(v(s * (x + 0.5), d + 0.8, -m.f + 0.4 + n * 1.1), v(s * (x + 0.05), d - 1.3, -m.f + 0.7 + n * 1.1));
      }
    }

  // Stern: glazing bars, quarter galleries, lanterns, carved taffrail and the rudder.
  const z = L / 2;
  const sw = hw(-z);
  const sy = sternTop(spec);
  const tiers = tierCount(spec) + (spec.castle > 3 ? 1 : 0);
  for (let t = 0; t < tiers; t++) {
    const y = sy - t * 2.2;
    for (let i = -2; i <= 2; i++) {
      const x = i * sw * 0.36;
      parts.push(box(0.09, 1.34, 0.1, x, y, z + 0.18, liv.trim), box(sw * 0.28, 0.09, 0.1, x, y + 0.1, z + 0.18, liv.trim), box(0.16, 1.6, 0.16, x + sw * 0.18, y, z + 0.2, GILT));
    }
    parts.push(box(sw * 1.95, 0.16, 0.4, 0, y - 0.9, z + 0.2, GILT));
    for (const s of [1, -1]) {
      const x = s * (hw(-L * 0.455) + 0.35);
      parts.push(box(1.1, 1.9, 3.4, x, y, L * 0.455, liv.hull), box(1.16, 0.95, 0.75, x, y + 0.1, L * 0.455 - 1, '#e8c87a'), box(1.16, 0.95, 0.75, x, y + 0.1, L * 0.455, '#e8c87a'), box(1.16, 0.95, 0.75, x, y + 0.1, L * 0.455 + 1, '#e8c87a'));
      parts.push(box(1.35, 0.16, 3.7, x, y + 1, L * 0.455, GILT));
    }
  }
  const taff = at(-z) + 1.25;
  parts.push(box(sw * 1.7, 0.2, 0.35, 0, taff, z, GILT), box(sw * 0.9, 0.5, 0.25, 0, taff + 0.25, z + 0.05, liv.trim), ball(0.45, 0, taff + 0.6, z + 0.05, GILT));
  for (const x of tiers > 1 ? [-sw * 0.6, 0, sw * 0.6] : [0]) {
    parts.push(spar(v(x, taff, z + 0.1), v(x, taff + 1.3, z + 0.9), 0.07, 0.07, IRON), drum(0.28, 0.8, x, taff + 1.7, z + 0.9, '#ffe2a0', 6, 0.42), drum(0.48, 0.3, x, taff + 2.2, z + 0.9, GILT, 6, 0.08));
  }
  parts.push(box(0.35, d * 0.75, 1.4, 0, d * 0.3, z + 0.75, liv.wale));
  parts.push(spar(v(0, taff - 0.5, z - 0.4), v(0, d + 14, z + 1), 0.13, 0.07));

  if (spec.castle) {
    // Carved and gilded from the waist aft: mouldings, and a row of figures under each.
    for (const [y, from, to] of [[d + 0.2, -0.5, 0.47], [d * 0.9, -0.5, -0.12], [d * 0.8, -0.5, -0.27]]) moulding(y, 0.22, 0.18, GILT, from, to, 0.99);
    for (let f = -L * 0.48; f < -L * 0.13; f += 1.25)
      for (const s of [1, -1]) {
        const y = lift(spec, d * 0.95, f) - 0.15;
        parts.push(box(0.24, 1, 0.36, s * (hw(f) * 0.97 + 0.1), y, -f, GILT), ball(0.24, s * (hw(f) * 0.97 + 0.14), y + 0.62, -f, '#e8c9a0'));
      }
    for (let i = -3; i <= 3; i++) parts.push(box(0.34, 1.3, 0.3, (i / 3) * sw * 0.8, taff - 0.9, z + 0.2, GILT), ball(0.28, (i / 3) * sw * 0.8, taff - 0.05, z + 0.25, '#e8c9a0'));
    // The royal arms.
    parts.push(box(sw * 0.7, 1.5, 0.3, 0, taff + 0.2, z + 0.15, liv.flag[0]), box(sw * 0.34, 1, 0.34, 0, taff + 0.2, z + 0.17, liv.flag[1]));
  }

  // Head: rails sweeping up to the figurehead, catheads and anchors.
  for (const s of [1, -1]) {
    for (const k of [0, 1]) {
      const pts = [v(s * hw(L * 0.45), d - 0.4 - k * 1.1, -L * 0.45), v(s * 1.3, d - 0.9 - k * 0.8, -L * 0.5), v(s * 0.3, d + 0.7 - k * 0.5, -L * 0.54)];
      parts.push(spar(pts[0], pts[1], 0.16, 0.14, GILT), spar(pts[1], pts[2], 0.14, 0.1, GILT));
    }
    const f = L * 0.415;
    const cx = hw(f) + 1.4;
    parts.push(spar(v(s * 1.2, at(f) + 0.9, -f), v(s * cx, at(f) + 1.3, -f - 1), 0.22, 0.2, '#5d4630'));
    parts.push(...anchor(s * (hw(f - 2) + 0.45), d * 0.35, -f + 2, 3.6));
    lines.seg(v(s * cx, at(f) + 1.2, -f - 1), v(s * (hw(f - 2) + 0.45), d * 0.35 + 3.6, -f + 2));
  }
  parts.push(drum(0.5, 1.7, 0, d + 1.5, -L * 0.54, GILT, 8, 0.28), ball(0.36, 0, d + 2.6, -L * 0.542, '#e8c9a0'), ball(0.38, 0, d + 2.8, -L * 0.538, GILT));

  // Gratings over the hatches, with shot racked round the coamings.
  for (const f of spec.steam ? [L * 0.18] : [L * 0.18, L * 0.08, -L * 0.14]) {
    const y = at(f) + 0.46;
    for (let i = -3; i <= 3; i++) parts.push(box(0.09, 0.08, 2.4, i * 0.42, y, -f, '#c8a878'), box(2.8, 0.08, 0.09, 0, y, -f + i * 0.36, '#c8a878'));
    for (let i = 0; i < 6; i++) for (const s of [1, -1]) parts.push(paint(new THREE.IcosahedronGeometry(0.15, 0).translate(s * 1.65, at(f) + 0.2, -f - 1 + i * 0.4), IRON));
  }
  // Capstan, galley chimney, belfry, wheel, binnacle and skylight.
  const cap = -L * 0.19;
  parts.push(drum(0.75, 1, 0, at(cap) + 0.5, -cap, '#7a5632', 10, 0.5), drum(0.85, 0.28, 0, at(cap) + 1.1, -cap, '#5d4630', 10));
  for (let i = 0; i < 3; i++) parts.push(box(4.4, 0.12, 0.14, 0, at(cap) + 1.1, 0, '#c8a878').rotateY((i * Math.PI) / 3).translate(0, 0, -cap));
  const gal = L * 0.255;
  parts.push(box(0.8, 1.3, 0.8, 1.1, at(gal) + 0.65, -gal, IRON), box(0.9, 0.35, 1.3, 1.1, at(gal) + 1.45, -gal - 0.2, IRON));
  const bf = L * 0.325;
  for (const s of [-0.7, 0.7]) parts.push(box(0.18, 2, 0.18, s, at(bf) + 1, -bf, liv.trim));
  parts.push(box(2, 0.2, 1, 0, at(bf) + 2.1, -bf, GILT), drum(0.34, 0.5, 0, at(bf) + 1.6, -bf, '#d9a93c', 8, 0.16));
  const wf = -L * 0.34;
  parts.push(paint(new THREE.TorusGeometry(0.75, 0.08, 5, 14).translate(0, at(wf) + 1.15, -wf - 0.3), '#6b4322'));
  for (let i = 0; i < 4; i++) parts.push(box(0.07, 2, 0.07, 0, 0, 0, '#6b4322').rotateZ((i * Math.PI) / 4).translate(0, at(wf) + 1.15, -wf - 0.3));
  parts.push(box(0.7, 1.1, 0.5, 0, at(wf) + 0.55, -wf - 1.9, '#7a5632'), box(0.4, 0.25, 0.3, 0, at(wf) + 1.2, -wf - 1.9, GILT));
  const sk = -L * 0.43;
  parts.push(box(2.2, 0.6, 2.4, 0, at(sk) + 0.3, -sk, '#7a5632'), box(1.9, 0.12, 2.1, 0, at(sk) + 0.64, -sk, '#b9cdd0'), box(0.1, 0.16, 2.2, 0, at(sk) + 0.68, -sk, '#7a5632'));

  // Hammocks stowed in the nettings along the waist, as a breastwork.
  for (let f = -L * 0.17; f < L * 0.26; f += 1.15)
    for (const s of [1, -1]) parts.push(box(0.5, 0.55, 0.95, s * (hw(f) * 0.92 - 0.05), at(f) + 1.45, -f, '#d9cfb4'));
  // Quarterdeck rail, with posts, and a way up at each side.
  const qd = -L * 0.215;
  const wide = quarterRail(spec);
  parts.push(box(wide * 2, 0.14, 0.2, 0, at(-L * 0.24) + 1.25, -qd, GILT));
  for (let i = -4; i <= 4; i++) parts.push(box(0.14, 1.2, 0.14, (i / 4) * wide, at(-L * 0.24) + 0.65, -qd, liv.trim));

  if (spec.steam) {
    const { funnelF: u, wheelF, wheelR } = spec.steam;
    for (const y of [3.5, 7, 10]) parts.push(drum(1.42, 0.16, 0, d + y, -u, '#3a3c40', 16));
    parts.push(spar(v(0, d, -u + 1.7), v(0, d + 11, -u + 1.7), 0.24, 0.24, '#b0703a'));
    for (const [x, q] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) lines.seg(v(x * 1.2, d + 10, -u + q), v(x * B * 0.42, d + 1, -u + q * 6));
    // Engine-room skylight, ventilators, and a boat in davits each side.
    parts.push(box(2.6, 0.9, 4, 0, d + 0.45, -wheelF + 5.5, '#7a5632'), box(2.2, 0.1, 3.6, 0, d + 0.95, -wheelF + 5.5, '#b9cdd0'));
    for (const s of [1, -1]) {
      parts.push(drum(0.32, 2.4, s * 2.6, d + 1.2, -u - 3, '#d9d2be', 8), paint(new THREE.SphereGeometry(0.62, 8, 6).translate(s * 2.6, d + 2.6, -u - 3.2), '#d9d2be'));
      const f = -L * 0.28;
      const x = s * (hw(f) + 1.5);
      parts.push(shipsBoat(8, 2, '#e8e0cc').translate(x, at(f) + 1.1, -f));
      for (const q of [-3, 3]) {
        parts.push(spar(v(s * hw(f), at(f) + 0.6, -f + q), v(s * (hw(f) + 0.4), at(f) + 4, -f + q), 0.11, 0.1, IRON), spar(v(s * (hw(f) + 0.4), at(f) + 4, -f + q), v(x, at(f) + 4.2, -f + q), 0.1, 0.08, IRON));
        lines.seg(v(x, at(f) + 4.2, -f + q), v(x, at(f) + 2.2, -f + q));
      }
    }
    // Rail along the bridge between the paddle boxes.
    const y = Math.max(d + 2.2, wheelR + 1.9);
    for (const q of [-0.85, 0.85]) {
      parts.push(box(B + 4, 0.08, 0.08, 0, y + 1.1, -wheelF + q, GILT));
      for (let i = -5; i <= 5; i++) parts.push(box(0.08, 1.1, 0.08, (i / 5) * (B / 2 + 1.9), y + 0.55, -wheelF + q, '#e8e0cc'));
    }
  }
  return parts;
}

function raft(spec: ShipSpec, liv: Livery, lines: Lines): Solid[] {
  const { length: L, deckHeight: d, turrets } = spec;
  const parts: Solid[] = [];
  const edge = (f: number) => halfWidth(spec, f);
  // Rivets along the armour shelf and down the deck seams.
  for (let f = -L * 0.47; f < L * 0.47; f += 0.9)
    for (const s of [1, -1]) parts.push(box(0.1, 0.06, 0.1, s * (edge(f) - 0.35), d + 0.07, -f, '#5a5f63'));
  for (let f = -L * 0.42; f < L * 0.43; f += 4.2)
    for (let x = -edge(f) * 0.85; x < edge(f) * 0.86; x += 1.1) parts.push(box(0.09, 0.05, 0.09, x, d + 0.07, -f + 0.25, '#5a5f63'));
  // Rubbing strakes along the side, coal scuttles and deadlights.
  const belt: THREE.Vector3[][] = [];
  for (const y of [-0.55, 0.05])
    for (let i = 0; i < 40; i++)
      for (const s of [1, -1]) {
        const [a, b] = [-L / 2 + (L * i) / 40, -L / 2 + (L * (i + 1)) / 40];
        belt.push([v(s * (edge(a) + 0.07), y, -a), v(s * (edge(b) + 0.07), y, -b), v(s * (edge(b) + 0.07), y + 0.14, -b), v(s * (edge(a) + 0.07), y + 0.14, -a)]);
      }
  parts.push(surface(belt, '#4a4e51'));
  for (const f of [-L * 0.07, -L * 0.1, L * 0.1, L * 0.24, L * 0.28]) for (const s of [1, -1]) parts.push(drum(0.36, 0.08, s * 3.4, d + 0.07, -f, '#0c0d0e', 12), drum(0.26, 0.1, s * 3.4, d + 0.09, -f, '#6d7f83', 10));
  for (const f of [L * 0.2, L * 0.13, -L * 0.14]) {
    parts.push(box(1.5, 0.1, 0.12, 2.4, d + 0.24, -f - 0.7, '#5a5f63'), box(1.5, 0.1, 0.12, 2.4, d + 0.24, -f + 0.7, '#5a5f63'), box(0.5, 0.1, 0.1, 2.4, d + 0.28, -f, '#8b9094'));
  }
  // Anchor well under the bow, chain, cleats and the jackstaff.
  parts.push(drum(1.15, 0.08, 0, d + 0.06, -L * 0.44, '#08090a', 18), drum(1.3, 0.05, 0, d + 0.05, -L * 0.44, '#5a5f63', 18));
  for (let i = 0; i < 12; i++) parts.push(box(i % 2 ? 0.14 : 0.3, 0.1, 0.34, 0.9, d + 0.1, -L * 0.42 + i * 0.36, IRON));
  for (const f of [-0.4, -0.25, 0.25, 0.37]) for (const s of [1, -1]) parts.push(box(0.2, 0.3, 0.8, s * (edge(L * f) - 0.9), d + 0.2, -L * f, IRON));
  parts.push(spar(v(0, d, -L * 0.47), v(0, d + 4.5, -L * 0.47), 0.08, 0.05));
  // Ladder up the turret, hatches and sight holes in its roof, which sit still enough to pass as it turns.
  const t = turrets[0];
  const back = -t.f + t.radius + 0.12;
  for (let i = 0; i < 6; i++) parts.push(box(0.7, 0.07, 0.1, 0, d + 0.4 + i * 0.42, back, '#6d7276'));
  // A launch on the after deck, and its tow.
  parts.push(shipsBoat(6.5, 1.8, '#d9d2be').translate(-3, d + 0.15, L * 0.34));
  lines.path(v(0, d + 8, L * 0.45), v(0, d + 0.2, L * 0.38));
  lines.path(v(0, d + 4.5, -L * 0.47), v(0, d + 0.2, -L * 0.43));
  parts.push(box(0.5, 0.5, 0.5, 0, d + 1.5, -spec.pilotF, liv.hull));
  return parts;
}

function steel(spec: ShipSpec, liv: Livery, lines: Lines): Solid[] {
  const { length: L, deckHeight: d, turrets, secondary } = spec;
  const parts: Solid[] = [];
  const rise = (f: number) => {
    const t = f / (L / 2);
    return t > 0 ? 3.4 * Math.pow(t, 2.2) : 0.5 * t * t;
  };
  const top = (f: number) => d + rise(f);
  const edge = (f: number) => halfWidth(spec, clamp(f, -L / 2 + 0.01, L / 2 - 0.01));
  const DARK = '#15181a';
  const SEAM = '#4b5357';
  /** Is this clear of every turret and mount? */
  const clear = (x: number, f: number, r: number) =>
    turrets.every((t) => Math.hypot(x, f - t.f) > t.radius * 1.35 + r) && secondary.every((m) => Math.hypot(x - m.s, f - m.f) > m.radius + r);

  // Portholes, plate seams and the degaussing cable along the side.
  for (let f = -L * 0.44; f < L * 0.44; f += 2.9)
    for (const s of [1, -1]) {
      const k = clamp(4.6 / d, 0, 1);
      parts.push(box(0.14, 0.42, 0.42, s * edge(f) * 0.987, 4.6 + rise(f) * k, -f, DARK));
      if (Math.abs(f) > L * 0.22) parts.push(box(0.14, 0.42, 0.42, s * edge(f) * 0.978, 2.7 + rise(f) * 0.35, -f, DARK));
    }
  const cable: THREE.Vector3[][] = [];
  const n = 60;
  for (let i = 0; i < n; i++)
    for (const s of [1, -1]) {
      const [a, b] = [-L / 2 + (L * i) / n, -L / 2 + (L * (i + 1)) / n];
      const p = (f: number, y: number) => v(s * (edge(f) + 0.1), y + rise(f), -f);
      cable.push([p(a, d - 1), p(b, d - 1), p(b, d - 0.72), p(a, d - 0.72)]);
      // Guard rails.
      if (i % 1 === 0 && a > -L * 0.48 && b < L * 0.49) {
        for (const y of [0.6, 1.15]) lines.seg(v(s * edge(a) * 0.98, top(a) + y, -a), v(s * edge(b) * 0.98, top(b) + y, -b));
        lines.seg(v(s * edge(a) * 0.98, top(a), -a), v(s * edge(a) * 0.98, top(a) + 1.15, -a));
      }
    }
  parts.push(surface(cable, SEAM));

  // Triple light guns in open tubs, wherever there's room.
  for (const { f, s: x } of lightGuns(spec)) {
    const s = Math.sign(x);
    parts.push(drum(1.7, 0.95, x, top(f) + 0.45, -f, liv.trim, 14), drum(1.45, 0.1, x, top(f) + 0.95, -f, SEAM, 14), box(1.5, 0.8, 0.15, x + s * 0.5, top(f) + 1.3, -f, liv.hull).rotateY(0));
    for (const q of [-0.35, 0, 0.35]) parts.push(spar(v(x, top(f) + 1.2, -f + q), v(x + s * 2.3, top(f) + 2.6, -f + q), 0.1, 0.07, DARK));
  }

  // Foredeck and quarterdeck: capstans, bollards, hatches, vents, anchors and the crest.
  for (const s of [1, -1]) {
    parts.push(drum(1.1, 1, s * 2.1, top(86) + 0.5, -86, liv.trim, 14, 0.8), drum(1.2, 0.25, s * 2.1, top(86) + 1.05, -86, SEAM, 14));
    for (const f of [104, 72, 52, -66, -96, -118]) for (const q of [-0.6, 0.6]) parts.push(drum(0.3, 0.8, s * (edge(f) - 1), top(f) + 0.4, -f + q, DARK, 8));
    for (const f of [68, -74, -92]) if (clear(s * 6, f, 1.5)) parts.push(box(1.9, 0.5, 2.3, s * 6, top(f) + 0.25, -f, liv.hull), box(1.6, 0.1, 2, s * 6, top(f) + 0.55, -f, SEAM));
    for (const f of [76, 64, -70, -80, -100]) if (clear(s * 9, f, 0.8)) parts.push(drum(0.35, 0.9, s * 9, top(f) + 0.45, -f, liv.trim, 8), drum(0.65, 0.25, s * 9, top(f) + 1, -f, liv.trim, 10, 0.4));
    const af = L * 0.435;
    parts.push(box(0.5, 3, 0.7, s * (edge(af) + 0.2), d + 0.4, -af, DARK), box(0.55, 0.7, 2.6, s * (edge(af) + 0.25), d - 0.9, -af, DARK));
  }
  parts.push(paint(new THREE.CylinderGeometry(0.95, 0.95, 0.35, 16).rotateX(Math.PI / 2).translate(0, top(L / 2) - 1.2, -L / 2 - 0.15), GILT));
  parts.push(spar(v(0, top(L * 0.49), -L * 0.49), v(0, top(L * 0.49) + 6, -L * 0.49), 0.12, 0.07, liv.hull));

  // The tower: windows, platforms, radar, rangefinder ends and signal yards.
  for (let i = 2; i < 9; i++) {
    const r = (5.4 - i * 0.34) * 1.06;
    const y = d + 6.78 + i * 2.7;
    const z = -8 + i * 0.12;
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2;
      parts.push(box(0.5, 0.32, 0.12, 0, 0, -r, i > 5 ? '#a9c3c9' : '#7d949a').rotateY(a).translate(0, y, z));
    }
    if (i % 2 === 0) parts.push(drum(r + 0.75, 0.14, 0, y - 0.55, z, SEAM, 24));
  }
  for (const s of [1, -1]) {
    parts.push(box(1.1, 1.3, 1.3, s * 6.6, d + 30.6, -7, liv.trim), box(0.5, 0.7, 0.2, s * 6.7, d + 30.6, -7.7, DARK));
    parts.push(box(2.6, 2.4, 0.15, s * 2.6, d + 35.2, -6.6, SEAM));
    for (let q = -2; q <= 2; q++) parts.push(box(2.6, 0.08, 0.2, s * 2.6, d + 35.2 + q * 0.5, -6.7, '#aeb6b8'));
    parts.push(spar(v(0, d + 27, -4), v(s * 9, d + 29, -2), 0.16, 0.1, liv.hull));
    for (const q of [4, 6, 8]) lines.seg(v(s * q, d + 27.4 + q * 0.2, -3), v(s * (q - 1), d + 4, 1));
    // Bridge wings.
    parts.push(box(5, 0.25, 2.6, s * 6.4, d + 14, -8, liv.trim), box(5, 1, 0.12, s * 6.4, d + 14.6, -9.3, liv.hull));
  }
  // Superstructure doors, windows and ladders.
  for (const s of [1, -1]) {
    for (let f = -44; f <= 16; f += 3.4) parts.push(box(0.12, 0.5, 0.7, s * 9.52, d + 2.4, -f, DARK));
    for (let f = -34; f <= 8; f += 3.1) parts.push(box(0.12, 0.5, 0.7, s * 7.02, d + 5.6, -f, DARK));
    for (const f of [-38, -6, 12]) parts.push(box(0.14, 1.9, 0.9, s * 9.54, d + 1, -f + 1.6, SEAM));
  }
  // Funnel: steam pipes, hoops and a grille.
  const u = spec.steam!.funnelF;
  const along = (t: number, x: number, out: number) => v(x, d + 4 + 19 * t, -u - 2 + 7 * t + out);
  for (const [x, out] of [[-2.2, -4.2], [0, -4.8], [2.2, -4.2], [-2.2, 4.3], [2.2, 4.3]]) parts.push(spar(along(0, x, out), along(0.98, x * 0.85, out * 0.87), 0.28, 0.24, liv.trim));
  for (const t of [0.35, 0.65]) parts.push(spar(along(t, 0, 0), along(t + 0.012, 0, 0), 4.75 - t * 0.7, 4.75 - t * 0.7, SEAM));
  const mouth = along(1.01, 0, 0);
  parts.push(drum(3.6, 0.2, mouth.x, mouth.y + 0.35, mouth.z, '#050505', 20));
  for (let i = -3; i <= 3; i++) parts.push(box(0.14, 0.14, 6.6 - Math.abs(i) * 0.8, i, mouth.y + 0.55, mouth.z, '#3c4246'));
  // Aerials from tower to mainmast to stern.
  for (const x of [-3, 0, 3]) lines.path(v(x, d + 30, -5), v(x * 1.6, d + 27, 38), v(x, top(-126) + 6, 128));

  // Two floatplanes on the catapults, and boats beside them.
  for (const s of [1, -1]) parts.push(...floatplane(s * 8.4, top(-108) + 3.6, 106));
  for (const s of [1, -1]) parts.push(shipsBoat(11, 3, '#8f979a').translate(s * 3.2, top(-88) + 0.3, 90));
  return parts;
}

function floatplane(x: number, y: number, z: number): Solid[] {
  const GREEN = '#3f5340';
  const parts = [
    spar(v(x, y, z - 4), v(x, y + 0.3, z + 5), 0.75, 0.22, GREEN),
    drum(0.7, 0.5, 0, 0, 0, DARKNOSE, 10).rotateX(Math.PI / 2).translate(x, y, z - 4.2),
    box(11, 0.16, 1.9, x, y + 0.9, z - 1.6, GREEN),
    box(9.4, 0.16, 1.7, x, y - 0.35, z - 1.3, GREEN),
    box(3.8, 0.12, 1.2, x, y + 0.45, z + 4.6, GREEN),
    box(0.14, 1.5, 1.2, x, y + 1, z + 4.8, GREEN),
    box(0.7, 0.5, 2, x, y + 0.75, z + 0.3, '#a9c3c9'),
    box(3.2, 0.12, 0.18, x, y, z - 4.6, '#22262a'),
    spar(v(x, y - 1.7, z - 4.4), v(x, y - 1.5, z + 2.6), 0.5, 0.25, '#8f979a'),
  ];
  for (const s of [1, -1]) {
    parts.push(drum(0.6, 0.06, x + s * 4, y + 1, z - 1.6, '#b3261e', 16), box(0.1, 1.2, 0.12, x + s * 3.4, y + 0.25, z - 1.5, '#22262a'));
    parts.push(spar(v(x + s * 3.9, y - 1.3, z - 2.6), v(x + s * 3.9, y - 1.2, z + 0.2), 0.26, 0.14, '#8f979a'));
  }
  return parts;
}
const DARKNOSE = '#22262a';

/** Ironwork, tops and rigging on one mast, in the mast's own space: its foot is 2.4 m above the deck. */
export function mastDetail(spec: ShipSpec, i: number, yards: { y: number; half: number; sail: number }[]) {
  const m = spec.masts[i];
  const H = m.height - spec.deckHeight;
  const lateen = spec.rig === 'lateen' || (spec.castle > 0 && i === 2);
  const solid: Solid[] = [];
  const lines = new Lines();
  const reach = H * (lateen ? 0.7 : 0.44);
  for (let y = 1; y < reach; y += 1.9) solid.push(drum(0.66 - (0.14 * y) / reach, 0.22, 0, y, (0.3 * y) / reach, '#2b2622', 8));
  // Fife rail and coiled rope round the foot.
  for (const [x, z, w, l] of [[0, 1.3, 2.8, 0.2], [0, -1.3, 2.8, 0.2]]) solid.push(box(w, 0.16, l, x, -1.3, z, '#7a5632'), box(0.16, 1, 0.16, x - 1.3, -1.9, z, '#7a5632'), box(0.16, 1, 0.16, x + 1.3, -1.9, z, '#7a5632'));
  for (const x of [-0.9, 0, 0.9]) solid.push(paint(new THREE.TorusGeometry(0.28, 0.09, 4, 9).rotateX(Math.PI / 2).translate(x, -1.5, 1.5), '#cdb88a'));
  if (!lateen) {
    // The fighting top: planked edge, rail and trestles. Crosstrees above.
    const y = H * 0.47;
    for (const x of [-1.3, 1.3]) solid.push(box(0.14, 0.8, 0.14, x, y + 0.55, 0.9, SPAR), box(0.2, 0.3, 2.6, x * 0.35, y - 0.25, 0, '#4a3624'));
    solid.push(box(2.8, 0.14, 0.14, 0, y + 1, 0.9, SPAR), box(3, 0.14, 2.2, 0, y - 0.12, 0, '#4a3624'));
    for (const z of [-0.5, 0.5]) solid.push(box(2.6, 0.12, 0.14, 0, H * 0.765, z, '#4a3624'));
    solid.push(ball(0.22, 0, H - 2.35, 0.3, GILT));
  }
  const top = (y: number) => v(0, y, 0);
  for (const s of [1, -1]) {
    const foot = (n: number) => v(s * halfWidth(spec, m.f - 2), -1.4, 0.4 + n * 1.1);
    // Ratlines: rungs from the foremost lower shroud to the third.
    const rungs = Math.floor((H * 0.47) / 0.95);
    for (let k = 1; k < rungs; k++) {
      const t = k / rungs;
      lines.seg(foot(0).lerp(top(H * 0.47), t), foot(2).lerp(top(H * 0.47), t));
    }
    // Two more shrouds, and topmast rigging spread by the top.
    for (const n of [0.5, 1.5]) lines.seg(foot(n), top(H * 0.47));
    if (!lateen) {
      const spread = (z: number) => v(s * 1.4, H * 0.47, z);
      for (const z of [-0.8, 0, 0.8]) lines.seg(spread(z), top(H * 0.76));
      for (let k = 1; k < 9; k++) lines.seg(spread(-0.8).lerp(top(H * 0.76), k / 9), spread(0.8).lerp(top(H * 0.76), k / 9));
      for (const n of [5, 6]) lines.seg(foot(n), top(H * 0.95));
    }
  }
  const spars: Solid[] = [];
  const ropes = new Lines();
  if (!lateen && !(i === 2 && spec.barque))
    for (const { y, half, sail } of yards)
      for (const s of [1, -1]) {
        // Lifts, footropes with stirrups, irons, and studdingsail booms on the lower yards.
        ropes.seg(v(s * half * 0.96, y, -0.8), v(0, y + half * 0.42, -0.1));
        ropes.path(v(s * half * 0.97, y, -0.75), v(s * half * 0.7, y - 0.85, -0.6), v(s * half * 0.35, y - 0.95, -0.6), v(0, y - 0.4, -0.6));
        for (const q of [0.7, 0.35]) ropes.seg(v(s * half * q, y, -0.8), v(s * half * q, y - 0.9, -0.6));
        spars.push(box(0.16, 0.42, 0.42, s * half * 0.9, y, -0.8, '#2b2622'), box(0.16, 0.5, 0.5, s * half * 0.5, y, -0.8, '#2b2622'));
        if (sail < 2) spars.push(spar(v(s * half * 0.45, y + 0.32, -1), v(s * half * 1.06, y + 0.32, -1), 0.1, 0.07, '#b98a55'));
      }
  return { solid: mergeGeometries(solid), lines: lines.build(), yardSolid: spars.length ? mergeGeometries(spars) : null, yardLines: ropes.build() };
}

let canvasMap: THREE.Texture | null = null;
/** Sailcloth: seams between the cloths, reef bands with their points, and weathering. */
export function sailMap(): THREE.Texture {
  if (canvasMap) return canvasMap;
  const n = 256;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const x = c.getContext('2d')!;
  x.fillStyle = '#fff';
  x.fillRect(0, 0, n, n);
  for (let i = 0; i < 12; i++) {
    x.fillStyle = `rgba(120,95,60,${0.03 + ((i * 5) % 4) * 0.025})`;
    x.fillRect((i * n) / 12, 0, n / 12, n);
    x.fillStyle = 'rgba(70,55,35,0.38)';
    x.fillRect((i * n) / 12, 0, 1.6, n);
  }
  for (const y of [0.17, 0.33]) {
    x.fillStyle = 'rgba(95,75,48,0.3)';
    x.fillRect(0, y * n, n, 6);
    x.fillStyle = 'rgba(50,38,24,0.6)';
    for (let i = 0; i < 24; i++) x.fillRect((i * n) / 24 + 4, y * n + 2, 1.6, 11);
  }
  canvasMap = new THREE.CanvasTexture(c);
  canvasMap.colorSpace = THREE.SRGBColorSpace;
  canvasMap.wrapS = canvasMap.wrapT = THREE.RepeatWrapping;
  canvasMap.anisotropy = 4;
  return canvasMap;
}

/** A sailor, slightly larger than life so he can be seen. */
export function figure(): Solid {
  return mergeGeometries([box(0.44, 0.95, 0.34, 0, 0.48, 0, '#d8d2c2'), box(0.66, 0.85, 0.42, 0, 1.35, 0, '#ffffff'), paint(new THREE.IcosahedronGeometry(0.27, 1).translate(0, 2.02, 0), '#d8a47c'), box(0.5, 0.16, 0.5, 0, 2.24, 0, '#3a3530')]);
}

/** Where the hands on deck stand: x, y, z and which way they face. In no order, so losses fall everywhere. */
export function crewSpots(spec: ShipSpec): [number, number, number, number][] {
  const { length: L, deckHeight: d, form } = spec;
  const spots: [number, number, number, number][] = [];
  const r = Math.random;
  if (form === 'raft') return [[-1.5, d, L * 0.3, 0.4], [2, d, L * 0.22, 2], [0.8, d + spec.turrets[0].height + 0.1, -spec.turrets[0].f + 0.8, 0], [-3, d, -L * 0.2, 1], [1, d, L * 0.4, 3]];
  const n = form === 'steel' ? 90 : Math.round(clamp(spec.crew / 8, 12, 70));
  for (let tries = 0; spots.length < n && tries < 2000; tries++) {
    const f = L * (r() * 0.84 - 0.42);
    const w = halfWidth(spec, f) * 0.84;
    const x = (r() * 2 - 1) * w;
    if (form === 'steel') {
      const t = f / (L / 2);
      if (spec.turrets.some((k) => Math.hypot(x, f - k.f) < k.radius * 1.4) || spec.secondary.some((k) => Math.hypot(x - k.s, f - k.f) < k.radius + 0.6)) continue;
      if (f > -50 && f < 34 && Math.abs(x) < 10.2) continue;
      spots.push([x, d + (t > 0 ? 3.4 * Math.pow(t, 2.2) : 0.5 * t * t), -f, r() * 6.3]);
      continue;
    }
    // Keep off the boats, hatches and masts.
    if ((f > L * 0.03 && f < L * 0.22 && Math.abs(x) < 2.9) || spec.masts.some((m) => Math.hypot(x, f - m.f) < 1.3)) continue;
    if (spec.steam && Math.hypot(x, f - spec.steam.funnelF) < 2) continue;
    spots.push([x, d + sheer(spec, f), -f, Math.abs(x) > w * 0.5 ? (x > 0 ? -Math.PI / 2 : Math.PI / 2) : r() * 6.3]);
  }
  return spots;
}
