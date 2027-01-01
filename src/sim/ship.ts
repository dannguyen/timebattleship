import { AMMO, TUNING, type AmmoId } from './config';
import { DEG, approach, clamp, curve, forward, starboard, wrap, type Rng } from './math';
import type { ShipSpec } from './specs';

export type Side = 1 | -1;
export const SIDES: readonly Side[] = [-1, 1];

export interface Gun {
  f: number;
  /** Muzzle height above the water. */
  y: number;
  /** Weight of shot, in pounds. */
  shot: number;
  deck: number;
  shell: boolean;
  pivot: boolean;
  alive: boolean;
  /** Seconds until loaded. */
  timer: number;
  /** Seconds until an ordered shot goes off, or null. */
  fuse: number | null;
  rolling: boolean;
}

export interface Mast {
  hp: number;
  sail: number;
  standing: boolean;
}

export type Status = 'fighting' | 'struck' | 'sinking' | 'sunk';

/** The only way anything, human or AI, controls a ship. */
export interface Command {
  /** -1 = hard to port, 1 = hard to starboard. */
  helm: number;
  /** Index into TUNING.sailing.levels. */
  sail: number;
  ammo: AmmoId;
  aim: { x: number; z: number };
  fire: { side: Side; rolling: boolean } | null;
}

export interface Ship {
  id: number;
  team: number;
  name: string;
  spec: ShipSpec;
  cmd: Command;
  status: Status;
  x: number;
  z: number;
  heading: number;
  speed: number;
  yawRate: number;
  rudder: number;
  /** Share of canvas currently set, 0..1. */
  sail: number;
  /** Steady lean from the wind, positive = starboard side down. */
  heel: number;
  /** Oscillating roll from the swell, same sign as heel. */
  roll: number;
  rollPhase: number;
  hull: number;
  leak: number;
  flood: number;
  /** 0 = none, 1 = reaches the magazine. */
  fire: number;
  /** Part-casualties owed to the fire. */
  burns: number;
  blownUp: boolean;
  /** Engine power being delivered, 0..1, and the state of each paddle wheel. */
  engine: number;
  wheels: Record<Side, number>;
  rudderHp: number;
  masts: Mast[];
  guns: Record<Side, Gun[]>;
  /** Compass bearing the turret points along, for ships that have one. */
  turret: number;
  ammo: AmmoId;
  crew: number;
  /** Resolve at which this crew gives up: bigger = more stubborn. */
  stubbornness: number;
  sinkTime: number;
}

export interface Wind {
  from: number;
  /** 1 = a fresh breeze. */
  strength: number;
}

export function createShip(
  id: number,
  team: number,
  name: string,
  spec: ShipSpec,
  at: { x: number; z: number; heading: number },
  rng: Rng,
): Ship {
  const battery = (): Gun[] =>
    spec.decks.flatMap((d, deck) =>
      Array.from({ length: d.guns }, (_, i) => ({
        f: spec.length * (d.from + ((d.to - d.from) * i) / Math.max(1, d.guns - 1)),
        y: d.y,
        shot: d.shot,
        deck,
        shell: !!d.shell,
        pivot: !!d.pivot,
        alive: true,
        timer: 0,
        fuse: null,
        rolling: false,
      })),
    );
  return {
    id,
    team,
    name,
    spec,
    cmd: { helm: 0, sail: spec.masts.length ? 2 : 3, ammo: 'round', aim: { x: at.x, z: at.z - 1 }, fire: null },
    status: 'fighting',
    ...at,
    speed: spec.maxSpeed * 0.5,
    yawRate: 0,
    rudder: 0,
    sail: spec.steam ? 0 : TUNING.sailing.levels[2],
    heel: 0,
    roll: 0,
    rollPhase: rng.range(0, 6),
    hull: 1,
    leak: 0,
    flood: 0,
    fire: 0,
    burns: 0,
    blownUp: false,
    engine: spec.steam ? 1 : 0,
    wheels: { [-1]: 1, [1]: 1 } as Record<Side, number>,
    rudderHp: 1,
    masts: spec.masts.map(() => ({ hp: 1, sail: 1, standing: true })),
    guns: { [-1]: battery(), [1]: battery() } as Record<Side, Gun[]>,
    turret: at.heading + Math.PI / 2,
    ammo: 'round',
    crew: spec.crew,
    stubbornness: 1,
    sinkTime: 0,
  };
}

/** A big ship pressed by her canvas buries her lower lee gunports, so they have to be shut. */
export const portsShut = (s: Ship, side: Side) =>
  s.spec.decks.length > 1 && s.spec.decks[0].y < TUNING.gunnery.lowPortHeight && side * s.heel > TUNING.gunnery.portShutHeel;

/** Loaded, manned and able to run out. */
export const canFire = (s: Ship, side: Side, g: Gun) =>
  g.alive && g.timer <= 0 && g.fuse === null && !(g.deck === 0 && portsShut(s, side));

export const crewFrac = (s: Ship) => s.crew / s.spec.crew;

/** Share of the ship's rig still pulling, 0..1. */
export function rigFrac(s: Ship): number {
  let sum = 0;
  s.masts.forEach((m, i) => {
    if (m.standing) sum += s.spec.masts[i].drive * (0.25 + 0.75 * m.sail);
  });
  return sum;
}

export const gunsAlive = (s: Ship) =>
  (s.guns[1].filter((g) => g.alive).length + s.guns[-1].filter((g) => g.alive).length) / (s.guns[1].length * 2);

export function loadedFrac(s: Ship, side: Side): number {
  const guns = s.guns[side];
  return guns.filter((g) => canFire(s, side, g)).length / guns.length;
}

/** How much punishment the crew has taken; they strike at `stubbornness`. */
export function pressure(s: Ship): number {
  const mastsLost = s.masts.filter((m) => !m.standing).length;
  return (
    (1 - crewFrac(s)) * 1.25 + (1 - s.hull) * 0.55 + mastsLost * 0.12 + (1 - gunsAlive(s)) * 0.45 + s.flood * 0.45 + s.fire * 0.3
  );
}

/** 1 = fresh, 0 = about to haul down the colours. */
export const resolve = (s: Ship) => clamp(1 - pressure(s) / s.stubbornness, 0, 1);

/** Signed angle from the bow to where the wind is coming from. Positive = wind over the starboard side. */
export const windAngle = (heading: number, wind: Wind) => wrap(wind.from - heading);

/** How near the wind this ship can point before her sails stop drawing. */
export const noGo = (spec: ShipSpec) => TUNING.sailing.noGo - spec.weatherly * DEG;

/** Steam the ship can raise: both wheels turning, stokers at work, and water below the fires. */
export const steamPower = (s: Ship) =>
  s.spec.steam ? ((s.wheels[1] + s.wheels[-1]) / 2) * (0.5 + 0.5 * crewFrac(s)) * (s.flood > 0.6 ? 0 : 1) : 0;

/** With enough steam up, a ship goes where she likes and the wind is only a detail. */
export const underSteam = (s: Ship) => steamPower(s) * s.engine > 0.3;

/** The speed a heading will eventually give. Shared with the AI's look-ahead. */
export function targetSpeed(s: Ship, heading: number, sail: number, wind: Wind): number {
  let off = Math.abs(windAngle(heading, wind)) / DEG;
  // A more weatherly rig gets the same drive at a finer angle.
  if (off < 90) off = 90 - ((90 - off) * (90 - TUNING.sailing.noGo / DEG)) / (90 - noGo(s.spec) / DEG);
  const drive = curve(TUNING.sailing.polar, off);
  const drag = (1 - 0.45 * s.flood) * (s.status === 'fighting' ? 1 : 0.4);
  const canvas = s.spec.maxSpeed * drive * Math.pow(sail, 0.6) * rigFrac(s) * (0.6 + 0.4 * wind.strength) * drag;
  if (!s.spec.steam) return canvas;
  const steam = s.spec.steam.speed * steamPower(s) * s.engine * drag;
  // Sails help a steamer on a fair wind and only hold her back a little on a foul one.
  return canvas > 0 ? Math.hypot(steam, canvas) : steam + canvas * 0.35;
}

/** Best turn rate available at a speed. */
export function turnAuthority(s: Ship, speed: number): number {
  const bite = clamp(Math.abs(speed) / (s.spec.maxSpeed * 0.5), underSteam(s) ? 0.35 : 0.1, 1);
  const rudder = 0.3 + 0.7 * s.rudderHp;
  const heavy = 1 - 0.4 * s.flood;
  return s.spec.turnRate * bite * rudder * heavy;
}

/** Heavy hulls are slow to gather way and slower to lose it, which is what carries them through a tack. */
export const speedTau = (s: Ship, speed: number, target: number) =>
  target > speed
    ? TUNING.sailing.accelTau * Math.pow(s.spec.length / 48, 0.6)
    : TUNING.sailing.decelTau * Math.pow(Math.max(1, s.spec.length / 48), 2);

export const inIrons = (s: Ship, wind: Wind) =>
  !underSteam(s) &&
  Math.abs(windAngle(s.heading, wind)) < noGo(s.spec) && s.speed < s.spec.maxSpeed * 0.16 && s.sail > 0.1;

export function sailShip(s: Ship, wind: Wind, dt: number) {
  const T = TUNING.sailing;
  const fighting = s.status === 'fighting';
  const helm = fighting ? clamp(s.cmd.helm, -1, 1) : 0;
  const S = TUNING.steam;
  // A crippled steamer falls back on her canvas.
  const steaming = s.spec.steam && steamPower(s) > 0.3;
  const mastless = s.masts.length === 0;
  const wantSail = fighting && !mastless ? (steaming ? S.canvas : T.levels)[s.cmd.sail] : 0;
  if (s.spec.steam) s.engine = approach(s.engine, fighting ? (mastless ? S.mastless : S).engine[s.cmd.sail] : 0, S.response * dt);

  s.sail = approach(s.sail, wantSail, T.sailRate * (0.35 + 0.65 * crewFrac(s)) * dt);
  s.rudder = approach(s.rudder, helm, T.rudderRate * dt);

  const target = targetSpeed(s, s.heading, s.sail, wind);
  s.speed += ((target - s.speed) / speedTau(s, s.speed, target)) * dt;

  // The helmsman reverses the wheel when making sternway, so helm always means "turn this way".
  let yaw = s.rudder * turnAuthority(s, s.speed);
  // Pointing too near the wind, the headsails push the bow off to whichever side it already leans.
  const off = windAngle(s.heading, wind);
  if (Math.abs(off) < noGo(s.spec)) {
    const foreRig = s.masts[0]?.standing ? s.masts[0].sail : 0;
    yaw -= Math.sign(off) * 0.02 * s.sail * foreRig * wind.strength;
  }
  if (s.spec.steam) yaw += (s.wheels[-1] - s.wheels[1]) * S.pull * s.engine;
  s.yawRate += ((yaw - s.yawRate) / T.yawTau) * dt;
  s.heading = wrap(s.heading + s.yawRate * dt);

  const fwd = forward(s.heading);
  const stb = starboard(s.heading);
  const beamWind = -Math.sin(off); // positive = blowing towards starboard
  const drift = beamWind * T.leeway * wind.strength * (0.3 + 0.7 * s.sail);
  s.x += (fwd.x * s.speed + stb.x * drift) * dt;
  s.z += (fwd.z * s.speed + stb.z * drift) * dt;

  const heel = beamWind * T.maxHeel * s.sail * rigFrac(s) * wind.strength + s.yawRate * -0.25;
  s.heel += (heel - s.heel) * clamp(dt / 1.8, 0, 1);
  s.rollPhase += (dt * Math.PI * 2) / T.rollPeriod;
  s.roll = Math.sin(s.rollPhase) * T.rollAmp * (0.75 + 0.25 * Math.sin(s.rollPhase * 0.37));
}

export function workShip(s: Ship, dt: number) {
  if (s.spec.turret && s.status === 'fighting') {
    const off = wrap(Math.atan2(s.cmd.aim.x - s.x, s.z - s.cmd.aim.z) - s.turret);
    const most = s.spec.turret.turn * dt;
    s.turret = wrap(s.turret + clamp(off, -most, most));
  }
  const hands = crewFrac(s);
  if (s.cmd.ammo !== s.ammo && s.status === 'fighting') {
    s.ammo = s.cmd.ammo;
    for (const side of SIDES)
      for (const g of s.guns[side]) {
        g.fuse = null;
        g.timer = Math.max(g.timer, s.spec.reload * TUNING.gunnery.swapCost);
      }
  }
  const loading = 0.3 + 0.7 * hands;
  for (const side of SIDES) for (const g of s.guns[side]) if (g.timer > 0) g.timer -= dt * loading;

  const D = TUNING.damage;
  s.leak = Math.max(0, s.leak - D.leakRepair * hands * dt * 10);
  const inflow = s.leak + (s.hull < 0.25 ? (0.25 - s.hull) * D.floodFromHull * 4 : 0);
  s.flood = clamp(s.flood + (inflow - D.pumpRate * hands) * dt, 0, 1);
  if (s.fire > 0) {
    const F = TUNING.fire;
    s.fire = clamp(s.fire + (s.fire * F.growth - F.fight * hands) * dt, 0, 1);
    s.hull = Math.max(0, s.hull - s.fire * F.hull * dt);
    s.burns += s.fire * F.casualties * hands * dt;
    const lost = Math.min(s.crew, Math.floor(s.burns));
    s.crew -= lost;
    s.burns -= lost;
  }
  if (s.rudderHp < 0.6) s.rudderHp = Math.min(0.6, s.rudderHp + D.rudderRepair * hands * dt);
}

export const maxRange = (ammo: AmmoId) =>
  (AMMO[ammo].speed ** 2 * Math.sin(2 * TUNING.gunnery.maxElevation)) / TUNING.gunnery.gravity;
