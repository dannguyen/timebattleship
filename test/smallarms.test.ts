import { describe, expect, it } from 'vitest';
import { createCaptain } from '../src/sim/ai';
import { createBattle } from '../src/sim/battle';
import { Rng } from '../src/sim/math';
import { createShip, type Ship } from '../src/sim/ship';
import { lossRate, showing, smallArm, topside, type Musketry } from '../src/sim/smallarms';
import { SPECS, type ShipSpec, type SpecId } from '../src/sim/specs';
import { World } from '../src/sim/world';

/** Two ships lying side by side with this much water between them. Nobody commands them, so the great guns stay silent. */
function alongside(a: SpecId, b: SpecId, gap: number, seconds: number, setup?: (a: Ship, b: Ship) => void, seed = 1) {
  const w = new World(seed);
  const s = createShip(1, 0, 'A', SPECS[a], { x: 0, z: 0, heading: 0 }, new Rng(1));
  const t = createShip(2, 1, 'B', SPECS[b], { x: gap + (SPECS[a].beam + SPECS[b].beam) / 2, z: 0, heading: 0 }, new Rng(2));
  // The steel ships' small mounts look after themselves, and would spoil the count.
  s.secondary.forEach((m) => (m.hp = 0));
  t.secondary.forEach((m) => (m.hp = 0));
  setup?.(s, t);
  w.add(s);
  w.add(t);
  const all: Musketry[] = [];
  for (let i = 0; i < seconds * 60; i++) {
    for (const [q, x] of [[s, 0], [t, gap + (SPECS[a].beam + SPECS[b].beam) / 2]] as const) Object.assign(q, { x, z: 0, heading: 0, speed: 0 });
    w.step();
    for (const e of w.events) if (e.type === 'musketry') all.push(e);
    w.events = [];
  }
  return { a: s, b: t, all, lost: (q: Ship) => all.filter((e) => e.foe === q).reduce((n, e) => n + e.casualties, 0) };
}

describe('small arms', () => {
  it('costs a big ship tens of men in a close minute, not hundreds', () => {
    for (const [id, least, most] of [['seventyfour', 5, 45], ['victory', 5, 45], ['frigate', 2, 25], ['sloop', 1, 20]] as const) {
      const r = alongside(id, id, 40, 60);
      expect(r.lost(r.b)).toBeGreaterThanOrEqual(least);
      expect(r.lost(r.b)).toBeLessThanOrEqual(most);
      expect(r.b.crew).toBe(SPECS[id].crew - r.lost(r.b));
      expect(r.a.crew).toBe(SPECS[id].crew - r.lost(r.a));
    }
  });

  it('falls away steeply with distance, and stops out of reach', () => {
    const foe = alongside('seventyfour', 'seventyfour', 500, 0).b;
    const at = (r: number) => lossRate(smallArm(SPECS.seventyfour), 50, SPECS.seventyfour, foe, r);
    expect(at(25)).toBeGreaterThan(at(50) * 1.7);
    expect(at(50)).toBeGreaterThan(at(100) * 2.5);
    expect(at(120)).toBe(0);
    expect(alongside('seventyfour', 'seventyfour', 130, 20).all).toHaveLength(0);
  });

  it('reaches further with a rifle than a musket', () => {
    expect(smallArm(SPECS.vasa).name).toBe('matchlock');
    expect(smallArm(SPECS.victory).name).toBe('musket');
    expect(smallArm(SPECS.hood).name).toBe('rifle');
    expect(smallArm(SPECS.yamato).name).toBe('machine gun');
    const r = alongside('hood', 'victory', 200, 20);
    expect(r.all.length).toBeGreaterThan(0);
    expect(r.all.every((e) => e.ship === r.a)).toBe(true);
  });

  it('stops when told to hold fire', () => {
    const r = alongside('frigate', 'frigate', 40, 20, (a) => (a.cmd.hold = true));
    expect(r.all.some((e) => e.ship === r.a)).toBe(false);
    expect(r.all.some((e) => e.ship === r.b)).toBe(true);
  });

  it('spares a ship that has struck or is sinking, and she doesn’t shoot', () => {
    for (const status of ['struck', 'sinking', 'sunk'] as const) expect(alongside('frigate', 'frigate', 40, 10, (_, b) => (b.status = status)).all).toHaveLength(0);
  });

  it('can do nothing to the men inside a monitor, who can do nothing back', () => {
    const r = alongside('victory', 'monitor', 20, 30);
    expect(r.all).toHaveLength(0);
    expect(r.b.crew).toBe(SPECS.monitor.crew);
  });

  it('goes by how much of the men can be seen', () => {
    // From a high deck you look down behind a low bulwark; the other way you see hats.
    expect(showing(SPECS.sloop, SPECS.victory.deckHeight, 40)).toBeGreaterThan(showing(SPECS.victory, SPECS.sloop.deckHeight, 40) * 3);
    for (const spec of Object.values(SPECS) as ShipSpec[]) {
      expect(topside(spec)).toBeLessThan(spec.crew);
      if (spec.form === 'steel') expect(topside(spec) / spec.crew).toBeLessThan(topside(SPECS.seventyfour) / SPECS.seventyfour.crew);
    }
  });

  it('finds fewer men to hit on a steel ship than on an open wooden deck', () => {
    const at = (id: SpecId, r: number) => lossRate(smallArm(SPECS.victory), 100, SPECS.victory, createShip(2, 1, 'B', SPECS[id], { x: 0, z: 0, heading: 0 }, new Rng(1)), r);
    const steel = (Object.values(SPECS) as ShipSpec[]).filter((q) => q.form === 'steel');
    for (const q of steel) for (const r of [15, 25, 50, 100]) expect(at(q.id as SpecId, r), `${q.id} at ${r} m`).toBeLessThan(at('victory', r));
  });

  it('has more muskets to bring to bear broadside on than bow on', () => {
    const count = (heading: number) => {
      const w = new World(3);
      const a = createShip(1, 0, 'A', SPECS.seventyfour, { x: 0, z: 0, heading }, new Rng(1));
      const b = createShip(2, 1, 'B', SPECS.seventyfour, { x: 90, z: 0, heading: 0 }, new Rng(1));
      w.add(a);
      w.add(b);
      let n = 0;
      for (let i = 0; i < 600; i++) {
        Object.assign(a, { x: 0, z: 0, heading, speed: 0 });
        Object.assign(b, { x: 90, z: 0, heading: 0, speed: 0 });
        w.step();
        for (const e of w.events) if (e.type === 'musketry' && e.ship === a) n += e.rounds;
        w.events = [];
      }
      return n;
    };
    expect(count(0)).toBeGreaterThan(count(Math.PI / 2) * 2);
  });

  it('plays out the same way twice from the same seed', () => {
    const play = (seed: number) => {
      const b = createBattle('frigate', 'frigate', seed, createCaptain({ seed }));
      const log: string[] = [];
      for (let i = 0; i < 60 * 240; i++) {
        b.world.step();
        for (const e of b.world.events) if (e.type === 'musketry') log.push(`${e.ship.id} ${e.rounds} ${e.casualties}`);
        b.world.events = [];
      }
      return `${log.join()} ${b.player.crew} ${b.enemies[0].crew} ${b.player.x}`;
    };
    expect(play(4)).toBe(play(4));
  });
});
