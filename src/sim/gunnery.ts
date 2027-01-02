import { AMMO, TUNING, type AmmoId } from './config';
import { DEG, bearing, clamp, forward, starboard, wrap, type Rng } from './math';
import { SIDES, canFire, portsShut, turretAt, type Gun, type Ship, type Side } from './ship';
import { isBlind } from './specs';

const G = TUNING.gunnery;

export interface Shot {
  owner: number;
  ammo: AmmoId;
  /** Weight of shot, in pounds. */
  weight: number;
  shell: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  travelled: number;
  dead: boolean;
  /** Distance at which a time fuse goes off in the air. */
  burstAt?: number;
  /** The last ship this went clean through. */
  through?: number;
}

type Flight = { speed: number; gravity: number };

/** Elevation needed to pass through (range, dy). Falls back to 45 degrees when out of reach. */
export function solveElevation(range: number, dy: number, { speed, gravity }: Flight): number {
  const k = (gravity * range * range) / (2 * speed * speed);
  const disc = range * range - 4 * k * (k + dy);
  if (disc < 0) return Math.PI / 4;
  return Math.atan((range - Math.sqrt(disc)) / (2 * k));
}

/** Distance travelled before falling to height dy relative to the muzzle. */
export function rangeAt(elev: number, dy: number, { speed, gravity }: Flight): number {
  const vy = speed * Math.sin(elev);
  const t = (vy + Math.sqrt(Math.max(0, vy * vy - 2 * gravity * dy))) / gravity;
  return speed * Math.cos(elev) * t;
}

export const sideOf = (s: Ship, p: { x: number; z: number }): Side => {
  const stb = starboard(s.heading);
  return (p.x - s.x) * stb.x + (p.z - s.z) * stb.z >= 0 ? 1 : -1;
};

/** Angle of a point from the beam of the given side; within `traverse` means the guns bear. */
export const offBeam = (s: Ship, side: Side, p: { x: number; z: number }) =>
  wrap(bearing(p.x - s.x, p.z - s.z) - (s.heading + (side * Math.PI) / 2));

/** Would this gun, or every turret she has, be pointing into her own upperworks? */
export const masked = (s: Ship, brg: number, mount = -1) => {
  const t = mount < 0 ? s.spec.turrets : [s.spec.turrets[mount]];
  return t.length > 0 && t.every((k) => isBlind(k, brg - s.heading));
};

export interface Solution {
  bearing: number;
  elevation: number;
  bears: boolean;
  /** Where the middle of the broadside will land right now, roll and heel included. */
  landing: { x: number; z: number; range: number };
  /** Share of elevation the roll is currently stealing (radians, signed). */
  rollError: number;
}

/** What the battery would do if fired this instant. The player's aiming marker and the guns share this. */
export function solve(s: Ship, side: Side, aim: Ship['cmd']['aim'], ammo: AmmoId, mount = -1): Solution {
  const turrets = s.spec.turrets;
  if (turrets.length && mount < 0) {
    // Speak for the first turret that can shoot.
    const all = turrets.map((_, i) => solve(s, side, aim, ammo, i));
    return all.find((k) => k.bears) ?? all[0];
  }
  const a = AMMO[ammo];
  const at = mount < 0 ? s : turretAt(s, mount);
  const high = aim.y ?? a.aimHeight;
  const off = offBeam(s, side, aim);
  const wantBrg = bearing(aim.x - at.x, aim.z - at.z);
  const brg = mount >= 0 ? s.turrets[mount] : s.heading + (side * Math.PI) / 2 + clamp(off, -G.traverse, G.traverse);
  const range = Math.max(15, Math.hypot(aim.x - at.x, aim.z - at.z));
  const wanted = solveElevation(range, high - s.spec.gunHeight, a);
  // A heeled ship depresses her lee guns and lifts her weather guns.
  const tilt = side * s.heel;
  const laid = clamp(wanted, G.minElevation - tilt, s.spec.elevation - tilt);
  const rollError = -side * s.roll * G.rollError;
  const elevation = laid + rollError;
  // Scale the intended range by how far roll and the elevation stops throw the shot off.
  const drop = Math.min(0, high - s.spec.gunHeight);
  const actual = rangeAt(elevation, drop, a);
  const reach = wanted < Math.PI / 4 ? (range * actual) / rangeAt(wanted, drop, a) : actual;
  return {
    bearing: brg,
    elevation,
    bears: mount >= 0 ? Math.abs(wrap(wantBrg - brg)) < 0.05 && !masked(s, brg, mount) : Math.abs(off) <= G.traverse,
    landing: { x: at.x + Math.sin(brg) * reach, z: at.z - Math.cos(brg) * reach, range: reach },
    rollError,
  };
}

/** Starts the ordered guns' fuses. Returns how many will fire. */
export function orderFire(s: Ship, side: Side, rolling: boolean, rng: Rng): number {
  const ready = s.guns[side].filter((g) => canFire(s, side, g) && (g.mount < 0 || solve(s, side, s.cmd.aim, s.ammo, g.mount).bears));
  const fired: number[] = [];
  ready.forEach((g) => {
    // Every deck ripples from forward at the same time.
    const i = (fired[g.deck] = (fired[g.deck] ?? -1) + 1);
    g.rolling = rolling;
    g.fuse = rolling ? i * G.rollingInterval + rng.range(0, 0.2 + s.spec.ignition * 0.5) : rng.range(0, s.spec.ignition);
  });
  return ready.length;
}

/** Counts down fuses and lets guns off at the ship's current aim point. */
export function serveGuns(s: Ship, dt: number, rng: Rng, onFire: (shots: Shot[], gun: Gun, side: Side, brg: number) => void) {
  for (const side of SIDES) {
    for (const g of s.guns[side]) {
      if (g.fuse === null) continue;
      if (!g.alive || (g.mount >= 0 && masked(s, s.turrets[g.mount], g.mount)) || (g.deck === 0 && portsShut(s, side))) {
        g.fuse = null;
        continue;
      }
      g.fuse -= dt;
      if (g.fuse > 0) continue;
      g.fuse = null;
      g.timer = s.spec.reload * rng.range(0.9, 1.15);
      // A pivot gun is one gun, so firing it to port leaves it empty to starboard too.
      if (g.pivot) {
        const twin = s.guns[-side as Side][s.guns[side].indexOf(g)];
        twin.timer = g.timer;
        twin.fuse = null;
      }
      const sol = solve(s, side, s.cmd.aim, s.ammo, g.mount);
      onFire(discharge(s, side, g, sol, rng), g, side, sol.bearing);
    }
  }
}

/** Without her directors a battleship's guns are laid by eye. */
const blindness = (s: Ship) => 1 + 2.5 * (1 - s.director);

function discharge(s: Ship, side: Side, g: Gun, sol: Solution, rng: Rng): Shot[] {
  const a = AMMO[s.ammo];
  const fwd = forward(s.heading);
  const stb = starboard(s.heading);
  const reach = side * (s.spec.beam / 2 + (g.pivot ? -1.5 : 0.6));
  let x = s.x + fwd.x * g.f + stb.x * reach;
  let z = s.z + fwd.z * g.f + stb.z * reach;
  if (g.mount >= 0) {
    // Muzzles side by side, out beyond the turret wall.
    const t = s.spec.turrets[g.mount];
    const at = turretAt(s, g.mount);
    const out = forward(s.turrets[g.mount]);
    const across = starboard(s.turrets[g.mount]);
    const r = t.radius + t.barrel;
    const mates = s.guns[side].filter((k) => k.mount === g.mount);
    const k = (mates.indexOf(g) - (mates.length - 1) / 2) * t.gap;
    x = at.x + out.x * r + across.x * k;
    z = at.z + out.z * r + across.z * k;
  }
  const range = Math.max(40, sol.landing.range);
  const converge = g.mount >= 0 ? 0 : -side * Math.atan((-g.f * G.convergence) / range);
  const skill = (g.rolling ? G.rollingAccuracy : 1) * a.spread * s.spec.scatter * blindness(s) * (1.3 - 0.3 * (s.crew / s.spec.crew));
  // Each deck is laid for its own height.
  const near = Math.min(range, 400);
  const high = s.cmd.aim.y ?? a.aimHeight;
  const lay =
    solveElevation(near, high - g.y, a) - solveElevation(near, high - s.spec.gunHeight, a);
  const shots: Shot[] = [];
  for (let i = 0; i < a.pellets; i++) {
    const elev = sol.elevation + (Math.abs(lay) < 0.3 ? lay : 0) + rng.gauss() * G.sigmaElevation * skill;
    const brg = sol.bearing + converge + rng.gauss() * G.sigmaBearing * skill;
    const v = a.speed * (1 + rng.gauss() * 0.008);
    shots.push({
      owner: s.id,
      ammo: s.ammo,
      weight: g.shot,
      shell: g.shell && s.ammo !== 'chain' && s.ammo !== 'grape',
      x,
      y: g.y,
      z,
      vx: Math.sin(brg) * Math.cos(elev) * v,
      vy: Math.sin(elev) * v,
      vz: -Math.cos(brg) * Math.cos(elev) * v,
      travelled: 0,
      dead: false,
      // Set to open just short of the target.
      burstAt: s.ammo === 'type3' ? Math.max(60, range - TUNING.airburst.short - (g.mount >= 0 ? s.spec.turrets[g.mount].radius + s.spec.turrets[g.mount].barrel : 0)) : undefined,
    });
  }
  return shots;
}

/** The smaller mounts fight for themselves: each trains on the nearest enemy it can reach and fires when loaded. */
export function serveSecondary(s: Ship, foes: Ship[], clear: (at: { x: number; z: number }) => boolean, dt: number, rng: Rng, onFire: (shots: Shot[], brg: number) => void) {
  const a = AMMO.he;
  const fwd = forward(s.heading);
  const stb = starboard(s.heading);
  s.spec.secondary.forEach((m, i) => {
    const state = s.secondary[i];
    if (state.hp <= 0) return;
    state.timer -= dt * (0.3 + 0.7 * (s.crew / s.spec.crew));
    const x = s.x + fwd.x * m.f + stb.x * m.s;
    const z = s.z + fwd.z * m.f + stb.z * m.s;
    let best: { brg: number; range: number; x: number; z: number } | null = null;
    for (const foe of foes) {
      const flight = Math.hypot(foe.x - x, foe.z - z) / a.speed;
      const v = forward(foe.heading);
      const at = { x: foe.x + v.x * foe.speed * flight, z: foe.z + v.z * foe.speed * flight };
      const range = Math.hypot(at.x - x, at.z - z);
      const brg = bearing(at.x - x, at.z - z);
      if (range > m.range || Math.abs(wrap(brg - s.heading - m.face)) > m.arc) continue;
      if (!best || range < best.range) best = { brg, range, ...at };
    }
    const want = best ? best.brg : s.heading + m.face;
    const off = wrap(want - state.bearing);
    state.bearing = wrap(state.bearing + clamp(off, -0.6 * dt, 0.6 * dt));
    if (!best || s.cmd.hold || state.timer > 0 || Math.abs(off) > 0.04 || !clear(best)) return;
    state.timer = m.reload * rng.range(0.85, 1.2);
    const out = forward(state.bearing);
    const across = starboard(state.bearing);
    const lay = solveElevation(Math.max(20, best.range), a.aimHeight - m.y, a);
    const shots = Array.from({ length: m.guns }, (_, k): Shot => {
      const elev = lay + rng.gauss() * G.sigmaElevation * 1.1 * blindness(s);
      const brg = state.bearing + rng.gauss() * G.sigmaBearing * 1.1 * blindness(s);
      const q = (k - (m.guns - 1) / 2) * 1.3;
      return {
        owner: s.id, ammo: 'he', weight: m.shot, shell: true,
        x: x + out.x * (m.radius + 4) + across.x * q, y: m.y, z: z + out.z * (m.radius + 4) + across.z * q,
        vx: Math.sin(brg) * Math.cos(elev) * a.speed, vy: Math.sin(elev) * a.speed, vz: -Math.cos(brg) * Math.cos(elev) * a.speed,
        travelled: 0, dead: false,
      };
    });
    onFire(shots, state.bearing);
  });
}

export interface Torpedo {
  owner: number;
  x: number;
  z: number;
  heading: number;
  weight: number;
  speed: number;
  left: number;
}

/** Tubes train on either beam, but not near the bow or stern. */
export const tubesBear = (s: Ship, at: { x: number; z: number }) => {
  const side = sideOf(s, at);
  return Math.abs(offBeam(s, side, at)) < 60 * DEG;
};
export const tubesReady = (s: Ship) => s.torpedoes > 0 && s.tubesIn <= 0;

/** A salvo in a narrow fan. */
export function launch(s: Ship, at: { x: number; z: number }): Torpedo[] {
  const t = s.spec.torpedoes!;
  const n = Math.min(t.salvo, s.torpedoes);
  s.torpedoes -= n;
  s.tubesIn = 4;
  const side = sideOf(s, at);
  const fwd = forward(s.heading);
  const stb = starboard(s.heading);
  return Array.from({ length: n }, (_, i) => {
    const k = i - (n - 1) / 2;
    const out = side * (s.spec.beam / 2 + 2);
    const x = s.x + fwd.x * -k * 2 + stb.x * out;
    const z = s.z + fwd.z * -k * 2 + stb.z * out;
    return { owner: s.id, x, z, heading: bearing(at.x - s.x, at.z - s.z) + k * 1.6 * DEG, weight: t.weight, speed: t.speed, left: t.range };
  });
}

/** Where to send a torpedo so that it meets her. */
export const torpedoLead = (s: Ship, foe: Ship) => lead(s, foe, s.spec.torpedoes?.speed ?? 1, 8);

/** Where a ship holding her course will be when a shot fired now comes down. */
export const leadOn = (s: Ship, foe: Ship, ammo: AmmoId) => lead(s, foe, AMMO[ammo].speed, 2);

function lead(s: Ship, foe: Ship, speed: number, tries: number): { x: number; z: number } {
  const v = forward(foe.heading);
  let at = { x: foe.x, z: foe.z };
  for (let i = 0; i < tries; i++) {
    const flight = Math.hypot(at.x - s.x, at.z - s.z) / speed;
    at = { x: foe.x + v.x * foe.speed * flight, z: foe.z + v.z * foe.speed * flight };
  }
  return at;
}
