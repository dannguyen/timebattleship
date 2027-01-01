import { TUNING } from './config';
import { dropMast, strikeShip, type HitResult } from './damage';
import { orderFire, serveGuns, type Shot } from './gunnery';
import { Rng, forward, wrap } from './math';
import { pressure, sailShip, workShip, type Ship, type Side, type Wind } from './ship';

export type WorldEvent =
  | { type: 'gun'; ship: Ship; side: Side; x: number; y: number; z: number; bearing: number; gun: number }
  | { type: 'splash'; x: number; z: number; big: boolean }
  | { type: 'hit'; ship: Ship; by: number; x: number; y: number; z: number; result: HitResult }
  | { type: 'mast'; ship: Ship; index: number }
  | { type: 'rudder'; ship: Ship }
  | { type: 'wheel'; ship: Ship }
  | { type: 'ablaze'; ship: Ship }
  | { type: 'explode'; ship: Ship }
  | { type: 'collide'; a: Ship; b: Ship; x: number; z: number; force: number }
  | { type: 'struck'; ship: Ship }
  | { type: 'sinking'; ship: Ship }
  | { type: 'sunk'; ship: Ship };

export type Controller = (world: World, ship: Ship, dt: number) => void;

/** The whole battle. No rendering, no input: anything that fills in a ship's Command can play. */
export class World {
  ships: Ship[] = [];
  shots: Shot[] = [];
  controllers = new Map<number, Controller>();
  events: WorldEvent[] = [];
  time = 0;
  wind: Wind;
  readonly rng: Rng;
  private windBase: Wind;

  constructor(seed: number) {
    this.rng = new Rng(seed);
    this.windBase = { from: this.rng.range(-Math.PI, Math.PI), strength: this.rng.range(0.9, 1.15) };
    this.wind = { ...this.windBase };
  }

  add(ship: Ship, controller?: Controller) {
    this.ships.push(ship);
    if (controller) this.controllers.set(ship.id, controller);
  }

  setWind(wind: Wind) {
    this.windBase = { ...wind };
    this.wind = { ...wind };
  }

  enemiesOf(ship: Ship) {
    return this.ships.filter((s) => s.team !== ship.team && s.status === 'fighting');
  }

  nearestEnemy(ship: Ship): Ship | null {
    let best: Ship | null = null;
    let bestD = Infinity;
    for (const s of this.enemiesOf(ship)) {
      const d = Math.hypot(s.x - ship.x, s.z - ship.z);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  /** Advances one fixed tick. Events pile up in `events` until the caller clears them. */
  step(dt = TUNING.dt) {
    this.time += dt;
    const t = this.time;
    this.wind.from = wrap(this.windBase.from + 0.16 * Math.sin(t / 47) + 0.07 * Math.sin(t / 17 + 2));
    this.wind.strength = this.windBase.strength * (1 + 0.07 * Math.sin(t / 23 + 1) + 0.04 * Math.sin(t / 9));

    for (const ship of this.ships) {
      if (ship.status === 'sunk') continue;
      if (ship.status === 'fighting') this.controllers.get(ship.id)?.(this, ship, dt);
      sailShip(ship, this.wind, dt);
      const before = ship.fire;
      workShip(ship, dt);
      if (before < 1 && ship.fire >= 1 && ship.status !== 'sinking') this.blowUp(ship);
      if (ship.status === 'fighting') this.fight(ship, dt);
      this.checkFate(ship, dt);
    }
    this.collide();
    this.flyShots(dt);
  }

  private fight(ship: Ship, dt: number) {
    if (ship.cmd.fire) {
      orderFire(ship, ship.cmd.fire.side, ship.cmd.fire.rolling, this.rng);
      ship.cmd.fire = null;
    }
    serveGuns(ship, dt, this.rng, (shots, gun, side, bearing) => {
      this.shots.push(...shots);
      const { x, y, z } = shots[0];
      this.events.push({ type: 'gun', ship, side, x, y, z, bearing, gun: ship.guns[side].indexOf(gun) });
    });
  }

  /** The fire has reached the magazine. */
  private blowUp(ship: Ship) {
    ship.blownUp = true;
    ship.status = 'sinking';
    ship.sinkTime = 7;
    ship.crew = Math.round(ship.crew * 0.25);
    ship.hull = 0;
    for (let i = 0; i < ship.masts.length; i++) if (ship.masts[i].standing) this.events.push({ type: 'mast', ship, index: dropMast(ship, i) });
    for (const side of [-1, 1] as const) for (const g of ship.guns[side]) g.alive = false;
    this.events.push({ type: 'explode', ship });
  }

  private checkFate(ship: Ship, dt: number) {
    if ((ship.status === 'fighting' || ship.status === 'struck') && ship.flood >= 1) {
      ship.status = 'sinking';
      this.events.push({ type: 'sinking', ship });
    } else if (ship.status === 'fighting' && pressure(ship) >= ship.stubbornness) {
      ship.status = 'struck';
      for (const side of [-1, 1] as const) for (const g of ship.guns[side]) g.fuse = null;
      this.events.push({ type: 'struck', ship });
    } else if (ship.status === 'sinking') {
      ship.sinkTime += dt;
      if (ship.sinkTime > 22) {
        ship.status = 'sunk';
        this.events.push({ type: 'sunk', ship });
      }
    }
  }

  private flyShots(dt: number) {
    for (const shot of this.shots) {
      shot.vy -= TUNING.gunnery.gravity * dt;
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      shot.z += shot.vz * dt;
      shot.travelled += Math.hypot(shot.vx, shot.vz) * dt;
      for (const ship of this.ships) {
        if (ship.id === shot.owner || ship.status === 'sunk') continue;
        const cool = ship.fire < 0.25;
        const result = strikeShip(ship, shot, dt, this.rng);
        if (!result) continue;
        if (cool && ship.fire >= 0.25) this.events.push({ type: 'ablaze', ship });
        if (result.wheelLost) this.events.push({ type: 'wheel', ship });
        this.events.push({ type: 'hit', ship, by: shot.owner, x: shot.x, y: shot.y, z: shot.z, result });
        if (result.mastLost !== null) this.events.push({ type: 'mast', ship, index: result.mastLost });
        if (result.rudderLost) this.events.push({ type: 'rudder', ship });
        if (result.stops) {
          shot.dead = true;
          break;
        }
      }
      if (!shot.dead && shot.y <= 0) {
        shot.dead = true;
        this.events.push({ type: 'splash', x: shot.x, z: shot.z, big: shot.ammo !== 'grape' });
      }
    }
    this.shots = this.shots.filter((s) => !s.dead);
  }

  /** Hulls are chains of circles; overlapping ones shove the ships apart. */
  private collide() {
    for (let i = 0; i < this.ships.length; i++)
      for (let j = i + 1; j < this.ships.length; j++) {
        const a = this.ships[i];
        const b = this.ships[j];
        if (a.status === 'sunk' || b.status === 'sunk') continue;
        if (Math.hypot(a.x - b.x, a.z - b.z) > (a.spec.length + b.spec.length) / 2) continue;
        let worst = { depth: 0, nx: 0, nz: 0, fa: 0, fb: 0 };
        const fa = forward(a.heading);
        const fb = forward(b.heading);
        for (let p = -3; p <= 3; p++)
          for (let q = -3; q <= 3; q++) {
            const oa = (p / 3) * (a.spec.length / 2 - 3);
            const ob = (q / 3) * (b.spec.length / 2 - 3);
            const ra = a.spec.beam * (Math.abs(p) === 3 ? 0.3 : 0.5);
            const rb = b.spec.beam * (Math.abs(q) === 3 ? 0.3 : 0.5);
            const dx = b.x + fb.x * ob - a.x - fa.x * oa;
            const dz = b.z + fb.z * ob - a.z - fa.z * oa;
            const d = Math.hypot(dx, dz) || 0.01;
            const depth = ra + rb - d;
            if (depth > worst.depth) worst = { depth, nx: dx / d, nz: dz / d, fa: oa, fb: ob };
          }
        if (worst.depth <= 0) continue;
        const { depth, nx, nz } = worst;
        a.x -= (nx * depth) / 2;
        a.z -= (nz * depth) / 2;
        b.x += (nx * depth) / 2;
        b.z += (nz * depth) / 2;
        const closing = (fa.x * a.speed - fb.x * b.speed) * nx + (fa.z * a.speed - fb.z * b.speed) * nz;
        if (closing <= 0) continue;
        // Each ship loses the part of her way that was carrying her into the other.
        a.speed -= closing * 0.5 * (fa.x * nx + fa.z * nz);
        b.speed += closing * 0.5 * (fb.x * nx + fb.z * nz);
        // And is levered round by the blow.
        a.yawRate += ((fa.x * nz - fa.z * nx) * -worst.fa * closing * 0.5) / (a.spec.length * 8);
        b.yawRate += ((fb.x * nz - fb.z * nx) * worst.fb * closing * 0.5) / (b.spec.length * 8);
        if (closing > 1.5) {
          a.hull = Math.max(0, a.hull - (closing * 0.006) / a.spec.toughness);
          b.hull = Math.max(0, b.hull - (closing * 0.006) / b.spec.toughness);
          this.events.push({ type: 'collide', a, b, x: a.x + fa.x * worst.fa, z: a.z + fa.z * worst.fa, force: closing });
        }
      }
  }
}
