import { describe, expect, it } from 'vitest';
import { TUNING } from '../src/sim/config';
import { strikeShip } from '../src/sim/damage';
import { offBeam, rangeAt, sideOf, solve, solveElevation, type Shot } from '../src/sim/gunnery';
import { DEG, Rng, bearing, forward, starboard, wrap } from '../src/sim/math';
import { createShip, inIrons, windAngle, type Ship } from '../src/sim/ship';
import { SPECS } from '../src/sim/specs';
import { World } from '../src/sim/world';

const ship = (heading = 0, x = 0, z = 0, id = 1) =>
  createShip(id, id, 'Test', SPECS.frigate, { x, z, heading }, new Rng(1));

function sail(s: Ship, seconds: number, wind = { from: 0, strength: 1 }, each?: () => void) {
  const w = new World(1);
  w.setWind(wind);
  w.add(s);
  for (let i = 0; i < seconds * 60; i++) {
    each?.();
    w.step();
  }
  return w;
}

describe('conventions', () => {
  it('has north at -z and turns clockwise', () => {
    expect(forward(0).z).toBeCloseTo(-1);
    expect(forward(90 * DEG).x).toBeCloseTo(1);
    expect(starboard(0).x).toBeCloseTo(1);
    expect(bearing(1, 0)).toBeCloseTo(90 * DEG);
  });
  it('tells port from starboard on any heading', () => {
    expect(sideOf(ship(0), { x: 10, z: 0 })).toBe(1);
    expect(sideOf(ship(180 * DEG), { x: 10, z: 0 })).toBe(-1);
    expect(offBeam(ship(0), 1, { x: 10, z: 0 })).toBeCloseTo(0);
    expect(offBeam(ship(0), -1, { x: -10, z: 0 })).toBeCloseTo(0);
  });
  it('puts wind over the correct side', () => {
    expect(windAngle(0, { from: 90 * DEG, strength: 1 })).toBeGreaterThan(0);
  });
});

describe('sailing', () => {
  const settled = (off: number) => {
    const s = ship(off * DEG);
    s.cmd.sail = 3;
    // Hold course against headsail push and drift in the wind direction.
    sail(s, 60, undefined, () => (s.cmd.helm = Math.max(-1, Math.min(1, wrap(off * DEG - s.heading) * 4))));
    return s.speed;
  };
  it('is fastest on a broad reach and cannot sail into the wind', () => {
    const [close, beam, broad, run] = [65, 90, 125, 180].map(settled);
    expect(broad).toBeGreaterThan(beam);
    expect(beam).toBeGreaterThan(close);
    expect(broad).toBeGreaterThan(run);
    expect(settled(0)).toBeLessThan(0.5);
  });
  it('turns to starboard on positive helm', () => {
    const s = ship(120 * DEG);
    s.cmd.helm = 1;
    sail(s, 4);
    expect(wrap(s.heading - 120 * DEG)).toBeGreaterThan(0.1);
  });

  const tack = (speed: number) => {
    const s = ship(70 * DEG);
    s.speed = speed;
    s.sail = 1;
    s.cmd.sail = 3;
    s.cmd.helm = -1;
    let stuck = false;
    let across = 0;
    let t = 0;
    sail(s, 90, undefined, () => {
      t += 1 / 60;
      stuck ||= inIrons(s, { from: 0, strength: 1 });
      if (!across && wrap(s.heading) < -60 * DEG) across = t;
    });
    return { stuck, across };
  };
  it('tacks cleanly with way on', () => {
    const r = tack(8.5);
    expect(r.across).toBeGreaterThan(0);
    expect(r.across).toBeLessThan(35);
  });
  it('misses stays when slow, but always gets out again', () => {
    const r = tack(2);
    expect(r.stuck).toBe(true);
    expect(r.across).toBeGreaterThan(0);
  });
  it('heels away from the wind', () => {
    const s = ship(90 * DEG); // wind from north is over the port side
    sail(s, 10);
    expect(s.heel).toBeGreaterThan(0);
  });
});

describe('gunnery', () => {
  it('solves elevations that land where intended', () => {
    for (const r of [60, 150, 300, 420]) expect(rangeAt(solveElevation(r, -1, 130), -1, 130)).toBeCloseTo(r, 1);
  });
  it('clamps training to the gun ports', () => {
    const sol = solve(ship(0), 1, { x: 10, z: -200 }, 'round');
    expect(sol.bears).toBe(false);
    expect(wrap(sol.bearing - 90 * DEG)).toBeCloseTo(-TUNING.gunnery.traverse);
  });
  it('shortens the range of the lee guns when heeled', () => {
    const s = ship(0);
    s.heel = 6 * DEG;
    const lee = solve(s, 1, { x: 400, z: 0 }, 'round').landing.range;
    const weather = solve(s, -1, { x: -400, z: 0 }, 'round').landing.range;
    expect(lee).toBeLessThan(weather - 50);
  });
  it('hits a target abeam with most of a close broadside', () => {
    const w = new World(5);
    w.setWind({ from: 0, strength: 1 });
    const a = ship(90 * DEG, 0, 0, 1);
    const b = ship(90 * DEG, 0, 110, 2);
    w.add(a);
    w.add(b);
    a.cmd.aim = { x: 8, z: 110 };
    a.cmd.fire = { side: 1, rolling: false };
    let hits = 0;
    for (let i = 0; i < 240; i++) {
      w.step();
      hits += w.events.filter((e) => e.type === 'hit' && e.ship === b).length;
      w.events = [];
    }
    expect(hits).toBeGreaterThan(8);
    expect(b.hull).toBeLessThan(1);
  });
});

describe('damage', () => {
  /** Puts 200 shots into a fresh ship from one direction and counts the dead. */
  const bleed = (from: 'side' | 'stern') => {
    let dead = 0;
    const rng = new Rng(9);
    for (let i = 0; i < 200; i++) {
      const s = ship(0);
      const shot: Shot =
        from === 'side'
          ? { owner: 9, ammo: 'round', x: -5.5, y: 3, z: rng.range(-12, 12), vx: 130, vy: 0, vz: 0, travelled: 100, dead: false }
          : { owner: 9, ammo: 'round', x: rng.range(-3, 3), y: 3, z: 23.5, vx: 0, vy: 0, vz: -130, travelled: 100, dead: false };
      strikeShip(s, shot, 1 / 60, rng);
      dead += s.spec.crew - s.crew;
    }
    return dead / 200;
  };
  it('makes a stern rake far bloodier than a broadside hit', () => {
    expect(bleed('stern')).toBeGreaterThan(bleed('side') * 3);
  });
  it('slows a ship that loses a mast', () => {
    const whole = ship(120 * DEG);
    const hurt = ship(120 * DEG);
    hurt.masts[1].standing = false;
    sail(whole, 30);
    sail(hurt, 30);
    expect(hurt.speed).toBeLessThan(whole.speed * 0.75);
  });
  it('sinks a holed ship once pumps are overwhelmed', () => {
    const s = ship(120 * DEG);
    s.leak = 0.05;
    sail(s, 60);
    expect(['sinking', 'sunk', 'struck']).toContain(s.status);
  });
  it('separates ships that run into each other', () => {
    const a = ship(90 * DEG, -30, 0, 1);
    const b = ship(0, 10, 0, 2);
    const w = new World(1);
    w.setWind({ from: 200 * DEG, strength: 1 });
    w.add(a);
    w.add(b);
    for (let i = 0; i < 60 * 30; i++) w.step();
    expect(w.events.some((e) => e.type === 'collide')).toBe(true);
    for (const s of [a, b]) expect(Number.isFinite(s.x + s.z + s.heading + s.speed)).toBe(true);
  });
});
