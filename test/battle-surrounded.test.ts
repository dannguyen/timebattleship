import { describe, expect, it } from 'vitest';
import { createBattle, fleetOf } from '../src/sim/battle';

describe('the battleship in the middle of a fleet', () => {
  it('bleeds if she lies still and lets them close, but stays afloat', () => {
    const { world, player, enemies } = createBattle('yamato', fleetOf(24), 3);
    // Drop her among them with her main guns silent.
    // They have the wind of her, so nothing keeps them from closing.
    player.x = enemies[7].x - Math.sin(world.wind.from) * 300;
    player.z = enemies[7].z + Math.cos(world.wind.from) * 300;
    player.cmd.sail = 0;
    player.speed = 0;
    let fired = 0;
    let ticks = 0;
    const log: object[] = [];
    while (world.time < 300 && player.status === 'fighting') {
      world.step();
      for (const e of world.events) if (e.type === 'gun' && e.ship !== player) fired++;
      world.events = [];
      if (++ticks % 3600 === 0)
        log.push({
          t: Math.round(world.time), fired, near: enemies.filter((e) => e.status === 'fighting').map((e) => Math.round(Math.hypot(e.x - player.x, e.z - player.z))).sort((a, b) => a - b).slice(0, 8).join(' '), lost: 2767 - player.crew, director: player.director.toFixed(2), hull: player.hull.toFixed(2), flood: player.flood.toFixed(2),
          mounts: player.secondary.filter((m) => m.hp > 0).length, fighting: enemies.filter((e) => e.status === 'fighting').length,
        });
    }
    if (import.meta.env.VERBOSE) console.table(log);
    expect(player.crew).toBeLessThan(2700);
    expect(player.flood).toBeLessThanOrEqual(0.2);
    expect(player.status).toBe('fighting');
  }, 60_000);
});
