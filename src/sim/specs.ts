import { DEG } from './math';

export interface MastSpec {
  name: string;
  /** Distance forward of midships. */
  f: number;
  /** Top of mast above the water. */
  height: number;
  /** Share of total drive this mast provides. */
  drive: number;
}

/** One row of guns along a side. */
export interface DeckSpec {
  guns: number;
  /** Height of the muzzles above the water. */
  y: number;
  /** Weight of shot, in pounds. */
  shot: number;
  /** Foremost and aftmost gun, as fractions of length from midships. */
  from: number;
  to: number;
  /** Fires explosive shell in place of solid round shot. */
  shell?: boolean;
  /** Mounted on the centreline, so the same guns serve whichever side is engaged. */
  pivot?: boolean;
}

export interface SteamSpec {
  /** Speed under steam alone. */
  speed: number;
  /** Paddle wheels: distance forward of midships, and radius. Zero radius means a screw propeller, safe under water. */
  wheelF: number;
  wheelR: number;
  funnelF: number;
}

/** A revolving gunhouse on the centreline. Its guns are one pivot deck. */
export interface TurretSpec {
  f: number;
  radius: number;
  height: number;
  /** Radians per second. */
  turn: number;
  /** The armoured box the ship is steered from. */
  pilotF: number;
  /** Half-angle either side of the bow where the guns would hit, or deafen, the pilot house. */
  blind: number;
}

/** For grouping and paintwork only. A newer ship wins through her guns, shells, aim and engines. */
export const ERAS = { 1: '18th century', 2: 'Early 19th century', 3: 'Perry’s Black Ships', 4: 'Ironclads' } as const;
export type Era = keyof typeof ERAS;

export interface ShipSpec {
  id: string;
  rate: string;
  year: number;
  era: Era;
  length: number;
  beam: number;
  deckHeight: number;
  /** Lowest deck first. */
  decks: DeckSpec[];
  /** Average muzzle height, which the battery is laid from. */
  gunHeight: number;
  crew: number;
  maxSpeed: number;
  turnRate: number;
  reload: number;
  /**
   * Longest wait, in seconds, between the order and a gun going off. Slow match
   * is long and erratic; flintlock gunlocks (common from the 1780s) are crisp.
   */
  ignition: number;
  /** Degrees closer to the wind than a standard square rig can lie. */
  weatherly: number;
  /** Multiplies how much damage the hull, masts and planking absorb. */
  toughness: number;
  rig: 'square' | 'lateen';
  /** Older ships carry a lateen yard on the mizzen and a spritsail yard under the bowsprit. */
  oldRig: boolean;
  /** No square sails on the mizzen. */
  barque: boolean;
  steam: SteamSpec | null;
  turret: TurretSpec | null;
  /** What a hit must match to crack the plating; an 18-pounder point-blank is about 1. 0 = a wooden ship. */
  armour: number;
  /** Multiplies scatter: below 1 shoots straighter. */
  scatter: number;
  masts: MastSpec[];
}

const masts = (length: number, height: number, main = -0.03, mizzen = -0.32): MastSpec[] => [
  { name: 'foremast', f: length * 0.3, height: height * 0.92, drive: 0.34 },
  { name: 'mainmast', f: length * main, height, drive: 0.42 },
  { name: 'mizzenmast', f: length * mizzen, height: height * 0.78, drive: 0.24 },
];

const row = (guns: number, y: number, shot: number, from = 0.31, to = -0.42): DeckSpec => ({ guns, y, shot, from, to });

type Draft = Omit<ShipSpec, 'gunHeight' | 'masts' | 'rig' | 'oldRig' | 'weatherly' | 'barque' | 'steam' | 'turret' | 'armour' | 'scatter' | 'era'> & {
  /** Leave out for a ship with no masts at all. */
  mastHeight?: number;
  rig?: ShipSpec['rig'];
  oldRig?: boolean;
  weatherly?: number;
  era?: Era;
  barque?: boolean;
  steam?: SteamSpec;
  turret?: TurretSpec;
  armour?: number;
  scatter?: number;
};

function ship({ mastHeight, ...d }: Draft): ShipSpec {
  const guns = d.decks.reduce((n, k) => n + k.guns, 0);
  const gunHeight = d.decks.reduce((n, k) => n + k.guns * k.y, 0) / guns;
  return {
    rig: 'square', oldRig: false, weatherly: 0, barque: false, steam: null, turret: null, armour: 0, scatter: 1,
    era: d.year < 1800 ? 1 : 2,
    ...d,
    gunHeight,
    // Steamers leave room amidships for the engines and funnel.
    masts: !mastHeight ? [] : d.steam ? masts(d.length, mastHeight, -0.17, -0.36) : masts(d.length, mastHeight),
  };
}

/*
 * Hull sizes, crews and batteries follow typical ships of each type: the sloop is
 * close to the Swan class, the 32 to the Southampton and Niger classes, the 74 to
 * the Temeraire class, and the three-decker to Victory as first armed. Sailing,
 * loading and strength are game values that keep their relative order.
 */
export const SPECS = {
  xebec: ship({
    id: 'xebec', rate: '24-gun xebec', year: 1750, length: 37, beam: 8.6, deckHeight: 3.7,
    decks: [row(12, 2.6, 8, 0.27, -0.4)],
    crew: 270, maxSpeed: 12.4, turnRate: 0.17, reload: 24, ignition: 0.9, toughness: 0.62,
    weatherly: 12, rig: 'lateen', mastHeight: 32,
  }),
  frigate32: ship({
    id: 'frigate32', rate: '32-gun frigate', year: 1757, length: 42, beam: 10.7, deckHeight: 5.5,
    decks: [row(13, 3.4, 12), row(3, 6.3, 6, -0.22, -0.42)],
    crew: 220, maxSpeed: 11.3, turnRate: 0.145, reload: 24, ignition: 0.9, toughness: 0.9,
    weatherly: -3, oldRig: true, mastHeight: 42,
  }),
  threedecker: ship({
    id: 'threedecker', rate: '100-gun three-decker', year: 1765, length: 60, beam: 15.8, deckHeight: 8.8,
    decks: [row(15, 2.4, 42, 0.33, -0.43), row(14, 4.7, 24, 0.32, -0.42), row(15, 7, 12, 0.33, -0.43), row(6, 9.5, 6, -0.16, -0.42)],
    crew: 850, maxSpeed: 9.9, turnRate: 0.108, reload: 33, ignition: 0.9, toughness: 2.1,
    weatherly: -2, oldRig: true, mastHeight: 62,
  }),
  sloop: ship({
    id: 'sloop', rate: '16-gun ship-sloop', year: 1770, length: 31, beam: 8, deckHeight: 4,
    decks: [row(8, 2.7, 6)],
    crew: 125, maxSpeed: 11.6, turnRate: 0.185, reload: 20, ignition: 0.9, toughness: 0.66,
    mastHeight: 30,
  }),
  seventyfour: ship({
    id: 'seventyfour', rate: '74-gun ship of the line', year: 1782, length: 57, beam: 14.5, deckHeight: 7.1,
    decks: [row(14, 2.5, 36, 0.32, -0.42), row(15, 5, 18, 0.33, -0.43), row(8, 7.8, 8, -0.06, -0.42)],
    crew: 705, maxSpeed: 11, turnRate: 0.115, reload: 30, ignition: 0.4, toughness: 1.65,
    mastHeight: 58,
  }),
  corvette: ship({
    id: 'corvette', rate: '24-gun corvette', year: 1805, length: 38, beam: 9.6, deckHeight: 4.8,
    decks: [row(12, 3, 18)],
    crew: 160, maxSpeed: 12.6, turnRate: 0.165, reload: 20, ignition: 0.28, toughness: 0.78,
    mastHeight: 36,
  }),
  frigate: ship({
    id: 'frigate', rate: '36-gun frigate', year: 1805, length: 48, beam: 12, deckHeight: 6,
    decks: [row(18, 3.6, 18)],
    crew: 260, maxSpeed: 12, turnRate: 0.145, reload: 22, ignition: 0.28, toughness: 1,
    mastHeight: 46,
  }),
  /*
   * Two of Nelson's, both as they fought at Trafalgar. Hull, crew and guns are the
   * real ships'. British crews of the time were known for quick, steady gunnery.
   */
  agamemnon: ship({
    id: 'agamemnon', rate: '64-gun ship of the line', year: 1805, length: 49, beam: 13.5, deckHeight: 6.9,
    decks: [row(13, 2.5, 24, 0.32, -0.42), row(13, 4.9, 18, 0.33, -0.43), row(5, 7.6, 4, -0.1, -0.42), row(1, 7.6, 9, 0.3)],
    crew: 500, maxSpeed: 11.4, turnRate: 0.145, reload: 23, ignition: 0.25, toughness: 1.4, scatter: 0.9,
    mastHeight: 53,
  }),
  victory: ship({
    id: 'victory', rate: '104-gun ship of the line', year: 1805, length: 57, beam: 15.8, deckHeight: 8.8,
    decks: [row(15, 2.4, 32, 0.33, -0.43), row(14, 4.7, 24, 0.32, -0.42), row(15, 7, 12, 0.33, -0.43), row(7, 9.5, 12, -0.12, -0.43), row(1, 9.5, 68, 0.3)],
    crew: 850, maxSpeed: 10.8, turnRate: 0.118, reload: 26, ignition: 0.25, toughness: 2.1, scatter: 0.9,
    mastHeight: 62,
  }),
  heavy: ship({
    id: 'heavy', rate: '48-gun heavy frigate', year: 1812, length: 56, beam: 13.8, deckHeight: 6.8,
    decks: [row(24, 4, 24)],
    crew: 380, maxSpeed: 11.5, turnRate: 0.125, reload: 27, ignition: 0.28, toughness: 1.2,
    mastHeight: 52,
  }),
  /*
   * Commodore Perry's squadron of 1853. Hulls, crews, speeds and gun counts are from
   * his journal and the US Navy histories. Susquehanna's nine guns are recorded but
   * not their types, so six 8-inch and three 10-inch is an assumption.
   */
  mississippi: ship({
    id: 'mississippi', rate: '10-gun paddle frigate', year: 1841, era: 3, length: 70, beam: 12.2, deckHeight: 5.8,
    decks: [{ ...row(4, 3.6, 51, 0.26, -0.3), shell: true }, { ...row(2, 7.4, 103, 0.37, -0.28), shell: true, pivot: true }],
    crew: 268, maxSpeed: 8.5, turnRate: 0.115, reload: 24, ignition: 0.15, toughness: 1.35, scatter: 0.75,
    barque: true, mastHeight: 46, steam: { speed: 8, wheelF: 4, wheelR: 4.6, funnelF: -4.5 },
  }),
  saratoga: ship({
    id: 'saratoga', rate: '22-gun sloop-of-war', year: 1843, era: 3, length: 44.6, beam: 10.7, deckHeight: 5.4,
    decks: [row(9, 3.4, 32, 0.29, -0.37), { ...row(2, 3.4, 51, 0.38, -0.45), shell: true }],
    crew: 210, maxSpeed: 12.4, turnRate: 0.155, reload: 21, ignition: 0.15, toughness: 1.05, scatter: 0.8,
    weatherly: 2, mastHeight: 44,
  }),
  susquehanna: ship({
    id: 'susquehanna', rate: '9-gun paddle frigate', year: 1850, era: 3, length: 78, beam: 13.7, deckHeight: 6.2,
    decks: [{ ...row(3, 3.9, 51, 0.24, -0.28), shell: true }, { ...row(3, 7.9, 103, 0.38, -0.44), shell: true, pivot: true }],
    crew: 300, maxSpeed: 9, turnRate: 0.11, reload: 23, ignition: 0.15, toughness: 1.5, scatter: 0.7,
    barque: true, mastHeight: 50, steam: { speed: 10, wheelF: 4.5, wheelR: 5, funnelF: -5 },
  }),
  /*
   * Hull, turret, crew and guns are the real Monitor's. She took about eight minutes
   * to load; here it is scaled like everyone else's. Armour is a game value.
   */
  monitor: ship({
    id: 'monitor', rate: '2-gun ironclad monitor', year: 1862, era: 4, length: 54.6, beam: 12.6, deckHeight: 0.5,
    decks: [{ ...row(2, 1.7, 136, 0, 0), shell: true, pivot: true }],
    crew: 49, maxSpeed: 7, turnRate: 0.13, reload: 40, ignition: 0.1, toughness: 1.6, scatter: 0.6, armour: 5,
    steam: { speed: 7, wheelF: 0, wheelR: 0, funnelF: -15 },
    turret: { f: 0, radius: 3.25, height: 2.75, turn: 0.35, pilotF: 17, blind: 30 * DEG },
  }),
} satisfies Record<string, ShipSpec>;

export type SpecId = keyof typeof SPECS;

/** Guns aboard, counting centreline pivots once. */
export const gunCount = (s: ShipSpec) => s.decks.reduce((n, d) => n + d.guns * (d.pivot ? 1 : 2), 0);
export const firesShell = (s: ShipSpec) => s.decks.some((d) => d.shell);

/** Weight of metal thrown by one side, in pounds. */
export const broadsideWeight = (s: ShipSpec) => s.decks.reduce((n, d) => n + d.guns * d.shot, 0);

/** Covered gun decks at different heights. */
export const tierCount = (s: ShipSpec) => Math.max(1, new Set(s.decks.filter((d) => d.y < s.deckHeight).map((d) => d.y)).size);

/** Half-width of the hull at a distance f forward of midships. Shared by hit tests and the 3D model. */
export function halfWidth(spec: ShipSpec, f: number): number {
  const t = f / (spec.length / 2);
  const b = spec.beam / 2;
  if (t > 1 || t < -1) return 0;
  // A monitor's raft is pointed at both ends.
  if (spec.turret) return b * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, Math.abs(t) - 0.3) / 0.7, 2.3)));
  if (t > 0.3) return b * Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.3) / 0.7, 2.3)));
  if (t < -0.45) return b * (1 - 0.32 * Math.pow((-t - 0.45) / 0.55, 2));
  return b;
}
