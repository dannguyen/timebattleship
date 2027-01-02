import { expect, it } from 'vitest';
import { sizeUp } from '../src/sim/intel';
import { Rng } from '../src/sim/math';
import { createShip } from '../src/sim/ship';
import { SPECS, type SpecId } from '../src/sim/specs';

const ship = (id: SpecId = 'frigate') => createShip(1, 1, 'Test', SPECS[id], { x: 0, z: 0, heading: 0 }, new Rng(1));

it('finds nothing wrong with any fresh ship', () => {
  for (const id of Object.keys(SPECS) as SpecId[]) expect(sizeUp(ship(id)), id).toEqual(['No damage to be seen']);
});

it('reports damage roughly, the worst first, and never as a count', () => {
  const s = ship();
  s.fire = 0.2;
  s.crew = Math.round(s.spec.crew * 0.6);
  s.masts[0].standing = false;
  s.guns[1].forEach((g) => (g.alive = false));
  const seen = sizeUp(s);
  expect(seen).toEqual(['On fire', 'A mast down', 'About half her guns out', 'Many men down']);
  expect(seen.join()).not.toMatch(/\d/);
});

it('shows a lost rudder or wheel to anyone who looks later', () => {
  const s = ship('susquehanna');
  s.rudderHp = 0.2;
  s.wheels[1] = 0;
  expect(sizeUp(s)).toEqual(['Steering badly', 'A paddle wheel smashed']);
});
