import * as THREE from 'three';
import { clamp } from '../sim/math';
import type { ShipSpec } from '../sim/specs';
import { sheer } from './deck';

export { sheer };

/* Building blocks for ship models. Bow towards -z, starboard +x. */

export const SPAR = '#9a6b3c';

export function paint(geo: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  // Solids know which of their edges are round. Hand-made surfaces are worked out below.
  for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (!g.getAttribute('normal')) round(g);
  return g;
}

/** Shades faces that meet at a shallow angle as one curve, and leaves real edges sharp. */
function round(g: THREE.BufferGeometry) {
  g.computeVertexNormals();
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const flat = Float32Array.from(n.array);
  const met = new Map<string, number[]>();
  for (let i = 0; i < p.count; i++) {
    const key = `${Math.round(p.getX(i) * 200)},${Math.round(p.getY(i) * 200)},${Math.round(p.getZ(i) * 200)}`;
    const at = met.get(key);
    at ? at.push(i) : met.set(key, [i]);
  }
  for (const at of met.values())
    for (const i of at) {
      let [x, y, z] = [0, 0, 0];
      for (const j of at) {
        const [a, b, c] = [flat[j * 3], flat[j * 3 + 1], flat[j * 3 + 2]];
        if (a * flat[i * 3] + b * flat[i * 3 + 1] + c * flat[i * 3 + 2] < 0.72) continue;
        x += a;
        y += b;
        z += c;
      }
      const l = Math.hypot(x, y, z) || 1;
      n.setXYZ(i, x / l, y / l, z / l);
    }
}

/** A timber hull is full at the rail but fine at the waterline: how much narrower it is here, and how far its ends draw in. */
export function fair(spec: ShipSpec, f: number, y: number) {
  const t = f / (spec.length / 2);
  const u = clamp(y / spec.deckHeight, 0, 1);
  const bow = clamp((t - 0.68) / 0.32, 0, 1);
  const run = clamp((-t - 0.88) / 0.12, 0, 1) * clamp(1 - u / 0.35, 0, 1);
  return { w: (1 - 0.5 * bow ** 1.3 * (1 - u) ** 1.3) * (1 - 0.4 * run), f: f - 0.055 * spec.length * bow ** 2 * (1 - u) ** 1.5 };
}

export const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: string) =>
  paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);

/** A tapered pole between two points. */
export function spar(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, color = SPAR, sides = 7) {
  const dir = b.clone().sub(a);
  const g = new THREE.CylinderGeometry(r1, r0, dir.length(), sides);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()));
  const mid = a.clone().add(b).multiplyScalar(0.5);
  return paint(g.translate(mid.x, mid.y, mid.z), color);
}

export const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Top of the stern windows, which climb with the castle. */
export const sternTop = (spec: ShipSpec) => spec.deckHeight * 0.82 + 1.6 + spec.castle * 0.85;

/** Raises a height to follow the sheer: none at the waterline, all of it at deck level. */
export const lift = (spec: ShipSpec, y: number, f: number) => y + sheer(spec, f) * clamp(y / spec.deckHeight, 0, 1) ** (spec.castle ? 2.6 : 1);
