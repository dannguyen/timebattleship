import { describe, expect, it } from 'vitest';
import { MAX_ENEMIES, createBattle, fleetOf, outcome } from '../src/sim/battle';
import { brawl } from './play';

describe('a squadron', () => {
  it('forms up clear of itself and of you, every ship with her own name', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const { world, player, enemies } = createBattle('monitor', Array(MAX_ENEMIES + 5).fill('threedecker'), seed);
      expect(enemies).toHaveLength(MAX_ENEMIES);
      expect(new Set(enemies.map((e) => e.name)).size).toBe(MAX_ENEMIES);
      for (const a of world.ships)
        for (const b of world.ships) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(a === player || b === player ? 300 : 80);
    }
  });
  it('is beaten only when the last ship is', () => {
    const b = createBattle('monitor', ['sloop', 'sloop'], 1);
    b.enemies[0].status = 'struck';
    expect(outcome(b)).toBeNull();
    b.enemies[1].status = 'sunk';
    expect(outcome(b)).toBe('won');
  });
  brawl('monitor', ['threedecker', 'seventyfour', 'seventyfour']);
  brawl('frigate', ['sloop', 'sloop']);
});

it('arrives in open order', () => {
  for (const n of [3, 12, 60]) {
    const { enemies } = createBattle('yamato', fleetOf(n), 9);
    for (const a of enemies) for (const b of enemies) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(140);
  }
});
