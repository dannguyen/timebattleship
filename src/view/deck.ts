import { clamp } from '../sim/math';
import { halfWidth, type ShipSpec } from '../sim/specs';
import { worksOf } from './works';

/* The lie of the deck, free of Three.js so that walking on it can be tested. */

/** The towering stern of a ship of the 1600s: two steps up and a rising sweep, with a lower step at the forecastle. */
function castle({ castle: c }: ShipSpec, t: number) {
  if (!c) return 0;
  const step = (at: number) => clamp((at - t) / 0.05, 0, 1);
  return c * (0.35 * step(-0.24) + 0.3 * step(-0.58) + (t < 0 ? 0.35 * t * t : 0) + 0.22 * clamp((t - 0.48) / 0.05, 0, 1));
}

/** Rise of the hull towards the ends, and the step up to the quarterdeck. */
export function sheer(spec: ShipSpec, f: number) {
  const t = f / (spec.length / 2);
  return castle(spec, t) + t * t * 0.9 + (t < -0.4 ? 1.1 * clamp((-0.4 - t) / 0.05, 0, 1) : 0) + (t > 0.62 ? 0.7 * clamp((t - 0.62) / 0.05, 0, 1) : 0);
}

/** The battleship's deck climbs towards the bow. */
export const steelSheer = (spec: ShipSpec, f: number) => {
  const t = f / (spec.length / 2);
  return t > 0 ? 3.4 * Math.pow(t, 2.2) : 0.5 * t * t;
};

/** The battleship's triple light guns along the edge of the deck, wherever there's room. */
export function lightGuns(spec: ShipSpec) {
  const tubs: { f: number; s: number }[] = [];
  if (worksOf(spec)) return tubs;
  for (const side of [1, -1])
    for (let f = -62; f <= 44; f += 6.5) {
      const s = side * (halfWidth(spec, f) - 2.6);
      if (spec.turrets.every((t) => Math.hypot(s, f - t.f) > t.radius * 1.35 + 1.9) && spec.secondary.every((m) => Math.hypot(s - m.s, f - m.f) > m.radius + 1.9)) tubs.push({ f, s });
    }
  return tubs;
}
