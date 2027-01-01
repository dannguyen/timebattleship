import * as THREE from 'three';
import { clamp } from '../sim/math';
import type { ShipSpec } from '../sim/specs';

/* Building blocks for ship models. Bow towards -z, starboard +x. */

export const SPAR = '#9a6b3c';

export function paint(geo: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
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

export const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: string) =>
  paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);

/** A tapered pole between two points. */
export function spar(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, color = SPAR) {
  const dir = b.clone().sub(a);
  const g = new THREE.CylinderGeometry(r1, r0, dir.length(), 7);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()));
  const mid = a.clone().add(b).multiplyScalar(0.5);
  return paint(g.translate(mid.x, mid.y, mid.z), color);
}

export const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** The towering stern of a ship of the 1600s: two steps up and a rising sweep, with a lower step at the forecastle. */
function castle({ castle: c }: ShipSpec, t: number) {
  if (!c) return 0;
  const step = (at: number) => clamp((at - t) / 0.05, 0, 1);
  return c * (0.35 * step(-0.24) + 0.3 * step(-0.58) + (t < 0 ? 0.35 * t * t : 0) + 0.22 * clamp((t - 0.48) / 0.05, 0, 1));
}

/** Top of the stern windows, which climb with the castle. */
export const sternTop = (spec: ShipSpec) => spec.deckHeight * 0.82 + 1.6 + spec.castle * 0.85;

/** Rise of the hull towards the ends, and the step up to the quarterdeck. */
export function sheer(spec: ShipSpec, f: number) {
  const t = f / (spec.length / 2);
  return castle(spec, t) + t * t * 0.9 + (t < -0.4 ? 1.1 * clamp((-0.4 - t) / 0.05, 0, 1) : 0) + (t > 0.62 ? 0.7 * clamp((t - 0.62) / 0.05, 0, 1) : 0);
}

/** Raises a height to follow the sheer: none at the waterline, all of it at deck level. */
export const lift = (spec: ShipSpec, y: number, f: number) => y + sheer(spec, f) * clamp(y / spec.deckHeight, 0, 1) ** (spec.castle ? 2.6 : 1);
