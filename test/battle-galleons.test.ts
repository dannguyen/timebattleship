import { describe, expect, it } from 'vitest';
import { World } from '../src/sim/world';
import { createShip } from '../src/sim/ship';
import { SPECS, type SpecId } from '../src/sim/specs';
import { match } from './play';

describe('the 17th century', () => {
  match('galleon', 'galleon');
  match('vasa', 'galleon');
  match('sevenprov', 'sovereign');

  it('lets the sea in at the gunports of a tender ship under full sail', () => {
    const reach = (id: SpecId, sail: number) => {
      const world = new World(5);
      const s = createShip(1, 0, 'x', SPECS[id], { x: 0, z: 0, heading: world.wind.from + 1.7 }, world.rng);
      s.stubbornness = 99;
      s.cmd.sail = sail;
      world.add(s);
      for (let i = 0; i < 60 * 150; i++) world.step();
      return s;
    };
    expect(['sinking', 'sunk']).toContain(reach('vasa', 3).status);
    expect(reach('vasa', 1).flood).toBe(0);
    expect(reach('sevenprov', 3).flood).toBe(0);
  });
});
