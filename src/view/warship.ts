import * as THREE from 'three';
import { clamp } from '../sim/math';
import { halfWidth, type ShipSpec } from '../sim/specs';
import { steelSheer } from './deck';
import { drum, shipsBoat, surface, type Lines } from './details';
import { box, paint, spar, v } from './shapes';
import type { Livery } from './shipModel';
import type { Works } from './works';

/* Steel ships other than Yamato, built from their list of works. */

const DARK = '#15181a';
const SEAM = '#4b5357';
type Solid = THREE.BufferGeometry;

/** Deckhouses, bridge, funnels and masts: everything big enough to throw a shadow. */
export function upperworks(spec: ShipSpec, liv: Livery, w: Works): Solid[] {
  const d = spec.deckHeight;
  const parts: Solid[] = [];
  const pillar = (r: number, h: number, y: number, f: number, color = liv.hull, x = 0) => parts.push(drum(r, h, x, d + y + h / 2, -f, color, 20));
  w.blocks.forEach((b, i) => {
    const foot = b.foot ? b.foot : -0.6;
    parts.push(box(b.half * 2, b.roof - foot, b.to - b.from, 0, d + (b.roof + foot) / 2, -(b.from + b.to) / 2, liv.hull));
    parts.push(box(b.half * 2 + 0.3, 0.14, b.to - b.from + 0.3, 0, d + b.roof - 0.02 + i * 0.006, -(b.from + b.to) / 2, liv.trim));
  });
  for (const t of spec.turrets) parts.push(drum(t.radius * 0.88, t.base + 1.1, t.s ?? 0, d + t.base / 2 - 0.5, -t.f, liv.hull, 28));
  for (const m of spec.secondary) parts.push(drum(m.radius * 0.7, 0.9, m.s, m.y - 0.55, -m.f, liv.trim, 12), ...(m.y < d + 2.5 ? [drum(m.radius * 0.75, m.y - d, m.s, (m.y + d) / 2 - 0.3, -m.f, liv.hull, 12)] : []));

  const { f, floor, gallery: g, wing } = w.bridge;
  const under = Math.max(...w.blocks.filter((b) => b.from < f && b.to > f).map((b) => b.roof));
  pillar(g * 0.72, floor - under, under, f);
  pillar(g, 0.22, floor - 0.22, f, liv.trim);
  // A wheelhouse behind where you stand, with a roof, and wings out to each side.
  parts.push(box(g, 2.4, g * 0.8, 0, d + floor + 1.2, -f + g * 0.45, liv.hull), box(g * 1.15, 0.14, g, 0, d + floor + 2.45, -f + g * 0.45, liv.trim));
  for (const s of [1, -1]) {
    parts.push(box(wing, 0.22, 1.5, (s * wing) / 2, d + floor - 0.11, -f, liv.trim));
    parts.push(box(wing - g * 0.9, 1, 0.08, (s * (wing + g * 0.9)) / 2, d + floor + 0.5, -f - 0.75, liv.hull));
    for (const k of [-0.3, 0, 0.3]) parts.push(box(0.3, 0.5, 0.06, k * g, d + floor + 1.6, -f + g * 0.04, DARK));
  }
  parts.push(paint(new THREE.CylinderGeometry(g, g, 1, 20, 1, true, Math.PI / 2, Math.PI).translate(0, d + floor + 0.5, -f), liv.hull));

  for (const u of w.funnels) {
    const at = (y: number) => v(0, d + y, -u.f + (u.rake * y) / 8);
    parts.push(spar(at(1.5), at(u.top), u.r, u.r * 0.94, liv.hull, 22), spar(at(u.top - 1.3), at(u.top + 0.1), u.r * 1.02, u.r * 1.02, '#161718', 22));
  }
  for (const m of w.masts) {
    const k = spec.length / 260 + 0.25;
    const fork = m.top * 0.66;
    parts.push(spar(v(0, d, -m.f), v(0, d + m.top, -m.f), 0.42 * k, 0.12 * k, liv.hull));
    if (m.tripod) {
      for (const s of [1, -1]) parts.push(spar(v(s * 2.6 * k * 1.3, d, -m.f + 4.5 * k), v(0, d + fork, -m.f), 0.34 * k, 0.24 * k, liv.hull));
      // The top the guns are directed from.
      parts.push(drum(1.9 * k + 0.4, 1.9, 0, d + fork + 0.6, -m.f, liv.trim, 14), drum(1.95 * k + 0.4, 0.45, 0, d + fork + 1, -m.f, DARK, 14), drum(1.7 * k + 0.4, 0.2, 0, d + fork + 1.7, -m.f, liv.hull, 14));
    }
    for (const y of [0.78, 0.9]) parts.push(spar(v(-4.5 * k * 1.4, d + m.top * y, -m.f), v(4.5 * k * 1.4, d + m.top * y, -m.f), 0.1, 0.1, liv.hull));
  }
  if (!w.masts[0].tripod) {
    // A later ship has a director on the wheelhouse roof, and radar at the masthead.
    parts.push(drum(0.7, 1, 0, d + floor + 2.9, -f + g * 0.5, liv.hull, 12), box(2.4, 1.5, 2, 0, d + floor + 4, -f + g * 0.5, liv.hull), box(3.6, 0.5, 0.5, 0, d + floor + 4.2, -f + g * 0.3, liv.trim));
    parts.push(box(2.8, 1.4, 0.12, 0, d + w.masts[0].top + 0.6, -w.masts[0].f, SEAM));
  }
  return parts;
}

/** Portholes, rails, boats, tubes, anchors and rigging. */
export function warshipDetail(spec: ShipSpec, liv: Livery, lines: Lines, w: Works): Solid[] {
  const { length: L, deckHeight: d } = spec;
  const parts: Solid[] = [];
  const top = (f: number) => d + steelSheer(spec, f);
  const edge = (f: number) => halfWidth(spec, clamp(f, -L / 2 + 0.01, L / 2 - 0.01));
  for (let f = -L * 0.44; f < L * 0.44; f += 2.7)
    for (const s of [1, -1]) {
      for (const y of d > 5 ? [d * 0.72, d * 0.46] : [d * 0.62]) {
        if (y < d * 0.6 && Math.abs(f) < L * 0.2) continue;
        parts.push(box(0.14, 0.36, 0.36, s * edge(f) * (0.97 + 0.03 * (y / d)), y + steelSheer(spec, f) * (y / d), -f, DARK));
      }
    }
  const rubbing: THREE.Vector3[][] = [];
  const n = 56;
  for (let i = 0; i < n; i++)
    for (const s of [1, -1]) {
      const [a, b] = [-L / 2 + (L * i) / n, -L / 2 + (L * (i + 1)) / n];
      const p = (f: number, y: number) => v(s * (edge(f) + 0.07), y + steelSheer(spec, f), -f);
      rubbing.push([p(a, d - 0.35), p(b, d - 0.35), p(b, d - 0.2), p(a, d - 0.2)]);
      if (a < -L * 0.48 || b > L * 0.49) continue;
      for (const y of [0.55, 1.1]) lines.seg(v(s * edge(a) * 0.98, top(a) + y, -a), v(s * edge(b) * 0.98, top(b) + y, -b));
      lines.seg(v(s * edge(a) * 0.98, top(a), -a), v(s * edge(a) * 0.98, top(a) + 1.1, -a));
    }
  parts.push(surface(rubbing, SEAM));

  // Doors and windows along the deckhouses, ladders up to the roofs.
  for (const b of w.blocks)
    for (const s of [1, -1]) {
      const y = d + b.foot;
      for (let f = b.from + 1.2; f < b.to - 0.6; f += 2.6) parts.push(box(0.1, 0.4, 0.4, s * (b.half + 0.02), y + 1.75, -f, DARK));
      if (b.to - b.from > 7) parts.push(box(0.12, 1.85, 0.8, s * (b.half + 0.02), y + 0.95, -(b.from + 2.5), SEAM));
      const z = -(b.from + b.to) / 2;
      for (const q of [-0.22, 0.22]) lines.seg(v(s * (b.half + 0.12), y, z + q), v(s * (b.half + 0.12), d + b.roof, z + q));
      for (let r = 0.3; r < b.roof - b.foot; r += 0.3) lines.seg(v(s * (b.half + 0.12), y + r, z - 0.22), v(s * (b.half + 0.12), y + r, z + 0.22));
    }
  for (const b of w.boats) parts.push(shipsBoat(b.length, b.length * 0.27, '#8f979a').translate(b.s, d + b.y, -b.f), ...[-0.3, 0.3].map((q) => box(b.length * 0.2, 0.3, 0.2, b.s, d + b.y + 0.05, -b.f + q * b.length, SEAM)));
  for (const t of w.tubes) {
    parts.push(drum(1.5, 0.5, 0, d + t.y - 0.35, -t.f, liv.trim, 16), box(1.1, 1, 1.4, 1.1, d + t.y + 0.9, -t.f + 0.6, liv.hull));
    for (const x of [-1.3, -0.65, 0, 0.65, 1.3]) parts.push(spar(v(x, d + t.y + 0.25, -t.f + 3.4), v(x, d + t.y + 0.25, -t.f - 3.4), 0.29, 0.29, liv.hull), drum(0.22, 0.03, 0, 0, 0, DARK, 10).rotateX(Math.PI / 2).translate(x, d + t.y + 0.25, -t.f - 3.43));
  }
  const size = clamp(L / 260, 0.45, 1);
  for (const s of w.capstan.s ? [1, -1] : [0]) parts.push(drum(w.capstan.r * 0.9, 0.9, s * w.capstan.s, top(w.capstan.f) + 0.45, -w.capstan.f, liv.trim, 14, w.capstan.r * 0.7));
  for (const s of [1, -1]) {
    for (const k of [0.4, 0.3, -0.32, -0.43]) for (const q of [-0.45, 0.45]) parts.push(drum(0.16, 0.5, s * (edge(k * L) - 0.35), top(k * L) + 0.25, -k * L + q, DARK, 8));
    const a = L * 0.43;
    parts.push(box(0.5, 3 * size, 0.6 * size, s * (edge(a) + 0.15), d * 0.95, -a, DARK), box(0.55, 0.6 * size, 2.4 * size, s * (edge(a) + 0.2), d * 0.95 - 1.5 * size, -a, DARK));
  }
  parts.push(spar(v(0, top(L * 0.49), -L * 0.49), v(0, top(L * 0.49) + 4, -L * 0.49), 0.08, 0.05, liv.hull), spar(v(0, top(-L * 0.485), L * 0.485), v(0, top(-L * 0.485) + 5.5, L * 0.495), 0.09, 0.05, liv.hull));
  for (const u of w.funnels) {
    for (const s of [1, -1]) parts.push(spar(v(s * 0.3, d + 1.5, -u.f - u.r - 0.15), v(s * 0.3, d + u.top, -u.f - u.r * 0.95 - 0.15 + (u.rake * u.top) / 8), 0.13, 0.13, liv.trim));
    parts.push(drum(u.r * 0.9, 0.1, 0, d + u.top + 0.12, -u.f + (u.rake * u.top) / 8, '#050505', 18));
    for (const s of [1, -1]) lines.seg(v(s * u.r, d + u.top * 0.85, -u.f + (u.rake * u.top * 0.85) / 8), v(s * u.r * 2, d + 2.8, -u.f + 3));
  }
  // Aerials from mast to mast and down to the ends, shrouds, and signal halyards.
  const heads = [v(0, top(L * 0.46) + 1, -L * 0.46), ...w.masts.map((m) => v(0, d + m.top * 0.95, -m.f)), v(0, top(-L * 0.47) + 3, L * 0.47)];
  for (const x of [-1.2, 1.2]) lines.path(...heads.map((h, i) => (i && i < heads.length - 1 ? h.clone().setX(x * 2) : h)));
  for (const m of w.masts) for (const s of [1, -1]) for (const q of [1, 2.2]) lines.seg(v(0, d + m.top * 0.62, -m.f), v(s * Math.min(edge(m.f) * 0.85, 6), d + 1, -m.f + q));
  return parts;
}
