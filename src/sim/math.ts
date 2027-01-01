/**
 * World conventions, used everywhere in the sim:
 *   +x = east, +z = south, +y = up. Units are metres and game-seconds.
 *   Headings and bearings are compass radians: 0 = north (-z), clockwise positive.
 *   "Starboard" is +1 and "port" is -1 wherever a side is a number.
 *   Ship-local coordinates are { s: to starboard, y: up, f: towards the bow }.
 *   Wind is stored as the bearing it blows FROM.
 */
export const DEG = Math.PI / 180;

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Wraps an angle to (-PI, PI]. */
export function wrap(a: number): number {
  a = a % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

export const forward = (h: number) => ({ x: Math.sin(h), z: -Math.cos(h) });
export const starboard = (h: number) => ({ x: Math.cos(h), z: Math.sin(h) });
export const bearing = (dx: number, dz: number) => Math.atan2(dx, -dz);

export function approach(v: number, target: number, maxDelta: number): number {
  return v + clamp(target - v, -maxDelta, maxDelta);
}

/** Piecewise-linear lookup through sorted [x, y] points. */
export function curve(points: readonly (readonly [number, number])[], x: number): number {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      return lerp(y0, y1, (x - x0) / (x1 - x0));
    }
  }
  return points[points.length - 1][1];
}

/** Seeded RNG (mulberry32) so that battles can be replayed in tests. */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) {
    return a + (b - a) * this.next();
  }
  chance(p: number) {
    return this.next() < p;
  }
  gauss(): number {
    const u = 1 - this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(Math.PI * 2 * this.next());
  }
}
