import { clamp, forward, starboard, type Rng } from './math';
import type { Ship } from './ship';

/** A ship past saving. How long she lasts and how she goes come from the damage that killed her. */
export interface Death {
  cause: 'flood' | 'fire' | 'magazine';
  age: number;
  /** 0 = just lost, 1 = gone. She settles until PLUNGE and then goes quickly. */
  progress: number;
  /** Progress per second. More hits hurry it. */
  rate: number;
  /** -1 = by the stern, 1 = by the head. */
  trim: number;
  /** -1 = onto her port side, 1 = onto her starboard side. */
  list: number;
  /** Where her back broke, in metres forward of midships. */
  split: number | null;
  /** Seconds to the next thing going wrong. */
  next: number;
  /** When the fire will reach the magazine, if it is going to. */
  magazineAt: number | null;
}

export const PLUNGE = 0.62;
/** Too far under to be hit or run into. */
export const awash = (s: Ship) => s.status === 'sunk' || (s.death?.progress ?? 0) > 0.8;

/** Remembers where she has been hit, which decides which end goes first and which way she rolls. */
export function wound(s: Ship, x: number, z: number, weight: number) {
  const f = forward(s.heading);
  const o = starboard(s.heading);
  const [dx, dz] = [x - s.x, z - s.z];
  s.wounds.fore += (weight * (dx * f.x + dz * f.z)) / (s.spec.length / 2);
  s.wounds.stb += weight * Math.sign(dx * o.x + dz * o.z);
  s.wounds.total += weight;
}

/** 0 = a slow leak got her in the end, 1 = torn apart. */
export const severity = (s: Ship) => clamp((1 - s.hull) * 0.5 + Math.min(0.35, s.leak * 20) + s.overkill * 0.3, 0, 1);

export function beginDeath(s: Ship, cause: Death['cause'], rng: Rng): Death {
  const { fore, stb, total } = s.wounds;
  const share = (k: number) => (total ? k / total : 0);
  const bad = severity(s);
  const seconds = Math.min(165, 45 + 0.9 * s.spec.length) * (1.6 - bad) * rng.range(0.85, 1.15);
  const trim = share(fore) * 1.8 + rng.range(-0.35, 0.35);
  return {
    cause,
    age: 0,
    progress: 0,
    rate: 1 / seconds,
    // Nothing sinks on a perfectly even keel.
    trim: clamp(Math.abs(trim) < 0.25 ? 0.25 * (Math.sign(trim) || 1) : trim, -1, 1),
    list: clamp(share(stb) * 0.8 + rng.range(-0.35, 0.35), -1, 1),
    split: null,
    next: rng.range(1, 4),
    magazineAt: cause === 'fire' && rng.chance(0.65) ? rng.range(0.15, 0.6) * seconds : null,
  };
}

/** The magazine goes: her back is usually broken, and what's left doesn't float for long. */
export function shatterHull(s: Ship, d: Death, rng: Rng) {
  const blown = s.overkill > 0.15 ? 0.85 : 0.7;
  d.cause = 'magazine';
  d.magazineAt = null;
  if (s.spec.form !== 'raft' && rng.chance(blown)) d.split = s.spec.length * clamp(d.trim * 0.12 + rng.range(-0.1, 0.1), -0.18, 0.18);
  const seconds = Math.min(150, (32 + 0.55 * s.spec.length) * rng.range(0.85, 1.2) * (1.15 - Math.min(0.4, s.overkill * 0.12)));
  d.rate = Math.max(d.rate, (1 - d.progress) / seconds);
}
