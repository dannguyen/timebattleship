import { describe, expect, it } from 'vitest';
import { Rng } from '../src/sim/math';
import { createShip, type Side } from '../src/sim/ship';
import { SPECS, type ShipSpec } from '../src/sim/specs';
import { Hands } from '../src/view/crew';
import { crewSpots } from '../src/view/details';
import { beat } from '../src/view/walk';

const all = Object.values(SPECS) as ShipSpec[];
const DT = 1 / 60;

function aboard(spec: ShipSpec) {
  const ship = createShip(1, 0, 'A', spec, { x: 0, z: 0, heading: 0 }, new Rng(1));
  const foe = createShip(2, 1, 'B', SPECS.frigate, { x: 60, z: 0, heading: 0 }, new Rng(1));
  const hands = new Hands(ship, crewSpots(spec));
  const run = (seconds: number, side: Side | 0, each?: () => void) => {
    const at = { f: 0, s: side * 60 };
    if (side) ship.cmd.aim = { x: at.s, z: 0 };
    const marks = { [-1]: side < 0 ? { foe, range: 50 } : null, [1]: side > 0 ? { foe, range: 50 } : null } as Record<Side, { foe: typeof foe; range: number } | null>;
    for (let i = 0; i < seconds * 60; i++) {
      hands.update(DT, side ? marks : null, { [-1]: side < 0 ? at : null, [1]: side > 0 ? at : null } as Record<Side, typeof at | null>);
      each?.();
    }
  };
  const on = () => hands.men.filter((m) => !['gone', 'below', 'leap', 'dead'].includes(m.act));
  /** Anyone standing somewhere he couldn't be. */
  const astray = () => on().filter((m) => !m.roof && !hands.ground.clear(m.f, m.s, 0.06));
  return { ship, hands, run, on, astray };
}

describe.each(all)('the hands of the $rate', (spec) => {
  it('man whichever rail is engaged, and never walk through anything on the way', () => {
    const { hands, run, on, astray } = aboard(spec);
    let bad = 0;
    const check = () => (bad += astray().length);
    expect(astray()).toHaveLength(0);
    for (const side of [1, -1, 1] as const) {
      run(40, side, check);
      const armed = on().filter((m) => m.armed);
      if (spec.form === 'raft') expect(on()).toHaveLength(0);
      else {
        expect(armed.length).toBeGreaterThan(2);
        const there = armed.filter((m) => m.act === 'ready' && Math.sign(m.s) === side && hands.ground.reach(m.f) - Math.abs(m.s) < 0.3);
        expect(there.length).toBeGreaterThan(armed.length * 0.85);
        expect(hands.volley(side, 5, 'musket', { f: 0, s: side * 60 }, true).length).toBeGreaterThan(0);
      }
    }
    // Stood down, they go back to where they came from.
    run(60, 0, check);
    expect(on().filter((m) => m.role !== 'gun' && Math.hypot(m.f - m.home.f, m.s - m.home.s) < 0.1).length).toBeGreaterThan(on().filter((m) => m.role !== 'gun').length * 0.85);
    expect(bad).toBe(0);
  });

  it('keep clear of you as you walk, without backing into anything', () => {
    const { hands, run, on, astray } = aboard(spec);
    let bad = 0;
    for (const m of on().filter((q) => !q.roof).slice(0, 12)) {
      // Walk up to him and stand where he is.
      const to = { f: m.f, s: m.s };
      hands.you = { f: m.f + 2, s: m.s };
      run(1, 0, () => {
        hands.you!.f = Math.max(to.f, hands.you!.f - 1.6 * 2 * DT);
        bad += astray().length;
      });
    }
    expect(bad).toBe(0);
  });

  it('fall one by one as she loses men, and lie there for a while', () => {
    const { ship, hands, run, on } = aboard(spec);
    const n = hands.men.length;
    run(1, 0);
    ship.crew = Math.round(spec.crew * 0.6);
    run(1, 0);
    expect(on().length).toBe(Math.ceil((n * ship.crew) / spec.crew));
    expect(hands.men.filter((m) => m.act === 'dead').length + hands.men.filter((m) => m.roof && m.act === 'gone').length).toBe(n - on().length);
    run(100, 0);
    expect(hands.men.filter((m) => m.act === 'dead')).toHaveLength(0);
  });

  it('leave her as she sinks, with nobody aboard at the end', () => {
    const { ship, run, on, astray } = aboard(spec);
    ship.status = 'sinking';
    ship.death = { cause: 'flood', age: 0, progress: 0, rate: 0.01, trim: 0.5, list: 0.5, split: null, next: 99, magazineAt: null };
    let bad = 0;
    run(62, 0, () => {
      ship.death!.progress += 0.01 * DT;
      bad += astray().length;
    });
    expect(bad).toBe(0);
    expect(on()).toHaveLength(0);
  });
});

it.each(all.filter((s) => s.form === 'timber' && !s.steam?.wheelR))('leaves the captain of the $rate room at either rail', (spec) => {
  const { run, on } = aboard(spec);
  for (const side of [1, -1] as const) {
    run(40, side);
    expect(Math.min(...on().map((m) => Math.abs(m.f - beat(spec).f)))).toBeGreaterThan(1);
  }
});

it.each([SPECS.frigate, SPECS.victory, SPECS.hood])('lets you walk the length of the engaged rail of the $rate without jostling anyone', (spec) => {
  const { hands, run, on, astray } = aboard(spec);
  run(30, 1);
  let [touched, steps, bad] = [0, 0, 0];
  const s = hands.ground.reach(0) - 0.5;
  const you = { f: -0.15 * spec.length, s };
  hands.you = you;
  run((0.3 * spec.length) / 2.5, 1, () => {
    you.f += 2.5 * DT;
    steps++;
    if (on().some((m) => Math.hypot(m.f - you.f, m.s - you.s) < 0.55)) touched++;
    bad += astray().length;
  });
  expect(bad).toBe(0);
  expect(touched).toBeLessThan(steps * 0.05);
});

it('puts men at the guns on an open deck, who clear away when one fires and serve it after', () => {
  const { ship, hands, run } = aboard(SPECS.victory);
  const crew = () => hands.men.filter((m) => m.role === 'gun');
  run(10, 1);
  expect(crew().length).toBeGreaterThan(10);
  expect(crew().every((m) => m.act === 'stand-by')).toBe(true);
  for (const g of ship.guns[1]) g.timer = SPECS.victory.reload;
  run(0.5, 1);
  expect(crew().every((m) => m.act === 'clear')).toBe(true);
  run(4, 1);
  expect(crew().some((m) => m.act === 'ram')).toBe(true);
});

it('knocks down the men near a hit, and the living get up again', () => {
  const { hands, run } = aboard(SPECS.seventyfour);
  const m = hands.men[0];
  hands.blow(m.f + 0.5, m.s, 0, 2);
  expect(m.act).toBe('down');
  run(8, 0);
  expect(m.act).not.toBe('down');
  expect(hands.men.every((q) => q.act !== 'dead')).toBe(true);
});
