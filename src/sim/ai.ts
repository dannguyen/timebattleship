import { AMMO, TUNING, type AmmoId } from './config';
import { offBeam, solve, torpedoLead, tubesBear, tubesReady } from './gunnery';
import { DEG, Rng, bearing, clamp, forward, wrap } from './math';
import {
  gunsAlive,
  inIrons,
  loadedFrac,
  maxRange,
  noGo,
  pressure,
  rigFrac,
  speedTau,
  steamPower,
  targetSpeed,
  turnAuthority,
  underSteam,
  windAngle,
  type Ship,
  type Side,
} from './ship';
import { clearShare, firesShell } from './specs';
import type { Controller, World } from './world';

export interface AiOptions {
  seed: number;
  /** Aiming error as a share of range. */
  aimError?: number;
  /** Seconds between seeing a shot and ordering it. */
  reaction?: number;
  /** Preferred fighting distance. */
  preferRange?: number;
}

interface Plan {
  heading: number;
  turn: Side;
  score: number;
}

const NEAR = { step: 2, horizon: 24 };
/** Far off she must look past the cost of a tack, or she'd hold the wrong one for ever. */
const FAR = { step: 5, horizon: 75 };

/**
 * A captain. Several times a second it imagines sailing each possible course with
 * the real handling model and picks the one that ends up giving the best shots
 * for the fewest in return. Tacking, wearing, crossing sterns and keeping the
 * weather gauge all fall out of the scoring; it only ever issues Commands.
 */
export function createCaptain(opts: AiOptions): Controller {
  const rng = new Rng(opts.seed);
  const aimError = opts.aimError ?? 0.055;
  const reaction = opts.reaction ?? 0.8;
  const prefer = opts.preferRange ?? 115;
  let plan: Plan | null = null;
  let thinkIn = 0;
  let ammoIn = 0;
  let steady = 0;
  let target: Ship | null = null;
  let err = { range: 0, brg: 0 };

  return (world, me, dt) => {
    // Stay with one opponent until she is beaten or another is much nearer.
    const near = world.nearestEnemy(me);
    const gap = (s: Ship) => Math.hypot(s.x - me.x, s.z - me.z);
    if (!target || target.status !== 'fighting' || (near && gap(near) < gap(target) * 0.7)) target = near;
    const foe = target;
    if (!foe) {
      me.cmd.helm = 0;
      me.cmd.sail = 1;
      return;
    }
    const dist = Math.hypot(foe.x - me.x, foe.z - me.z);
    const fleeing = wantsToRun(me, foe);

    thinkIn -= dt;
    if (thinkIn <= 0 || !plan) {
      // Far off there is time to ponder, and a big fleet takes turns so they don't all think on the same tick.
      const turn = !plan && world.ships.length > 14 ? (opts.seed * 0.137) % 1 : 0;
      thinkIn = (dist > 900 && world.ships.length > 14 ? 1.5 : 0.5) + Math.abs(turn);
      plan = choosePlan(world, me, foe, fleeing, prefer, plan);
    }
    // Caught in irons: stop scheming and let her fall off onto the nearer tack.
    if (inIrons(me, world.wind)) {
      const lean: Side = windAngle(me.heading, world.wind) > 0 ? 1 : -1;
      plan = { heading: wrap(world.wind.from - lean * (noGo(me.spec) + 30 * DEG)), turn: -lean as Side, score: 0 };
      thinkIn = 2;
    }
    steer(me, plan);
    const foul = Math.abs(windAngle(me.heading, world.wind)) < noGo(me.spec);
    // A steamer furls for action and only sets canvas to run down a fair wind.
    if (underSteam(me) && me.masts.length) me.cmd.sail = (fleeing || dist > Math.max(260, prefer + 120)) && !foul ? 3 : 2;
    else if (!me.masts.length) me.cmd.sail = 3;
    else me.cmd.sail = fleeing || dist > 260 || foul ? 3 : 2;
    // Her captain knows better than to press a tender ship.
    if (me.spec.tender > 1) me.cmd.sail = Math.abs(me.heel) > TUNING.gunnery.swampHeel * 0.92 ? 1 : Math.min(2, me.cmd.sail);

    ammoIn -= dt;
    if (ammoIn <= 0) {
      ammoIn = 9;
      me.cmd.ammo = chooseAmmo(me, foe, dist, fleeing);
    }

    // Gunnery: lead the target, with an error that is redrawn for every broadside.
    const ammo = AMMO[me.ammo];
    const flight = dist / ammo.speed + 0.15;
    const v = forward(foe.heading);
    const lead = { x: foe.x + v.x * foe.speed * flight, z: foe.z + v.z * foe.speed * flight };
    const b = bearing(lead.x - me.x, lead.z - me.z) + err.brg;
    const r = Math.hypot(lead.x - me.x, lead.z - me.z) * (1 + err.range);
    me.cmd.aim = { x: me.x + Math.sin(b) * r, z: me.z - Math.cos(b) * r, y: aimHigh(foe, me.ammo) };

    const side: Side = offBeam(me, 1, lead) ** 2 < offBeam(me, -1, lead) ** 2 ? 1 : -1;
    const sol = solve(me, side, me.cmd.aim, me.ammo);
    const inReach = r < maxRange(me.ammo, me.spec) * (me.ammo === me.spec.ammo[0] || me.ammo === 'ap' ? (isLong(prefer) ? 0.9 : 0.62) : 0.8);
    const ready = loadedFrac(me, side);
    const live = me.guns[side].filter((g) => g.alive).length / me.guns[side].length;
    const raking = Math.abs(Math.cos(bearing(me.x - foe.x, me.z - foe.z) - foe.heading)) > 0.8;
    const enough = live > 0 && ready >= live * (raking ? 0.5 : 0.85);
    steady = sol.bears && inReach && enough ? steady + dt : 0;
    if (steady > reaction && !friendInTheWay(world, me, lead) && Math.abs(sol.rollError) < 0.18 * DEG) {
      me.cmd.fire = { side, rolling: raking || dist > 150 };
      err = { range: rng.gauss() * aimError, brg: rng.gauss() * aimError * 0.25 };
      steady = 0;
    }

    // Torpedoes go to ships worth one, near enough that they can't easily turn away.
    if (me.spec.torpedoes && tubesReady(me) && foe.spec.length > 40) {
      const at = torpedoLead(me, foe);
      const run = Math.hypot(at.x - me.x, at.z - me.z);
      const wait = foe.spec.armour > 20 ? 0.55 : 0.3;
      if (run < me.spec.torpedoes.range * wait && tubesBear(me, at) && !friendInTheWay(world, me, at)) me.cmd.torpedo = at;
    }
  };
}

/** Is a consort in, or nearly in, the path of a broadside at this point? */
export function friendInTheWay(world: World, me: Ship, at: { x: number; z: number }): boolean {
  const dx = at.x - me.x;
  const dz = at.z - me.z;
  const r = Math.hypot(dx, dz) || 1;
  return world.ships.some((s) => {
    if (s === me || s.team !== me.team || s.status === 'sunk') return false;
    const along = ((s.x - me.x) * dx + (s.z - me.z) * dz) / r;
    const aside = Math.abs((s.x - me.x) * dz - (s.z - me.z) * dx) / r;
    // Shot that misses carries on, so look past the target too.
    return along > 0 && along < r + 120 && aside < 12 + 0.42 * (me.spec.length + s.spec.length);
  });
}

/** Her belt turns anything, so gunners lay for a battleship's upperworks. */
export const aimHigh = (foe: Ship, ammo: AmmoId) => (foe.spec.form === 'steel' && ammo !== 'ap' ? foe.spec.deckHeight + 4.5 : undefined);

function wantsToRun(me: Ship, foe: Ship): boolean {
  const mine = pressure(me) / me.stubbornness;
  const theirs = pressure(foe) / foe.stubbornness;
  // No point showing her your stern unless you can outsail her.
  const legs = (s: Ship) => Math.hypot(s.spec.maxSpeed * rigFrac(s), (s.spec.steam?.speed ?? 0) * steamPower(s)) * (1 - 0.45 * s.flood);
  const canOutrun = legs(me) > legs(foe) * 1.02;
  return canOutrun && ((mine > 0.82 && mine > theirs + 0.3) || gunsAlive(me) < 0.15);
}

function chooseAmmo(me: Ship, foe: Ship, dist: number, fleeing: boolean): AmmoId {
  // High explosive bursts on the outside of thick armour.
  if (me.spec.ammo.includes('ap')) return foe.spec.armour > 20 ? 'ap' : 'he';
  // Chain and grape only rattle on iron.
  if (firesShell(me.spec)) return 'round';
  // Sweep a battleship's open decks when alongside her.
  if (foe.spec.form === 'steel' && dist < 75 + foe.spec.beam / 2) return 'grape';
  if (foe.spec.armour) return 'round';
  if (fleeing) return 'chain';
  if (dist < 65) return 'grape';
  const fresh = pressure(foe) < 0.2 && foe.masts.every((m) => m.standing);
  if (fresh && dist < 190 && rigFrac(foe) > 0.82) return 'chain';
  return 'round';
}

function steer(me: Ship, plan: Plan) {
  const off = wrap(plan.heading - me.heading);
  // Hold the chosen way round for big turns, so a tack isn't abandoned halfway.
  const turn = Math.abs(off) > 35 * DEG && Math.sign(off) !== plan.turn ? plan.turn : clamp(off * 2.6 - me.yawRate * 4, -1, 1);
  me.cmd.helm = turn;
}

function choosePlan(world: World, me: Ship, foe: Ship, fleeing: boolean, prefer: number, last: Plan | null): Plan {
  const friends = world.ships.filter((s) => s !== me && s !== foe && s.status !== 'sunk' && Math.hypot(s.x - me.x, s.z - me.z) < 320 + me.spec.length);
  let best: Plan | null = null;
  for (let i = 0; i < 24; i++) {
    const heading = wrap(i * 15 * DEG);
    for (const turn of [-1, 1] as const) {
      let score = imagine(world, me, foe, friends, heading, turn, fleeing, prefer);
      if (last) {
        score += 0.5 * Math.cos(heading - last.heading);
        if (last.turn === turn) score += 0.25;
      }
      if (!best || score > best.score) best = { heading, turn, score };
    }
  }
  return best!;
}

/** A captain who means to fight from far off values long shots that others would hold. */
const isLong = (prefer: number) => prefer > 200;

/** Plays one course forward against a foe who carries on as she is, and scores it. */
function imagine(world: World, me: Ship, foe: Ship, others: Ship[], heading: number, turn: Side, fleeing: boolean, prefer: number): number {
  const wind = world.wind;
  let { x, z, speed } = me;
  let h = me.heading;
  let fx = foe.x;
  let fz = foe.z;
  let fh = foe.heading;
  const fv = foe.speed;
  const steaming = underSteam(me);
  const sail = steaming ? me.sail : fleeing ? 1 : Math.max(me.sail, 0.72);
  const { step: STEP, horizon } = !fleeing && !isLong(prefer) && Math.hypot(fx - x, fz - z) > 450 ? FAR : NEAR;
  let score = 0;
  for (let t = STEP; t <= horizon; t += STEP) {
    const off = wrap(heading - h);
    const way = Math.abs(off) < 25 * DEG ? Math.sign(off) : turn;
    const turned = turnAuthority(me, speed) * STEP;
    h = wrap(h + way * (Math.abs(off) < 25 * DEG ? Math.min(Math.abs(off), turned) : turned));
    const target = targetSpeed(me, h, sail, wind);
    speed += ((target - speed) / speedTau(me, speed, target)) * STEP;
    const d = forward(h);
    x += d.x * speed * STEP;
    z += d.z * speed * STEP;
    fh += foe.yawRate * STEP * Math.exp(-t / 8);
    const fd = forward(fh);
    fx += fd.x * fv * STEP;
    fz += fd.z * fv * STEP;

    const dx = fx - x;
    const dz = fz - z;
    const r = Math.hypot(dx, dz);
    const toFoe = bearing(dx, dz);
    const rel = wrap(toFoe - h); // foe as seen from my bow
    const back = wrap(toFoe + Math.PI - fh); // me as seen from hers
    const weight = Math.exp((-t * 1.5) / horizon);

    let now = 0;
    const room = Math.max(42, 0.36 * (me.spec.length + foe.spec.length));
    if (r < room) now -= 3 * (1 - r / (room * 1.43));
    // Everyone else, friend or foe, struck or not, is something to keep clear of.
    for (const o of others) {
      const od = forward(o.heading);
      const q = Math.hypot(o.x + od.x * o.speed * t - x, o.z + od.z * o.speed * t - z);
      // Keep open order on the way in and close up only to fight.
      const berth = Math.max(r > 500 ? 170 : 95, 0.5 * (me.spec.length + o.spec.length));
      if (q < berth) now -= 2.6 * (1 - q / berth);
    }
    // Lying in irons is the worst place to be.
    if (!steaming && Math.abs(windAngle(h, wind)) < noGo(me.spec)) now -= speed < 2.5 ? 1.2 : 0.25;

    const close = clamp(1.25 - r / 300, 0, 1);
    const sternOn = back > 2.5 || back < -2.5 ? 1.5 : 0;
    const bowOn = Math.abs(back) < 0.5 ? 0.9 : 0;
    const bears = battery(me, rel);
    const loaded = readyBy(me, rel > 0 ? 1 : -1, t);
    const mine = isLong(prefer) ? clamp(1.25 - r / (prefer * 2.25), 0, 1) : close;
    const shot = bears * mine * loaded * (1 + sternOn + bowOn);
    const underFire = battery(foe, back) * close * readyBy(foe, back > 0 ? 1 : -1, t);
    const exposed = Math.abs(rel) > 2.5 ? 1.6 : Math.abs(rel) < 0.5 ? 1 : 0.35;

    if (fleeing) {
      now += r / 180 - underFire * exposed * 1.2 + shot * 0.3;
    } else {
      now += shot * 1.5 - underFire * exposed * 0.7;
      // Keeps rising with distance, or ships that overshoot would never turn back.
      now -= Math.min(1.6, Math.abs(r - prefer) / 190) + Math.max(0, r - Math.max(350, prefer + 80)) / 250;
      const gauge = (-dx * Math.sin(wind.from) + dz * Math.cos(wind.from)) / Math.max(r, 1);
      now += gauge * 0.18;
    }
    score += now * weight;
  }
  return score;
}

/** Share of her guns that can be pointed at something this far round from her bow. */
const battery = (s: Ship, rel: number) => (s.spec.turrets.length ? clearShare(s.spec, rel) : Math.abs(Math.sin(rel)) > 0.86 ? 1 : 0);

function readyBy(s: Ship, side: Side, t: number): number {
  const guns = s.guns[side];
  let n = 0;
  for (const g of guns) if (g.alive && g.timer < t) n++;
  return n / guns.length;
}
