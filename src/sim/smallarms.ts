import { SMALL_ARMS, TUNING, type SmallArm } from './config';
import { kill } from './damage';
import { Rng, bearing, clamp, wrap } from './math';
import { crewFrac, type Ship, type Side } from './ship';
import type { ShipSpec } from './specs';
import type { World } from './world';

/*
 * Men with nothing better to do line the rail and shoot at the people on the
 * other deck. Everything follows from the weapon, the distance, how many can
 * find room at the rail, and how much of the enemy shows above her side.
 */

const T = TUNING.smallArms;

/** One ship's fire over half a second or so. */
export interface Musketry {
  type: 'musketry';
  ship: Ship;
  foe: Ship;
  side: Side;
  weapon: SmallArm;
  rounds: number;
  casualties: number;
}

/** The enemy each side has to deal with, and how far off her rail is. */
export type Marks = Record<Side, { foe: Ship; range: number } | null>;

export const smallArm = (spec: ShipSpec): SmallArm => SMALL_ARMS.reduce((a, b) => (b.since <= spec.year ? b : a));

/** Men it takes to work a gun, by weight of shot: 6 for a 6-pounder, 14 for a 32. */
const gunners = (shot: number) => Math.min(18, 1.7 * Math.pow(shot, 0.6));

/** Men in the open when she is fully manned. Everyone in a monitor is behind iron. */
export function topside(spec: ShipSpec): number {
  if (spec.form === 'raft') return 0;
  if (spec.form === 'steel') return spec.crew * T.topside;
  const under = spec.decks.filter((d) => d.y < spec.deckHeight).reduce((n, d) => n + d.guns * gunners(d.shot), 0);
  return Math.max(spec.crew * 0.08, spec.crew * (1 - T.below) - under);
}

/** Half of how wide she looks from this far round from her bow. */
const halfAcross = (spec: ShipSpec, rel: number) => (Math.abs(Math.sin(rel)) * spec.length + Math.abs(Math.cos(rel)) * spec.beam) / 2;
/** From her middle to her side, in this direction. */
const halfThrough = (spec: ShipSpec, rel: number) => Math.min(spec.beam / 2 / Math.max(1e-3, Math.abs(Math.sin(rel))), spec.length / 2 / Math.max(1e-3, Math.abs(Math.cos(rel))));

/** Distance from rail to rail. */
export function railToRail(a: Ship, b: Ship): number {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  const way = bearing(dx, dz);
  return Math.max(4, Math.hypot(dx, dz) - halfThrough(a.spec, way - a.heading) - halfThrough(b.spec, way - b.heading));
}

/** Weapons that can be brought to bear on something this far round from the bow. */
export function firing(s: Ship, rel: number): number {
  const { spec } = s;
  const deckGuns = spec.decks.filter((d) => d.y > spec.deckHeight && d.mount === undefined).reduce((n, d) => n + d.guns * gunners(d.shot), 0);
  const busy = spec.form === 'steel' ? 0 : deckGuns + (spec.masts.length ? spec.crew * T.sails : 0);
  // Pumps and fire buckets come first.
  const free = (topside(spec) - busy) * crewFrac(s) * (1 - clamp(s.fire * 1.5 + s.flood, 0, 1));
  const armed = s.crew * (spec.form === 'steel' ? T.armedSteel : T.armed);
  const room = (halfAcross(spec, rel) * 2) / T.elbow;
  return Math.max(0, Math.min(free, armed, room)) / smallArm(spec).hands;
}

/** Share of a man on her deck that shows over her side, to someone on a deck this high and this far off. */
export function showing(target: ShipSpec, deck: number, range: number): number {
  const wall = target.form === 'steel' ? T.screen : T.bulwark;
  // Looking down from a higher deck, you see further in behind the bulwark.
  const over = deck + T.shoulder - (target.deckHeight + wall);
  return clamp((1.7 - wall + ((target.beam / 2) * over) / range) / 1.7, T.glimpse, 1);
}

/** Men hit in a minute by this many weapons at this range. */
export function lossRate(weapon: SmallArm, guns: number, from: ShipSpec, target: Ship, range: number): number {
  if (range > weapon.reach) return 0;
  const shown = showing(target.spec, from.deckHeight, range);
  const hits = guns * weapon.rate * (1 - Math.exp(-((weapon.sure / range) ** 2))) * shown;
  // You can't hit more men than show themselves, however much lead is in the air.
  const near = target.spec.form === 'steel' ? T.lee : 1;
  const there = topside(target.spec) * near * crewFrac(target) * shown * T.bold;
  return there > 0 ? there * (1 - Math.exp(-hits / there)) : 0;
}

export class SmallArms {
  /** Its own dice, so that a fight at long range goes just as it would without any of this. */
  private rng: Rng;
  private clocks = new Map<number, number>();
  private owed = new Map<string, number>();
  private marks = new Map<number, Marks>();

  constructor(seed: number) {
    this.rng = new Rng(seed ^ 0x5a17);
  }

  /** Enemies near enough for the men to take up their weapons, firing or not. */
  marksOf(ship: Ship): Marks | null {
    return ship.status === 'fighting' ? (this.marks.get(ship.id) ?? null) : null;
  }

  serve(world: World, ship: Ship, dt: number) {
    const left = (this.clocks.get(ship.id) ?? (ship.id * 0.137) % T.every) - dt;
    this.clocks.set(ship.id, left > 0 ? left : left + T.every);
    if (left > 0) return;
    const weapon = smallArm(ship.spec);
    const marks: Marks = { [-1]: null, [1]: null } as Marks;
    for (const foe of world.ships) {
      if (foe.team === ship.team || foe.status !== 'fighting') continue;
      // Cheap, for a fleet.
      if (Math.hypot(foe.x - ship.x, foe.z - ship.z) > weapon.reach * T.standTo + (ship.spec.length + foe.spec.length) / 2) continue;
      const range = railToRail(ship, foe);
      const side: Side = Math.sin(bearing(foe.x - ship.x, foe.z - ship.z) - ship.heading) >= 0 ? 1 : -1;
      const best = marks[side];
      if (range < weapon.reach * T.standTo && (!best || range < best.range)) marks[side] = { foe, range };
    }
    this.marks.set(ship.id, marks);
    if (ship.cmd.hold) return;
    const both = [-1, 1].every((side) => (marks[side as Side]?.range ?? Infinity) <= weapon.reach);
    for (const side of [-1, 1] as const) {
      const mark = marks[side];
      if (!mark || mark.range > weapon.reach || this.friendBetween(world, ship, mark.foe)) continue;
      const { foe, range } = mark;
      const guns = firing(ship, wrap(bearing(foe.x - ship.x, foe.z - ship.z) - ship.heading)) / (both ? 2 : 1);
      // Nobody wastes powder on an iron box.
      if (guns <= 0 || topside(foe.spec) === 0) continue;
      const key = `${ship.id},${side}`;
      const due = (this.owed.get(key) ?? 0) + (guns * weapon.rate * T.every) / 60;
      const rounds = Math.floor(due);
      this.owed.set(key, due - rounds);
      const casualties = kill(foe, Math.floor((lossRate(weapon, guns, ship.spec, foe, range) * T.every) / 60 + this.rng.next()));
      if (rounds || casualties) world.events.push({ type: 'musketry', ship, foe, side, weapon, rounds, casualties });
    }
  }

  private friendBetween(world: World, me: Ship, foe: Ship): boolean {
    const [dx, dz] = [foe.x - me.x, foe.z - me.z];
    const d = Math.hypot(dx, dz) || 1;
    const way = bearing(dx, dz);
    return world.ships.some((s) => {
      if (s === me || s === foe || s.team !== me.team || s.status === 'sunk') return false;
      const along = ((s.x - me.x) * dx + (s.z - me.z) * dz) / d;
      const aside = Math.abs((s.x - me.x) * dz - (s.z - me.z) * dx) / d;
      return along > 0 && along < d && aside < halfAcross(s.spec, way - s.heading) + 4;
    });
  }
}
