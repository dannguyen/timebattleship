import { createCaptain, type AiOptions } from './ai';
import { TUNING } from './config';
import { bearing, forward, starboard, wrap } from './math';
import { createShip, longArm, maxRange, type Ship } from './ship';
import { SPECS, type SpecId } from './specs';
import { World, type Controller } from './world';

export interface Entry {
  id: SpecId;
  /** Her name under your colours, and under the enemy's. Invented, except for the 17th century's, Nelson's ships, Perry's squadron, the monitors and the battleships. */
  names: [string, string];
  blurb: string;
  /** How much an enemy crew will take before striking. */
  stubbornness: number;
  ai: Omit<AiOptions, 'seed'>;
}

/** Every ship you can command or meet, oldest first. */
export const FLEET: Entry[] = [
  {
    id: 'galleon',
    names: ['Atocha', 'Santa Margarita'],
    blurb: 'A treasure galleon, built to be boarded rather than to fight a broadside duel. High, slow and leewardly, with ten guns a side and soldiers who load them when they can.',
    stubbornness: 0.85,
    ai: { aimError: 0.09, reaction: 1.3, preferRange: 75 },
  },
  {
    id: 'vasa',
    names: ['Vasa', 'Äpplet'],
    blurb: 'Splendid, and top-heavy. Full sail across the wind lays her over until the sea comes in at her gunports, which sank the real one twenty minutes into her first voyage. Take in sail before she heels too far.',
    stubbornness: 0.95,
    ai: { aimError: 0.08, reaction: 1.2, preferRange: 85 },
  },
  {
    id: 'sovereign',
    names: ['Sovereign of the Seas', 'San Salvador'],
    blurb: 'King Charles’s gilded giant, with three full gun decks a century before they were common. An enormous broadside from short, wild-shooting guns, and a full minute’s wait for the next.',
    stubbornness: 1,
    ai: { aimError: 0.075, reaction: 1.1, preferRange: 90 },
  },
  {
    id: 'sevenprov',
    names: ['De Zeven Provinciën', 'Hollandia'],
    blurb: 'De Ruyter’s flagship. Built for a line of battle, with 36-pounders below, and the best sailer and gunner of her century here.',
    stubbornness: 1.05,
    ai: { aimError: 0.06, reaction: 0.9, preferRange: 95 },
  },
  {
    id: 'xebec',
    names: ['Salamander', 'Tramontana'],
    blurb: 'Lateen sails point much closer to the wind than square ones. Light guns, thin sides and a big crew.',
    stubbornness: 0.85,
    ai: { aimError: 0.08, reaction: 1, preferRange: 95 },
  },
  {
    id: 'frigate32',
    names: ['Constance', 'Ardente'],
    blurb: 'A 12-pounder frigate. Sags to leeward, and slow match makes her guns go off late and raggedly.',
    stubbornness: 0.95,
    ai: { aimError: 0.06, reaction: 0.8, preferRange: 110 },
  },
  {
    id: 'threedecker',
    names: ['Sovereign', 'Gran Monarca'],
    blurb: 'Three decks, up to 42-pounders, and 850 men. Slow to turn and to load. Her lower lee ports shut when she heels.',
    stubbornness: 0.95,
    ai: { aimError: 0.065, reaction: 1, preferRange: 120 },
  },
  {
    id: 'sloop',
    names: ['Kestrel', 'Hirondelle'],
    blurb: 'Tiny and nimble, with eight 6-pounders a side. Live by her helm.',
    stubbornness: 0.85,
    ai: { aimError: 0.075, reaction: 1, preferRange: 90 },
  },
  {
    id: 'seventyfour',
    names: ['Inflexible', 'Magistral'],
    blurb: 'The best all-round ship of her century: 36-pounders below, copper on her bottom, and decent speed.',
    stubbornness: 0.95,
    ai: { aimError: 0.055, reaction: 0.8, preferRange: 120 },
  },
  {
    id: 'corvette',
    names: ['Swallow', 'Sirocco'],
    blurb: 'Light, quick and handy, with gunlocks that fire the moment you order it.',
    stubbornness: 0.85,
    ai: { aimError: 0.08, reaction: 1.1, preferRange: 110 },
  },
  {
    id: 'frigate',
    names: ['Resolve', 'Vigilante'],
    blurb: 'Fast, weatherly and crisp in her gunnery. The all-rounder.',
    stubbornness: 0.95,
    ai: { aimError: 0.06, reaction: 0.8, preferRange: 115 },
  },
  {
    id: 'agamemnon',
    names: ['Agamemnon', 'San Leandro'],
    blurb: 'Nelson’s favourite, which her crew called Eggs-and-Bacon. Light for the line, but quick for it, and she handles more like a frigate.',
    stubbornness: 1,
    ai: { aimError: 0.05, reaction: 0.7, preferRange: 110 },
  },
  {
    id: 'victory',
    names: ['Victory', 'Santa Ana'],
    blurb: 'Nelson’s flagship at Trafalgar. Three decks of fast, well-drilled guns and a 68-pounder carronade each side. Cross a stern with her.',
    stubbornness: 1.05,
    ai: { aimError: 0.05, reaction: 0.7, preferRange: 105 },
  },
  {
    id: 'heavy',
    names: ['Paragon', 'Leviatán'],
    blurb: 'A 24-pounder frigate with thick sides. Newer guns tear through last century’s ships, even bigger ones.',
    stubbornness: 0.9,
    ai: { aimError: 0.05, reaction: 0.7, preferRange: 130 },
  },
  {
    id: 'mississippi',
    names: ['Mississippi', 'Missouri'],
    blurb: 'Perry’s old favourite. Steams straight into the wind, and her Paixhans shells burst inside a ship and set her alight.',
    stubbornness: 0.95,
    ai: { aimError: 0.05, reaction: 0.7, preferRange: 290 },
  },
  {
    id: 'saratoga',
    names: ['Saratoga', 'Plymouth'],
    blurb: 'Sail only, and towed into Edo Bay by the steamers. Heavy 32-pounders with four shell guns among them.',
    stubbornness: 0.95,
    ai: { aimError: 0.05, reaction: 0.7, preferRange: 125 },
  },
  {
    id: 'susquehanna',
    names: ['Susquehanna', 'Powhatan'],
    blurb: 'Perry’s flagship at Edo Bay. Few guns but enormous ones, and three of them swing to either side. Keep your distance and shell them from beyond their reach.',
    stubbornness: 1,
    ai: { aimError: 0.045, reaction: 0.6, preferRange: 310 },
  },
  {
    id: 'napoleon',
    names: ['Napoléon', 'Algésiras'],
    blurb: 'The first battleship designed around a steam engine, and the last word in wooden ones. A ninety-gun broadside, shells among the shot, and a screw under water where nobody can hit it. She goes where she likes, whatever the wind.',
    stubbornness: 1.1,
    ai: { aimError: 0.045, reaction: 0.65, preferRange: 170 },
  },
  {
    id: 'monitor',
    names: ['Monitor', 'Passaic'],
    blurb: 'A raft with a gun turret. Aim anywhere but dead ahead, where the pilot house is in the way. Round shot bounces off her iron, but she is slow, and slower to load.',
    stubbornness: 1.3,
    ai: { aimError: 0.045, reaction: 0.5, preferRange: 130 },
  },
  {
    id: 'dreadnought',
    names: ['Dreadnought', 'Bellerophon'],
    blurb: 'The ship that made every other battleship out of date. Ten 12-inch guns in five turrets, two of them out on her sides, so eight fire on either beam. Slower and shorter in reach than what came after.',
    stubbornness: 1.15,
    ai: { aimError: 0.03, reaction: 0.6, preferRange: 1000 },
  },
  {
    id: 'hood',
    names: ['Hood', 'Anson'],
    blurb: 'Battlecruiser, and for twenty years the biggest warship afloat. Eight 15-inch guns and the speed to choose her distance. Her armour is thinner than a battleship’s of her size, so choose it well.',
    stubbornness: 1.2,
    ai: { aimError: 0.024, reaction: 0.5, preferRange: 1500 },
  },
  {
    id: 'fletcher',
    names: ['Fletcher', 'Nicholas'],
    blurb: 'Fast, nimble and made of thin plate, with five quick-firing 5-inch guns. Her ten torpedoes can sink anything, but there are no more when they’re gone. Anything that hits her hurts.',
    stubbornness: 1,
    ai: { aimError: 0.03, reaction: 0.4, preferRange: 800 },
  },
  {
    id: 'yamato',
    names: ['Yamato', 'Musashi'],
    blurb: 'The heaviest battleship ever built. Nine 18-inch guns, each shell a ton and a third, and ten smaller mounts that pick their own targets. Nothing under sail can sink her or outrun her, but shot will kill men and wreck gear on her upperworks. Keep them off.',
    stubbornness: 1.3,
    ai: { aimError: 0.02, reaction: 0.5, preferRange: 1800 },
  },
];

export const entry = (id: SpecId) => FLEET.find((e) => e.id === id)!;

export type Outcome = 'won' | 'lost' | 'parted';

export const MAX_ENEMIES = 60;

/** A mixed fleet of any size, with the great ships leading. */
export function fleetOf(n: number): SpecId[] {
  const line: SpecId[] = ['victory', 'seventyfour', 'seventyfour', 'frigate', 'threedecker', 'seventyfour', 'agamemnon', 'frigate32', 'seventyfour', 'heavy', 'sloop', 'corvette', 'sevenprov', 'sovereign', 'galleon', 'vasa'];
  return Array.from({ length: n }, (_, i) => line[i % line.length]);
}

/** Invented names for the rest of a squadron, once the first of each type has hers. */
const MORE_NAMES =
  'Aurora|Santa Lucía|Tempête|Fulgor|Intrépida|Corsaire|Bellona|Audaz|Tritone|Minerve|Argonauta|Vengadora|Borée|Centella|Alcyon|Esperanza|Galatea|Redentor|Diligente|Mistral|Estrella|Foudre|Hércules|Iris|Júpiter|Lion d’Or|Medusa|Neptuno|Orient|Perla|Quimera|Relámpago|San Telmo|Thétis|Urania|Valeroso|Zéphyr|Atrevida|Belle Étoile|Castor|Dragón|Éclair|Fénix|Gloriosa|Invencible|Junon|Liebre|Marte|Nereida|Océan|Pollux|Reina|Santa Bárbara|Soleil|Triunfante|Vulcano|Victorieuse|Atlante|Concordia|Hespérie'.split('|');

export interface Battle {
  world: World;
  player: Ship;
  enemies: Ship[];
}

/** One ship under your command against any number, who arrive in columns with the first named leading. */
export function createBattle(ownId: SpecId, foes: SpecId | SpecId[], seed: number, playerAi?: Controller): Battle {
  const world = new World(seed);
  const rng = world.rng;
  const own = entry(ownId);

  // Both sides start reaching across the wind, on converging courses.
  const across = wrap(world.wind.from + (rng.chance(0.5) ? 1 : -1) * 1.7);
  const player = createShip(1, 0, own.names[0], SPECS[own.id], { x: 0, z: 0, heading: across }, rng);
  const where = wrap(world.wind.from + rng.range(-1, 1) + (rng.chance(0.5) ? Math.PI : 0));
  const ids = (Array.isArray(foes) ? foes : [foes]).slice(0, MAX_ENEMIES);
  // Battleships open fire at a distance where the others are specks.
  const dist = rng.range(380, 430) * (isModern([ownId, ...ids]) ? 8 : 1);
  const file = Math.max(4, Math.ceil(Math.sqrt(ids.length)));
  const longest = Math.max(...ids.map((id) => SPECS[id].length));
  const ex = Math.sin(where) * dist;
  const ez = -Math.cos(where) * dist;
  const toPlayer = bearing(-ex, -ez);
  const a = wrap(world.wind.from + 1.7);
  const b = wrap(world.wind.from - 1.7);
  const heading = Math.cos(a - toPlayer) > Math.cos(b - toPlayer) ? a : b;
  player.stubbornness = 1.05;
  world.add(player, playerAi);

  const ahead = forward(heading);
  // Further columns form on the side away from you.
  const abeam = starboard(heading);
  const away = abeam.x * ex + abeam.z * ez > 0 ? 1 : -1;
  const used = new Set<string>();
  const spare = [...MORE_NAMES];
  const enemies = ids.map((id, i) => {
    const e = entry(id);
    const name = used.has(e.names[1]) ? spare.shift()! : e.names[1];
    used.add(name);
    const column = Math.floor(i / file);
    // A cable between ships and more between columns, staggered, and nobody keeps station perfectly.
    const stray = () => (i ? rng.range(-25, 25) : 0);
    const astern = ((i % file) + (column % 2) * 0.5) * Math.max(200, longest * 1.7) + stray();
    const out = (column * Math.max(320, longest * 2) + stray()) * away;
    const at = { x: ex - ahead.x * astern + abeam.x * out, z: ez - ahead.z * astern + abeam.z * out, heading };
    const ship = createShip(2 + i, 1, name, SPECS[id], at, rng);
    ship.stubbornness = e.stubbornness;
    world.add(ship, createCaptain({ ...e.ai, seed: seed + 77 + i * 13 }));
    return ship;
  });
  return { world, player, enemies };
}

const isModern = (ids: SpecId[]) => ids.some((id) => longArm(SPECS[id]));

/** Won once every enemy is beaten; parted if those still fighting have all got clear. */
export function outcome({ world, player, enemies }: Battle): Outcome | null {
  if (player.status !== 'fighting') return 'lost';
  const left = enemies.filter((e) => e.status === 'fighting');
  if (!left.length) return 'won';
  const modern = [player, ...enemies].some((s) => longArm(s.spec));
  // A chase nobody is winning: three minutes out of range without a shot.
  const quiet = !modern && world.lastGun !== null && world.time - world.lastGun > 180;
  const sight = modern ? TUNING.modernContactRange : quiet ? maxRange('round') : TUNING.contactRange;
  return left.every((e) => Math.hypot(player.x - e.x, player.z - e.z) > sight) ? 'parted' : null;
}
