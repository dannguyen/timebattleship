import { AMMO, TUNING } from './config';
import { friendInTheWay } from './ai';
import { PLUNGE, awash, beginDeath, shatterHull, wound, type Death } from './death';
import { dropMast, showerShip, strikeShip, strikeTorpedo, toLocal, type HitResult } from './damage';
import { launch, orderFire, serveGuns, serveSecondary, tubesBear, tubesReady, type Shot, type Torpedo } from './gunnery';
import { Rng, clamp, forward, starboard, wrap } from './math';
import { pressure, sailShip, workShip, type Ship, type Side, type Wind } from './ship';
import { SmallArms, type Musketry } from './smallarms';
import { halfWidth } from './specs';

export type WorldEvent =
  | { type: 'gun'; ship: Ship; side: Side; x: number; y: number; z: number; bearing: number; gun: number; weight: number }
  | Musketry
  | { type: 'splash'; x: number; z: number; big: boolean; weight: number }
  | { type: 'airburst'; x: number; y: number; z: number }
  | { type: 'hit'; ship: Ship; by: number; weight: number; x: number; y: number; z: number; result: HitResult }
  | { type: 'launch'; ship: Ship; n: number }
  | { type: 'torpedo'; ship: Ship; by: number; x: number; z: number }
  | { type: 'mast'; ship: Ship; index: number }
  | { type: 'rudder'; ship: Ship }
  | { type: 'wheel'; ship: Ship }
  | { type: 'ablaze'; ship: Ship }
  | { type: 'explode'; ship: Ship }
  | { type: 'collide'; a: Ship; b: Ship; x: number; z: number; force: number }
  | { type: 'struck'; ship: Ship }
  | { type: 'sinking'; ship: Ship; cause: Death['cause'] }
  /** Something aboard a dying ship goes up. */
  | { type: 'burst'; ship: Ship; x: number; y: number; z: number; size: number }
  /** She has stopped settling and is going. */
  | { type: 'plunge'; ship: Ship }
  | { type: 'sunk'; ship: Ship };

const mass = (s: Ship) => s.spec.length * s.spec.beam ** 2;

/** Run down by something far heavier, a hull is stove in and fills. */
function ram(s: Ship, closing: number, odds: number) {
  const hurt = (closing * 0.006 * Math.min(8, odds)) / s.spec.toughness;
  if (hurt > 0.1) s.leak += Math.min(s.hull, hurt) * 0.03;
  s.hull = Math.max(0, s.hull - hurt);
}

export type Controller = (world: World, ship: Ship, dt: number) => void;

/** The whole battle. No rendering, no input: anything that fills in a ship's Command can play. */
export class World {
  ships: Ship[] = [];
  shots: Shot[] = [];
  torpedoes: Torpedo[] = [];
  controllers = new Map<number, Controller>();
  events: WorldEvent[] = [];
  time = 0;
  /** When a gun last went off. */
  lastGun: number | null = null;
  wind: Wind;
  readonly rng: Rng;
  readonly smallArms: SmallArms;
  private windBase: Wind;

  constructor(seed: number) {
    this.rng = new Rng(seed);
    this.smallArms = new SmallArms(seed);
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
      workShip(ship, dt);
      // A great shell sets the magazine off there and then. An ordinary fire has to eat its way down to it.
      if (ship.fire >= 1 && ship.status !== 'sinking') {
        this.lose(ship, 'fire');
        if (ship.overkill > 0.15) this.blowUp(ship);
      }
      if (ship.status === 'fighting') this.fight(ship, dt);
      this.checkFate(ship, dt);
    }
    this.collide(dt);
    this.flyShots(dt);
    this.runTorpedoes(dt);
  }

  private fight(ship: Ship, dt: number) {
    if (ship.cmd.hold) {
      ship.cmd.fire = null;
      for (const side of [-1, 1] as const) for (const g of ship.guns[side]) g.fuse = null;
    }
    if (ship.cmd.fire) {
      orderFire(ship, ship.cmd.fire.side, ship.cmd.fire.rolling, this.rng);
      ship.cmd.fire = null;
    }
    ship.tubesIn -= dt;
    const at = ship.cmd.torpedo;
    ship.cmd.torpedo = null;
    if (at && !ship.cmd.hold && tubesReady(ship) && tubesBear(ship, at)) {
      const fish = launch(ship, at);
      this.torpedoes.push(...fish);
      this.lastGun = this.time;
      this.events.push({ type: 'launch', ship, n: fish.length });
    }
    this.letOff(ship, dt);
    this.smallArms.serve(this, ship, dt);
    if (!ship.secondary.length) return;
    serveSecondary(ship, this.enemiesOf(ship), (at) => !friendInTheWay(this, ship, at), dt, this.rng, (shots, bearing) => {
      this.shots.push(...shots);
      for (const { x, y, z, weight } of shots) this.events.push({ type: 'gun', ship, side: 1, x, y, z, bearing, gun: -1, weight });
    });
  }

  private letOff(ship: Ship, dt: number) {
    serveGuns(ship, dt, this.rng, (shots, gun, side, bearing) => {
      this.shots.push(...shots);
      const { x, y, z } = shots[0];
      this.events.push({ type: 'gun', ship, side, x, y, z, bearing, gun: ship.guns[side].indexOf(gun), weight: gun.shot });
    });
  }

  private lose(ship: Ship, cause: Death['cause']) {
    ship.status = 'sinking';
    ship.death = beginDeath(ship, cause, this.rng);
    for (const side of [-1, 1] as const) for (const g of ship.guns[side]) g.fuse = null;
    this.events.push({ type: 'sinking', ship, cause });
  }

  /** The long business of dying: fires spread, guns cook off, masts go, and at last so does she. */
  private die(ship: Ship, d: Death, dt: number) {
    const { rng } = this;
    const before = d.progress;
    d.age += dt;
    d.progress += d.rate * dt;
    ship.flood = Math.min(1, ship.flood + dt * d.rate * 2);
    // Fire runs through her until the sea puts it out.
    if (ship.fire > 0) ship.fire = clamp(ship.fire + (d.progress < 0.55 ? 0.012 : -d.rate * 3) * dt, 0, 1);
    this.letOff(ship, dt);
    if (d.magazineAt !== null && d.age >= d.magazineAt) this.blowUp(ship);
    d.next -= dt;
    if (d.next <= 0 && d.progress < PLUNGE + 0.1) {
      d.next = rng.range(2.5, 8) / (0.6 + ship.fire * 1.4);
      const fwd = forward(ship.heading);
      const stb = starboard(ship.heading);
      const f = rng.range(-0.38, 0.38) * ship.spec.length;
      const s = rng.range(-0.35, 0.35) * ship.spec.beam;
      if (ship.fire > 0.15) {
        this.events.push({ type: 'burst', ship, x: ship.x + fwd.x * f + stb.x * s, y: ship.spec.deckHeight + 1, z: ship.z + fwd.z * f + stb.z * s, size: rng.range(0.7, 1.8) * Math.sqrt(ship.spec.length / 50) });
        ship.crew -= Math.min(ship.crew, Math.round(ship.crew * rng.range(0, 0.05)));
        // Guns left loaded go off as the flames reach them.
        const side = rng.chance(0.5) ? 1 : -1;
        const loaded = ship.guns[side].filter((g) => g.alive && g.timer <= 0 && g.fuse === null);
        for (let i = 0; i < 3 && loaded.length; i++) loaded[Math.floor(rng.range(0, loaded.length))].fuse = rng.range(0, 1.5);
      }
      const standing = ship.masts.flatMap((m, i) => (m.standing ? [i] : []));
      if (standing.length && d.progress > 0.2 && rng.chance(0.3 + ship.fire * 0.4)) this.events.push({ type: 'mast', ship, index: dropMast(ship, standing[Math.floor(rng.range(0, standing.length))]) });
    }
    if (before < PLUNGE && d.progress >= PLUNGE) this.events.push({ type: 'plunge', ship });
    if (d.progress >= 1) {
      ship.status = 'sunk';
      this.events.push({ type: 'sunk', ship });
    }
  }

  /** The fire has reached the magazine. */
  private blowUp(ship: Ship) {
    ship.blownUp = true;
    shatterHull(ship, ship.death!, this.rng);
    ship.crew = Math.round(ship.crew * 0.25);
    ship.hull = 0;
    for (let i = 0; i < ship.masts.length; i++) if (ship.masts[i].standing) this.events.push({ type: 'mast', ship, index: dropMast(ship, i) });
    for (const side of [-1, 1] as const) for (const g of ship.guns[side]) g.alive = false;
    this.events.push({ type: 'explode', ship });
  }

  private checkFate(ship: Ship, dt: number) {
    if ((ship.status === 'fighting' || ship.status === 'struck') && ship.flood >= 1) {
      this.lose(ship, 'flood');
    } else if (ship.status === 'fighting' && pressure(ship) >= ship.stubbornness) {
      ship.status = 'struck';
      for (const side of [-1, 1] as const) for (const g of ship.guns[side]) g.fuse = null;
      this.events.push({ type: 'struck', ship });
    } else if (ship.death && ship.status === 'sinking') this.die(ship, ship.death, dt);
  }

  private flyShots(tick: number) {
    if (this.events.some((e) => e.type === 'gun')) this.lastGun = this.time;
    for (const shot of this.shots) {
      // Small steps, so that nothing skips through a hull between two ticks.
      const steps = Math.ceil((AMMO[shot.ammo].speed * tick) / 2.5);
      for (let i = 0; i < steps && !shot.dead; i++) this.fly(shot, tick / steps);
    }
    this.shots = this.shots.filter((s) => !s.dead);
  }

  private runTorpedoes(dt: number) {
    for (const t of this.torpedoes) {
      const d = forward(t.heading);
      t.x += d.x * t.speed * dt;
      t.z += d.z * t.speed * dt;
      t.left -= t.speed * dt;
      for (const ship of this.ships) {
        if (ship.id === t.owner || awash(ship)) continue;
        const at = toLocal(ship, t.x, 0, t.z);
        if (Math.abs(at.s) > halfWidth(ship.spec, at.f) || Math.abs(at.f) > ship.spec.length / 2) continue;
        t.left = 0;
        strikeTorpedo(ship, t.weight, at.f, this.rng);
        wound(ship, t.x, t.z, t.weight * 4);
        if (ship.death) ship.death.rate *= 1.5;
        this.events.push({ type: 'torpedo', ship, by: t.owner, x: t.x, z: t.z });
        break;
      }
    }
    this.torpedoes = this.torpedoes.filter((t) => t.left > 0);
  }

  private fly(shot: Shot, dt: number) {
    shot.vy -= AMMO[shot.ammo].gravity * dt;
    shot.x += shot.vx * dt;
    shot.y += shot.vy * dt;
    shot.z += shot.vz * dt;
    shot.travelled += Math.hypot(shot.vx, shot.vz) * dt;
    if (shot.burstAt && shot.travelled >= shot.burstAt) {
      shot.dead = true;
      this.events.push({ type: 'airburst', x: shot.x, y: Math.max(20, shot.y), z: shot.z });
      for (const ship of this.ships) {
        if (ship.id === shot.owner || ship.status === 'sunk') continue;
        const cool = ship.fire < 0.25;
        showerShip(ship, shot.x, shot.z, this.rng);
        if (cool && ship.fire >= 0.25) this.events.push({ type: 'ablaze', ship });
      }
      return;
    }
    for (const ship of this.ships) {
      if (ship.id === shot.owner || awash(ship)) continue;
      const cool = ship.fire < 0.25;
      const result = strikeShip(ship, shot, dt, this.rng);
      if (!result) continue;
      const weight = shot.weight * (result.exploded ? 2 : 1);
      if (result.kind !== 'rig' && result.kind !== 'armour') wound(ship, shot.x, shot.z, weight);
      // Firing into a wreck finishes her sooner.
      if (ship.death) ship.death.rate *= 1 + Math.min(0.5, (weight / 1500) * (57 / ship.spec.length));
      if (cool && ship.fire >= 0.25) this.events.push({ type: 'ablaze', ship });
      if (result.wheelLost) this.events.push({ type: 'wheel', ship });
      this.events.push({ type: 'hit', ship, by: shot.owner, weight: shot.weight, x: shot.x, y: shot.y, z: shot.z, result });
      if (result.mastLost !== null) this.events.push({ type: 'mast', ship, index: result.mastLost });
      if (result.rudderLost) this.events.push({ type: 'rudder', ship });
      if (result.stops) {
        shot.dead = true;
        break;
      }
    }
    if (!shot.dead && shot.y <= 0) {
      shot.dead = true;
      this.events.push({ type: 'splash', x: shot.x, z: shot.z, big: shot.ammo !== 'grape', weight: shot.weight });
    }
  }

  /** Hulls are chains of circles; overlapping ones shove the ships apart. */
  private collide(dt: number) {
    for (let i = 0; i < this.ships.length; i++)
      for (let j = i + 1; j < this.ships.length; j++) {
        const a = this.ships[i];
        const b = this.ships[j];
        if (awash(a) || awash(b)) continue;
        if (Math.hypot(a.x - b.x, a.z - b.z) > (a.spec.length + b.spec.length) / 2) continue;
        let worst = { depth: 0, nx: 0, nz: 0, fa: 0, fb: 0 };
        const fa = forward(a.heading);
        const fb = forward(b.heading);
        // Long thin hulls need more circles.
        const na = Math.max(3, Math.round(a.spec.length / a.spec.beam / 1.2));
        const nb = Math.max(3, Math.round(b.spec.length / b.spec.beam / 1.2));
        for (let p = -na; p <= na; p++)
          for (let q = -nb; q <= nb; q++) {
            const oa = (p / na) * (a.spec.length / 2 - 3);
            const ob = (q / nb) * (b.spec.length / 2 - 3);
            const ra = Math.abs(p) === na ? a.spec.beam * 0.3 : Math.max(a.spec.beam * 0.2, halfWidth(a.spec, oa));
            const rb = Math.abs(q) === nb ? b.spec.beam * 0.3 : Math.max(b.spec.beam * 0.2, halfWidth(b.spec, ob));
            const dx = b.x + fb.x * ob - a.x - fa.x * oa;
            const dz = b.z + fb.z * ob - a.z - fa.z * oa;
            const d = Math.hypot(dx, dz) || 0.01;
            const depth = ra + rb - d;
            if (depth > worst.depth) worst = { depth, nx: dx / d, nz: dz / d, fa: oa, fb: ob };
          }
        if (worst.depth <= 0) continue;
        const { depth, nx, nz } = worst;
        // The heavier ship gives way less.
        const [ma, mb] = [mass(a), mass(b)];
        const ka = mb / (ma + mb);
        const kb = 1 - ka;
        a.x -= nx * depth * ka;
        a.z -= nz * depth * ka;
        b.x += nx * depth * kb;
        b.z += nz * depth * kb;
        // Ships lying locked together are fended off, bows swinging apart until one can sail clear.
        for (const [s, f, way] of [[a, fa, 1], [b, fb, -1]] as const) {
          const towards = (f.x * nx + f.z * nz) * way;
          const o = starboard(s.heading);
          if (Math.abs(s.speed) < 2 && towards > -0.25) s.heading = wrap(s.heading - Math.sign((o.x * nx + o.z * nz) * way || 1) * 0.07 * dt);
        }
        const closing = (fa.x * a.speed - fb.x * b.speed) * nx + (fa.z * a.speed - fb.z * b.speed) * nz;
        if (closing <= 0) continue;
        // Each ship loses the part of her way that was carrying her into the other.
        a.speed -= closing * ka * (fa.x * nx + fa.z * nz);
        b.speed += closing * kb * (fb.x * nx + fb.z * nz);
        // And is levered round by the blow.
        a.yawRate += ((fa.x * nz - fa.z * nx) * -worst.fa * closing * ka) / (a.spec.length * 8);
        b.yawRate += ((fb.x * nz - fb.z * nx) * worst.fb * closing * kb) / (b.spec.length * 8);
        if (closing > 1.5) {
          ram(a, closing, mb / ma);
          ram(b, closing, ma / mb);
          this.events.push({ type: 'collide', a, b, x: a.x + fa.x * worst.fa, z: a.z + fa.z * worst.fa, force: closing });
        }
      }
  }
}
