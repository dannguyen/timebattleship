import { createCaptain, type AiOptions } from './ai';
import { TUNING } from './config';
import { bearing, wrap } from './math';
import { createShip, type Ship } from './ship';
import { SPECS, type SpecId } from './specs';
import { World, type Controller } from './world';

export interface Opponent {
  id: SpecId;
  name: string;
  blurb: string;
  stubbornness: number;
  ai: Omit<AiOptions, 'seed'>;
}

/** Original ships; none of these names belong to a real action. */
export const PLAYER_SHIP = { spec: 'frigate' as SpecId, name: 'Resolve' };

export const OPPONENTS: Opponent[] = [
  {
    id: 'corvette',
    name: 'Sirocco',
    blurb: 'Light, quick and handy. Catch her before she crosses your stern.',
    stubbornness: 0.85,
    ai: { aimError: 0.08, reaction: 1.1, preferRange: 110 },
  },
  {
    id: 'frigate',
    name: 'Vigilante',
    blurb: 'Your equal in guns and speed. The better captain wins.',
    stubbornness: 0.95,
    ai: { aimError: 0.06, reaction: 0.8, preferRange: 115 },
  },
  {
    id: 'heavy',
    name: 'Leviatán',
    blurb: 'A third more guns and thick sides. Don’t trade broadsides with her.',
    stubbornness: 1.05,
    ai: { aimError: 0.05, reaction: 0.7, preferRange: 130 },
  },
];

export type Outcome = 'won' | 'lost' | 'parted';

export interface Battle {
  world: World;
  player: Ship;
  enemy: Ship;
}

export function createBattle(opponentId: SpecId, seed: number, playerAi?: Controller): Battle {
  const world = new World(seed);
  const rng = world.rng;
  const opp = OPPONENTS.find((o) => o.id === opponentId)!;

  // Both ships start reaching across the wind, on converging courses.
  const across = wrap(world.wind.from + (rng.chance(0.5) ? 1 : -1) * 1.7);
  const player = createShip(1, 0, PLAYER_SHIP.name, SPECS[PLAYER_SHIP.spec], { x: 0, z: 0, heading: across }, rng);
  const where = wrap(world.wind.from + rng.range(-1, 1) + (rng.chance(0.5) ? Math.PI : 0));
  const dist = rng.range(380, 430);
  const ex = Math.sin(where) * dist;
  const ez = -Math.cos(where) * dist;
  const toPlayer = bearing(-ex, -ez);
  const a = wrap(world.wind.from + 1.7);
  const b = wrap(world.wind.from - 1.7);
  const heading = Math.cos(a - toPlayer) > Math.cos(b - toPlayer) ? a : b;
  const enemy = createShip(2, 1, opp.name, SPECS[opp.id], { x: ex, z: ez, heading }, rng);
  player.stubbornness = 1.05;
  enemy.stubbornness = opp.stubbornness;

  world.add(player, playerAi);
  world.add(enemy, createCaptain({ ...opp.ai, seed: seed + 77 }));
  return { world, player, enemy };
}

export function outcome({ player, enemy }: Battle): Outcome | null {
  if (player.status !== 'fighting') return 'lost';
  if (enemy.status !== 'fighting') return 'won';
  if (Math.hypot(player.x - enemy.x, player.z - enemy.z) > TUNING.contactRange) return 'parted';
  return null;
}
