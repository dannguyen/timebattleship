import { AMMO, TUNING, type AmmoId } from './config';
import { bearing, clamp, forward, starboard, wrap, type Rng } from './math';
import { SIDES, canFire, portsShut, type Gun, type Ship, type Side } from './ship';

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
}

/** Elevation needed to pass through (range, dy). Falls back to 45 degrees when out of reach. */
export function solveElevation(range: number, dy: number, speed: number): number {
  const k = (G.gravity * range * range) / (2 * speed * speed);
  const disc = range * range - 4 * k * (k + dy);
  if (disc < 0) return Math.PI / 4;
  return Math.atan((range - Math.sqrt(disc)) / (2 * k));
}

/** Distance travelled before falling to height dy relative to the muzzle. */
export function rangeAt(elev: number, dy: number, speed: number): number {
  const vy = speed * Math.sin(elev);
  const t = (vy + Math.sqrt(Math.max(0, vy * vy - 2 * G.gravity * dy))) / G.gravity;
  return speed * Math.cos(elev) * t;
}

export const sideOf = (s: Ship, p: { x: number; z: number }): Side => {
  const stb = starboard(s.heading);
  return (p.x - s.x) * stb.x + (p.z - s.z) * stb.z >= 0 ? 1 : -1;
};

/** Angle of a point from the beam of the given side; within `traverse` means the guns bear. */
export const offBeam = (s: Ship, side: Side, p: { x: number; z: number }) =>
  wrap(bearing(p.x - s.x, p.z - s.z) - (s.heading + (side * Math.PI) / 2));

/** Would a turret's guns be pointing over her own pilot house? */
export const masked = (s: Ship, brg: number) => !!s.spec.turret && Math.abs(wrap(brg - s.heading)) < s.spec.turret.blind;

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
export function solve(s: Ship, side: Side, aim: { x: number; z: number }, ammo: AmmoId): Solution {
  const a = AMMO[ammo];
  const off = offBeam(s, side, aim);
  const wantBrg = bearing(aim.x - s.x, aim.z - s.z);
  const brg = s.spec.turret ? s.turret : s.heading + (side * Math.PI) / 2 + clamp(off, -G.traverse, G.traverse);
  const range = Math.max(15, Math.hypot(aim.x - s.x, aim.z - s.z));
  const wanted = solveElevation(range, a.aimHeight - s.spec.gunHeight, a.speed);
  // A heeled ship depresses her lee guns and lifts her weather guns.
  const tilt = side * s.heel;
  const laid = clamp(wanted, G.minElevation - tilt, G.maxElevation - tilt);
  const rollError = -side * s.roll * G.rollError;
  const elevation = laid + rollError;
  // Scale the intended range by how far roll and the elevation stops throw the shot off.
  const drop = Math.min(0, a.aimHeight - s.spec.gunHeight);
  const actual = rangeAt(elevation, drop, a.speed);
  const reach = wanted < Math.PI / 4 ? (range * actual) / rangeAt(wanted, drop, a.speed) : actual;
  return {
    bearing: brg,
    elevation,
    bears: s.spec.turret ? Math.abs(wrap(wantBrg - brg)) < 0.05 && !masked(s, brg) : Math.abs(off) <= G.traverse,
    landing: { x: s.x + Math.sin(brg) * reach, z: s.z - Math.cos(brg) * reach, range: reach },
    rollError,
  };
}

/** Starts the ordered guns' fuses. Returns how many will fire. */
export function orderFire(s: Ship, side: Side, rolling: boolean, rng: Rng): number {
  const ready = s.guns[side].filter((g) => canFire(s, side, g));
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
      if (!g.alive || masked(s, s.turret) || (g.deck === 0 && portsShut(s, side))) {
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
      const sol = solve(s, side, s.cmd.aim, s.ammo);
      onFire(discharge(s, side, g, sol, rng), g, side, sol.bearing);
    }
  }
}

function discharge(s: Ship, side: Side, g: Gun, sol: Solution, rng: Rng): Shot[] {
  const a = AMMO[s.ammo];
  const fwd = forward(s.heading);
  const stb = starboard(s.heading);
  const reach = side * (s.spec.beam / 2 + (g.pivot ? -1.5 : 0.6));
  let x = s.x + fwd.x * g.f + stb.x * reach;
  let z = s.z + fwd.z * g.f + stb.z * reach;
  if (s.spec.turret) {
    // Two muzzles side by side at the turret wall.
    const out = forward(s.turret);
    const across = starboard(s.turret);
    const r = s.spec.turret.radius + 0.6;
    const k = s.guns[side].indexOf(g) ? 1 : -1;
    x = s.x + fwd.x * s.spec.turret.f + out.x * r + across.x * k;
    z = s.z + fwd.z * s.spec.turret.f + out.z * r + across.z * k;
  }
  const range = Math.max(40, sol.landing.range);
  const converge = -side * Math.atan((-g.f * G.convergence) / range);
  const skill = (g.rolling ? G.rollingAccuracy : 1) * a.spread * s.spec.scatter * (1.3 - 0.3 * (s.crew / s.spec.crew));
  // Each deck is laid for its own height.
  const near = Math.min(range, 400);
  const lay =
    solveElevation(near, a.aimHeight - g.y, a.speed) - solveElevation(near, a.aimHeight - s.spec.gunHeight, a.speed);
  const shots: Shot[] = [];
  for (let i = 0; i < a.pellets; i++) {
    const elev = sol.elevation + (Math.abs(lay) < 0.3 ? lay : 0) + rng.gauss() * G.sigmaElevation * skill;
    const brg = sol.bearing + converge + rng.gauss() * G.sigmaBearing * skill;
    const v = a.speed * (1 + rng.gauss() * 0.008);
    shots.push({
      owner: s.id,
      ammo: s.ammo,
      weight: g.shot,
      shell: g.shell && s.ammo === 'round',
      x,
      y: g.y,
      z,
      vx: Math.sin(brg) * Math.cos(elev) * v,
      vy: Math.sin(elev) * v,
      vz: -Math.cos(brg) * Math.cos(elev) * v,
      travelled: 0,
      dead: false,
    });
  }
  return shots;
}
