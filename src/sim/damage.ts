import { AMMO, TUNING } from './config';
import { clamp, forward, starboard, type Rng } from './math';
import type { Shot } from './gunnery';
import { SIDES, type Gun, type Ship, type Side } from './ship';
import { halfWidth, tierCount, thinSkinned } from './specs';

const D = TUNING.damage;
/** Pounds. Shells past this are a battleship's, and shrug off a mast. */
const HEAVY = 500;

export type HitKind = 'hull' | 'rake' | 'rig' | 'deck' | 'glance' | 'armour' | 'steel';

export interface HitResult {
  kind: HitKind;
  casualties: number;
  gunsLost: number;
  mastLost: number | null;
  rudderLost: boolean;
  exploded: boolean;
  wheelLost: boolean;
  mountLost: boolean;
  stops: boolean;
}

interface Local {
  s: number;
  y: number;
  f: number;
}

export function toLocal(ship: Ship, x: number, y: number, z: number): Local {
  const fwd = forward(ship.heading);
  const stb = starboard(ship.heading);
  const dx = x - ship.x;
  const dz = z - ship.z;
  return { s: dx * stb.x + dz * stb.z, y, f: dx * fwd.x + dz * fwd.z };
}

/** Walks one tick of a shot's path through a ship and applies whatever it strikes first. */
export function strikeShip(ship: Ship, shot: Shot, dt: number, rng: Rng): HitResult | null {
  const spec = ship.spec;
  if (shot.through === ship.id) return null;
  const reach = spec.length / 2 + 4;
  const dx = shot.x - ship.x;
  const dz = shot.z - ship.z;
  if (dx * dx + dz * dz > (reach + 4) ** 2) return null;

  const speed = Math.hypot(shot.vx, shot.vy, shot.vz);
  const from = toLocal(ship, shot.x - shot.vx * dt, shot.y - shot.vy * dt, shot.z - shot.vz * dt);
  const to = toLocal(ship, shot.x, shot.y, shot.z);
  const len = speed * dt;
  const dir = { s: (to.s - from.s) / len, y: (to.y - from.y) / len, f: (to.f - from.f) / len };
  const steps = Math.max(1, Math.ceil(len / 0.7));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const p = { s: from.s + (to.s - from.s) * t, y: from.y + (to.y - from.y) * t, f: from.f + (to.f - from.f) * t };
    const hw = halfWidth(spec, p.f);
    if (spec.form === 'steel') {
      const hit = hitSteel(ship, shot, p, hw, rng);
      if (hit) return hit;
      continue;
    }
    if (spec.armour) {
      if (hitsPlate(ship, p, hw)) return hitArmour(ship, shot, p, rng);
      continue;
    }
    const wheel = hitWheel(ship, shot, p, hw, rng);
    if (wheel) return wheel;
    if (p.y < spec.deckHeight && p.y > -0.5 && hw > 0 && Math.abs(p.s) < hw) return hitHull(ship, shot, p, dir, rng);
    if (p.y >= spec.deckHeight) {
      if (p.y < spec.deckHeight + 2.2 && Math.abs(p.s) < hw) {
        const hit = hitDeck(ship, shot, rng);
        if (hit) return hit;
      }
      const hit = hitRig(ship, shot, p, len / steps, rng);
      if (hit) return hit;
    }
  }
  return null;
}

const result = (kind: HitKind, stops = true): HitResult => ({
  kind,
  casualties: 0,
  gunsLost: 0,
  mastLost: null,
  rudderLost: false,
  exploded: false,
  wheelLost: false,
  mountLost: false,
  stops,
});

export function kill(ship: Ship, n: number): number {
  const lost = Math.min(ship.crew, n);
  ship.crew -= lost;
  return lost;
}

function destroyGun(ship: Ship, side: Side, g: Gun) {
  g.alive = false;
  if (g.pivot) ship.guns[-side as Side][ship.guns[side].indexOf(g)].alive = false;
}

/** Is there iron here? A monitor is a raft with almost nothing above it, so most shot passes over. */
function hitsPlate(ship: Ship, p: Local, hw: number): boolean {
  const { deckHeight: d, turrets, pilotF } = ship.spec;
  if (p.y > -0.5 && p.y < d && hw > 0 && Math.abs(p.s) < hw) return true;
  if (p.y < d) return false;
  if (turrets.some((t) => p.y < d + t.base + t.height && Math.hypot(p.s, p.f - t.f) < t.radius)) return true;
  return !!pilotF && p.y < d + 1.2 && Math.abs(p.s) < 1.4 && Math.abs(p.f - pilotF) < 1.7;
}

/** Nothing of the age goes through, but heavy shot close in starts plates and stuns the men behind them. */
function hitArmour(ship: Ship, shot: Shot, p: Local, rng: Rng): HitResult {
  const A = TUNING.armour;
  const res = result('armour');
  const a = AMMO[shot.ammo];
  const blow = (a.pierce * Math.pow(shot.weight / 18, 0.7) * clamp(1.1 - shot.travelled / a.carry, 0.2, 1)) / ship.spec.armour;
  const harm = Math.min(20, Math.pow(blow, 4));
  res.exploded = shot.shell && shot.weight > HEAVY;
  ship.hull = Math.max(0, ship.hull - A.crack * harm);
  if (p.y < ship.spec.deckHeight) ship.leak += A.leak * harm;
  if (p.y > ship.spec.deckHeight && rng.chance(A.concussion * blow * blow)) res.casualties = kill(ship, 1);
  // A great shell that gets in bursts among the men behind the plate.
  if (shot.weight > HEAVY) res.casualties += kill(ship, Math.round(60 * harm * rng.range(0.3, 1.5)));
  return res;
}

/** Only the vitals of a battleship are behind thick armour. The rest is thin plate, glass and people. */
function hitSteel(ship: Ship, shot: Shot, p: Local, hw: number, rng: Rng): HitResult | null {
  const S = TUNING.soft;
  const { deckHeight: d, length: L, turrets, house, secondary } = ship.spec;
  const a = AMMO[shot.ammo];
  const grape = shot.ammo === 'grape';
  const heft = shot.weight / 18;
  const blow = a.punch * Math.sqrt(heft) * clamp(1.1 - shot.travelled / a.carry, 0.2, 1);
  const hurt = (k: number) => {
    const shell = shot.shell ? S.shellCasualties * Math.sqrt(heft) * a.charge : 0;
    return kill(ship, grape ? (rng.chance(0.3) ? 1 : 0) : Math.round((S.casualties * blow + shell) * k * rng.range(0, 1.8)));
  };
  const thin = thinSkinned(ship.spec);
  /** Nothing keeps a shot out of a destroyer, and everything inside is close together. */
  const pierced = (k: number) => {
    const res = soft();
    res.casualties = hurt(k);
    const bang = shot.shell ? 1 + S.thinShell * a.charge : 1;
    ship.hull = Math.max(0, ship.hull - grapeless(S.thinHull * blow * bang));
    if (p.y < 1.9) ship.leak += grapeless(S.thinLeak * blow * bang);
    return res;
  };
  const grapeless = (n: number) => (grape ? 0 : n);
  const soft = () => {
    const res = result('steel');
    res.exploded = shot.shell;
    if (shot.shell) ship.fire = Math.max(ship.fire, Math.min(0.3, ship.fire + 0.004 * blow));
    return res;
  };

  if (p.y < d) {
    if (p.y < -0.5 || hw === 0 || Math.abs(p.s) >= hw) return null;
    if (thin) return pierced(0.5);
    const belt = p.f > S.beltFrom * L && p.f < S.beltTo * L;
    // It takes a heavy ball, close in, to hole even the thin plating.
    if (belt || shot.weight > HEAVY || blow < 1) return hitArmour(ship, shot, p, rng);
    const res = soft();
    res.casualties = hurt(0.3);
    if (ship.hull > 0.7) ship.hull -= 0.0005 * blow;
    if (p.y < 1.7) ship.leak += S.leak * blow;
    return res;
  }

  const gunhouse = turrets.findIndex((t) => p.y < d + t.base + t.height && Math.hypot(p.s - (t.s ?? 0), p.f - t.f) < t.radius);
  if (gunhouse >= 0) {
    if (!thin) return hitArmour(ship, shot, p, rng);
    const res = pierced(0.5);
    const g = ship.guns[1].find((k) => k.mount === gunhouse && k.alive);
    if (g && !grape && rng.chance(S.thinGun * blow)) {
      destroyGun(ship, 1, g);
      res.gunsLost = 1;
    }
    return res;
  }
  for (let i = 0; i < secondary.length; i++) {
    const m = secondary[i];
    const state = ship.secondary[i];
    if (p.y > m.y + 1.8 || Math.hypot(p.s - m.s, p.f - m.f) > m.radius) continue;
    const res = soft();
    res.casualties = hurt(state.hp > 0 ? 1 : 0.3);
    if (!grape && state.hp > 0) {
      state.hp -= (S.mount * blow * (shot.shell ? 1.6 : 1)) / (m.radius / 2.3);
      res.mountLost = state.hp <= 0;
    }
    return res;
  }
  if (house && p.y < house.top && Math.abs(p.s) < house.half && p.f > house.from && p.f < house.to) {
    const res = thin ? pierced(0.4) : shot.weight > HEAVY ? hitArmour(ship, shot, p, rng) : soft();
    res.casualties += hurt(1);
    if (!grape) ship.director = Math.max(0, ship.director - S.director * blow * (shot.shell ? 1.6 : 1));
    return res;
  }
  // Light guns' crews have nothing in front of them.
  if (p.y < d + 2.5 && Math.abs(p.s) < hw && rng.chance(grape ? S.deckGrape : S.deckBall)) {
    const res = result('deck', grape);
    res.casualties = kill(ship, 1);
    return res;
  }
  return null;
}

/** Under the armour, where no belt helps. How much it matters goes by the size of the ship. */
export function strikeTorpedo(ship: Ship, weight: number, f: number, rng: Rng): number {
  const { length, beam } = ship.spec;
  const harm = Math.min(1.5, ((36000 / (length * beam * beam)) * weight) / 825) * rng.range(0.8, 1.2);
  ship.hull = Math.max(0, ship.hull - harm * 0.5);
  ship.flood = Math.min(1, ship.flood + harm * 0.85);
  if (f < -0.4 * length && rng.chance(0.6)) ship.rudderHp = Math.min(ship.rudderHp, 0.1);
  return kill(ship, Math.round(ship.crew * Math.min(0.5, harm * 0.25) * rng.range(0.5, 1.5)));
}

/** Paddle boxes stand out from the side with the wheels inside. Shot smashes floats and carries on. */
function hitWheel(ship: Ship, shot: Shot, p: Local, hw: number, rng: Rng): HitResult | null {
  const steam = ship.spec.steam;
  if (!steam || steam.wheelR === 0 || hw === 0 || shot.ammo === 'grape') return null;
  const side: Side = p.s > 0 ? 1 : -1;
  const out = Math.abs(p.s) - hw;
  if (out < 0 || out > 3.2 || ship.wheels[side] <= 0) return null;
  if (Math.hypot(p.f - steam.wheelF, p.y - 2) > steam.wheelR || !rng.chance(0.25)) return null;
  const res = result('hull', false);
  const hurt = (TUNING.steam.wheelHit * Math.pow(shot.weight / 18, 0.5) * (shot.shell ? 1.6 : 1)) / ship.spec.toughness;
  ship.wheels[side] = Math.max(0, ship.wheels[side] - hurt);
  res.wheelLost = ship.wheels[side] === 0;
  return res;
}

/** A shell bursts inside: splinters in every direction, and fire. */
function burst(ship: Ship, heft: number, charge: number, density: number, at: { s: number; f: number }, y: number, res: HitResult, rng: Rng): number {
  const S = TUNING.shell;
  const power = Math.pow(heft, S.heft) * charge;
  // Anything bigger than a shell gun's wrecks a wider stretch of deck.
  const radius = S.blastRadius * Math.max(1, Math.cbrt((heft * charge) / 7.5));
  res.exploded = true;
  ship.hull = Math.max(0, ship.hull - (D.hullPerHit * S.hull * power) / ship.spec.toughness);
  const flames = ship.fire + (S.fire * power * rng.range(0.3, 1.5)) / ship.spec.toughness;
  ship.overkill = Math.max(ship.overkill, flames - 1);
  ship.fire = Math.min(1, flames);
  let men = Math.round(S.casualties * (density / D.casualtiesPerMetre) * Math.pow(heft * charge, 0.4) * rng.range(0.4, 1.6));
  for (const side of SIDES)
    for (const g of ship.guns[side]) {
      if (!g.alive || g.pivot || Math.abs(g.y - y) > 2.5) continue;
      if (Math.hypot(g.f - at.f, side * (ship.spec.beam / 2 - 1.6) - at.s) > radius) continue;
      if (!rng.chance(S.gunKill / ship.spec.toughness)) continue;
      destroyGun(ship, side, g);
      res.gunsLost++;
      men++;
    }
  return men;
}

/**
 * Raking needs no special rule. The stern is thin glass and the gun deck behind
 * it is an open corridor, so shot arriving end-on simply passes more men and guns.
 */
function hitHull(ship: Ship, shot: Shot, entry: Local, dir: Local, rng: Rng): HitResult {
  const spec = ship.spec;
  const stern = entry.f < -spec.length * 0.46 && dir.f > 0.45;
  const bow = entry.f > spec.length * 0.36 && dir.f < -0.6;
  // Everything is scaled against an 18-pounder.
  const heft = shot.weight / 18;
  const wall = (1 / Math.pow(heft, 0.4)) * (stern ? 0.1 : bow ? 0.34 : 0.4) * (stern ? 1 : spec.toughness);
  const ammo = AMMO[shot.ammo];
  const kind = ammo.punch;
  const punch = kind * Math.pow(heft, 0.7);
  let energy = kind * clamp(1.1 - shot.travelled / ammo.carry, 0.2, 1);

  // Side planking turns shot that arrives at a fine angle.
  const square = stern || bow ? 1 : Math.abs(dir.s);
  if (!stern && !bow && square < 0.35 && rng.chance(0.7)) {
    ship.hull = Math.max(0, ship.hull - (D.hullPerHit * 0.25 * punch) / spec.toughness);
    return result('glance');
  }

  const res = result(stern || bow ? 'rake' : 'hull');
  ship.hull = Math.max(0, ship.hull - (D.hullPerHit * (0.4 + 0.6 * energy) * punch) / spec.toughness);
  if (entry.y < 1.7 && kind >= 1) ship.leak += (D.leakPerHit * Math.min(heft, 12) * rng.range(0.5, 1.5)) / spec.toughness;
  if (entry.f < -spec.length * 0.44 && entry.y < 3.2 && shot.ammo !== 'grape' && rng.chance(0.4)) {
    const before = ship.rudderHp;
    ship.rudderHp = Math.max(0, ship.rudderHp - 0.3);
    res.rudderLost = before > 0.25 && ship.rudderHp <= 0.25;
  }

  energy -= wall / Math.max(0.35, square);
  // A big crew is spread over more decks, and one ball only crosses one of them.
  const tiers = tierCount(spec);
  const density = ((D.casualtiesPerMetre * ship.crew) / 260 / Math.sqrt(tiers)) * Math.pow(heft, 0.3);
  let men = 0;
  const p = { s: entry.s, f: entry.f };
  // A shell goes off a few metres in, if it gets through the side at all.
  // Armour-piercing is set to wait until it is deep inside, which in a wooden ship is out the far side.
  const delay = shot.ammo === 'ap' ? [22, 45] : [2, stern || bow ? 18 : 9];
  let fuse = shot.shell ? rng.range(delay[0], delay[1]) : Infinity;
  while (energy > 0) {
    p.s += dir.s;
    p.f += dir.f;
    if (--fuse <= 0) {
      men += burst(ship, heft, ammo.charge, density, p, entry.y, res, rng);
      break;
    }
    if (Math.abs(p.s) > halfWidth(spec, p.f) || halfWidth(spec, p.f) === 0) {
      if (shot.ammo === 'ap') {
        res.stops = false;
        shot.through = ship.id;
      }
      break;
    }
    if (rng.chance(density * (0.5 + energy))) men += 1 + (rng.chance(0.3) ? 1 : 0);
    for (const side of SIDES) {
      if (Math.abs(p.s - side * (spec.beam / 2 - 1.6)) > 1.4) continue;
      for (const g of ship.guns[side]) {
        if (g.alive && Math.abs(g.y - entry.y) < 1.5 && Math.abs(g.f - p.f) < 0.9 && rng.chance((D.gunKill * energy) / spec.toughness)) {
          destroyGun(ship, side, g);
          res.gunsLost++;
          men += 1;
        }
      }
    }
    energy -= 0.016;
  }
  res.casualties = kill(ship, men);
  return res;
}

function hitDeck(ship: Ship, shot: Shot, rng: Rng): HitResult | null {
  const grape = shot.ammo === 'grape';
  if (!rng.chance(grape ? 0.4 : 0.06)) return null;
  const res = result('deck', grape);
  res.casualties = kill(ship, grape ? (rng.chance(0.4 * (0.3 + 0.7 * (ship.crew / ship.spec.crew))) ? 1 : 0) : 1);
  return res;
}

function hitRig(ship: Ship, shot: Shot, p: Local, step: number, rng: Rng): HitResult | null {
  const chain = shot.ammo === 'chain';
  for (let i = 0; i < ship.masts.length; i++) {
    const mast = ship.masts[i];
    const spec = ship.spec.masts[i];
    if (!mast.standing || p.y > spec.height) continue;
    const near = Math.abs(p.f - spec.f);
    // The spar itself.
    if (near < (chain ? 1.5 : 0.7) && Math.abs(p.s) < (chain ? 1.5 : 0.7)) {
      if (rng.chance(0.55)) {
        const res = result('rig', shot.weight < HEAVY);
        mast.hp -= (shot.ammo === 'grape' ? 0.005 : chain ? 0.26 : 0.2 * Math.pow(shot.weight / 18, 0.5)) / ship.spec.toughness;
        if (mast.hp <= 0) res.mastLost = dropMast(ship, i);
        return res;
      }
    }
    // Canvas and cordage. Without canvas set there's little to hit.
    const sailHalf = spec.height * 0.24;
    if (near < 3.5 && Math.abs(p.s) < sailHalf && rng.chance(step * (chain ? 0.2 : 0.05))) {
      const res = result('rig', chain);
      const spread = 0.35 + 0.65 * ship.sail;
      mast.sail = Math.max(0, mast.sail - ((chain ? 0.065 : 0.01) * AMMO[shot.ammo].pellets ** -0.5 * spread) / ship.spec.toughness);
      if (chain) {
        mast.hp -= 0.055 / ship.spec.toughness;
        if (mast.hp <= 0) res.mastLost = dropMast(ship, i);
      }
      return res;
    }
  }
  return null;
}

export function dropMast(ship: Ship, i: number): number {
  const mast = ship.masts[i];
  mast.standing = false;
  mast.hp = 0;
  mast.sail = 0;
  return i;
}

/** A Type 3 shell opens overhead and showers everything below with burning fragments. */
export function showerShip(ship: Ship, x: number, z: number, rng: Rng) {
  const A = TUNING.airburst;
  const k = 1 - Math.hypot(ship.x - x, ship.z - z) / (A.radius + ship.spec.length / 3);
  if (k <= 0 || ship.spec.armour) return;
  const t = ship.spec.toughness;
  for (const m of ship.masts) m.sail = Math.max(0, m.sail - A.sail * k * rng.range(0.5, 1.5));
  ship.fire = Math.min(1, ship.fire + (A.fire * k * rng.range(0.5, 1.5)) / t);
  kill(ship, Math.round(A.casualties * k * rng.range(0.3, 1.5) * (ship.crew / 260)));
}
