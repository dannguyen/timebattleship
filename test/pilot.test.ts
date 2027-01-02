import { describe, expect, it } from 'vitest';
import { DEG, Rng, bearing, wrap } from '../src/sim/math';
import { Pilot, forecast, type Point } from '../src/sim/pilot';
import { createShip, type Ship } from '../src/sim/ship';
import { SPECS, type SpecId } from '../src/sim/specs';
import { World } from '../src/sim/world';

const at = (b: number, d: number) => ({ x: Math.sin(b * DEG) * d, z: -Math.cos(b * DEG) * d });

function sail(id: SpecId, marks: Point[], heading: number | null, limit = 2400, extra: (w: World) => void = () => {}) {
  const world = new World(3);
  world.setWind({ from: 0, strength: 1 });
  const rng = new Rng(1);
  const ship = createShip(1, 0, 'Test', SPECS[id], { x: 0, z: 0, heading: 90 * DEG }, rng);
  ship.cmd.sail = 2;
  const pilot = new Pilot(marks, heading);
  world.add(ship, (w, s, dt) => pilot.step(s, w.wind, w.ships, dt));
  extra(world);
  let nearest = Infinity;
  const end = marks[marks.length - 1] ?? ship;
  let passed: number | null = null;
  while (world.time < limit && pilot.doing !== 'arrived' && !(passed !== null && world.time > passed + 60)) {
    world.step();
    nearest = Math.min(nearest, ...world.ships.slice(1).map((o) => Math.hypot(o.x - ship.x, o.z - ship.z)));
    if (!pilot.marks.length) passed ??= world.time;
  }
  return { ship, pilot, world, nearest, off: Math.hypot(ship.x - end.x, ship.z - end.z), passed, time: world.time };
}

const FLEET: SpecId[] = ['galleon', 'sloop', 'frigate', 'victory', 'susquehanna', 'monitor', 'fletcher', 'yamato'];

describe('sending her to a mark', () => {
  for (const id of FLEET)
    for (const b of [0, 45, 90, 180, 270])
      it(`${id} gets to a mark bearing ${b} from a north wind, and stops there`, () => {
        // A galleon dead to windward is a matter of patience.
        const r = sail(id, [at(b, 1100)], null, 4000);
        if (import.meta.env.VERBOSE) console.log(id, b, Math.round(r.time), Math.round(r.off), r.pilot.doing);
        expect(r.pilot.doing).toBe('arrived');
        expect(r.off).toBeLessThan(60 + r.ship.spec.length);
        expect(r.ship.cmd.sail).toBe(0);
      });

  for (const id of FLEET)
    it(`${id} comes onto the heading ordered and holds it`, () => {
      for (const h of [110, 180, 250]) {
        const r = sail(id, [at(135, 1100)], h * DEG);
        expect(r.passed).not.toBeNull();
        expect(Math.abs(wrap(r.ship.heading - h * DEG))).toBeLessThan(8 * DEG);
        expect(r.ship.speed).toBeGreaterThan(1);
      }
    });

  it('passes several marks in turn', () => {
    const marks = [at(90, 500), at(135, 900), at(200, 700)];
    const r = sail('frigate', marks, null);
    expect(r.pilot.doing).toBe('arrived');
    expect(r.off).toBeLessThan(100);
  });

  it('reaches a mark close on her beam, inside her turning circle', () => {
    for (const id of ['victory', 'yamato'] as const) expect(sail(id, [at(180, 60)], 90 * DEG).passed).not.toBeNull();
  });

  it('lies as near as she can to a heading in the eye of the wind', () => {
    const r = sail('frigate', [], 5 * DEG, 200);
    expect(r.pilot.pinched).toBe(true);
    expect(Math.abs(wrap(r.ship.heading))).toBeLessThan(75 * DEG);
    expect(r.ship.speed).toBeGreaterThan(1.5);
  });

  it('keeps clear of a ship lying in the way', () => {
    const r = sail('frigate', [at(90, 1000)], null, 2400, (w) => {
      const o: Ship = createShip(2, 1, 'Wreck', SPECS.victory, { ...at(90, 500), heading: 0 }, new Rng(2));
      o.status = 'struck';
      o.cmd.sail = 0;
      o.speed = 0;
      w.add(o);
    });
    expect(r.nearest).toBeGreaterThan(50);
    expect(r.pilot.doing).toBe('arrived');
  });

  it('foretells the track without disturbing the ship', () => {
    const r = sail('frigate', [at(0, 900)], null, 1);
    const before = JSON.stringify(r.ship);
    const f = forecast(r.ship, r.pilot, r.world.wind);
    expect(JSON.stringify(r.ship)).toBe(before);
    expect(f.seconds).not.toBeNull();
    const end = f.track[f.track.length - 1];
    expect(Math.hypot(end.x, end.z + 900)).toBeLessThan(110);
  });

  const fight = (id: SpecId, side: 1 | -1, mark: Point | null, foeAt: Point, seconds: number) => {
    const world = new World(3);
    world.setWind({ from: 0, strength: 1 });
    const s = createShip(1, 0, 'Test', SPECS[id], { x: 0, z: 0, heading: 90 * DEG }, new Rng(1));
    const foe = createShip(2, 1, 'Foe', SPECS.frigate, { ...foeAt, heading: 0 }, new Rng(2));
    s.cmd.sail = 2;
    const pilot = new Pilot(mark ? [mark] : [], null);
    pilot.engage = side;
    pilot.foe = foe;
    world.add(s, (w, me, dt) => pilot.step(me, w.wind, [], dt));
    const abeam = () => wrap(bearing(foe.x - s.x, foe.z - s.z) - s.heading - (side * Math.PI) / 2) / DEG;
    // Hove to, she drifts to leeward, so note where she was when she first had it right.
    let first: { x: number; z: number; t: number } | null = null;
    while (world.time < seconds) {
      world.step();
      if (pilot.settled && Math.abs(abeam()) < 10 && Math.abs(s.speed) < 2) first ??= { x: s.x, z: s.z, t: world.time };
    }
    return { s, foe, pilot, abeam, world, first };
  };

  for (const id of FLEET)
    for (const side of [1, -1] as const)
      it(`${id} heaves to at the mark with her ${side > 0 ? 'starboard' : 'port'} side to the enemy`, () => {
        // The enemy lies north or south of the mark, so that the heading asked for is across the wind.
        for (const z of [-300, 300]) {
          const mark = at(110, 900);
          const r = fight(id, side, mark, { x: mark.x, z: mark.z + z }, 700);
          if (import.meta.env.VERBOSE) console.log('E', id, side, z, Math.round(r.abeam()), r.s.speed.toFixed(1), Math.round(Math.hypot(r.s.x - mark.x, r.s.z - mark.z)), Math.round(r.first?.t ?? -1), 'first', r.first && Math.round(Math.hypot(r.first.x - mark.x, r.first.z - mark.z)));
          expect(r.pilot.settled).toBe(true);
          expect(Math.abs(r.abeam())).toBeLessThan(25);
          expect(Math.abs(r.s.speed)).toBeLessThan(2);
          expect(Math.hypot(r.first!.x - mark.x, r.first!.z - mark.z)).toBeLessThan(60 + r.s.spec.length);
        }
      });

  it('turns to follow an enemy who moves round her', () => {
    const mark = at(110, 600);
    const r = fight('frigate', 1, mark, { x: mark.x, z: mark.z + 200 }, 400);
    r.foe.x = mark.x - 200;
    r.foe.z = mark.z + 60;
    for (let i = 0; i < 60 * 200; i++) r.world.step();
    expect(Math.abs(r.abeam())).toBeLessThan(32);
  });

  it('keeps her side to the enemy and her distance under way, with no mark set', () => {
    for (const side of [1, -1] as const) {
      const r = fight('susquehanna', side, null, at(180, 300), 300);
      if (import.meta.env.VERBOSE) console.log('O', side, Math.round(r.abeam()), Math.round(Math.hypot(r.foe.x - r.s.x, r.foe.z - r.s.z)));
      expect(Math.abs(r.abeam())).toBeLessThan(30);
      const d = Math.hypot(r.foe.x - r.s.x, r.foe.z - r.s.z);
      expect(d).toBeGreaterThan(200);
      expect(d).toBeLessThan(430);
      expect(r.s.speed).toBeGreaterThan(2);
    }
  });

  it('says so when the wind stops her guns bearing', () => {
    const mark = at(110, 500);
    const r = fight('frigate', 1, mark, { x: mark.x + 300, z: mark.z }, 400);
    expect(r.pilot.pinched).toBe(true);
  });
});
