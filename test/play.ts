import { expect, it } from 'vitest';
import { createCaptain } from '../src/sim/ai';
import { createBattle, entry, outcome } from '../src/sim/battle';
import { inIrons } from '../src/sim/ship';
import type { SpecId } from '../src/sim/specs';

const LIMIT = 15 * 60;

function play(own: SpecId, opponent: SpecId, seed: number) {
  const b = createBattle(own, opponent, seed, createCaptain({ seed, aimError: 0.055, reaction: 0.8, preferRange: entry(own).ai.preferRange }));
  const n = { fired: 0, hits: 0, rakes: 0, masts: 0, irons: 0, range: 0, ticks: 0 };
  let result = outcome(b);
  while (!result && b.world.time < LIMIT) {
    b.world.step();
    n.ticks++;
    n.range += Math.hypot(b.player.x - b.enemy.x, b.player.z - b.enemy.z);
    for (const s of b.world.ships) if (inIrons(s, b.world.wind)) n.irons++;
    for (const e of b.world.events) {
      if (e.type === 'gun') n.fired++;
      if (e.type === 'hit') n.hits++;
      if (e.type === 'hit' && e.result.kind === 'rake') n.rakes++;
      if (e.type === 'mast') n.masts++;
    }
    b.world.events = [];
    result = outcome(b);
  }
  return {
    match: `${own} v ${opponent}`,
    seed,
    result: result ?? 'stalemate',
    time: Math.round(b.world.time),
    ...n,
    range: Math.round(n.range / n.ticks),
    irons: +(n.irons / n.ticks / 2).toFixed(2),
    crew: `${b.player.crew}/${b.enemy.crew}`,
    hull: `${b.player.hull.toFixed(2)}/${b.enemy.hull.toFixed(2)}`,
  };
}

/** Plays eight seeded battles and checks they are real fights that end. Set VERBOSE=1 to see the results. */
export function match(own: SpecId, opponent: SpecId) {
  it(`${own} against ${opponent} comes to a conclusion`, () => {
    const games = [1, 2, 3, 4, 5, 6, 7, 8].map((s) => play(own, opponent, s));
    if (import.meta.env.VERBOSE) console.table(games);
    const decided = games.filter((g) => g.result === 'won' || g.result === 'lost');
    expect(decided.length).toBeGreaterThanOrEqual(5);
    for (const g of games) {
      expect(g.fired).toBeGreaterThan(5);
      expect(g.irons).toBeLessThan(0.25);
    }
  }, 120_000);
}
