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
}

export interface ShipSpec {
  id: string;
  rate: string;
  year: number;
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
  masts: MastSpec[];
}

const masts = (length: number, height: number): MastSpec[] => [
  { name: 'foremast', f: length * 0.3, height: height * 0.92, drive: 0.34 },
  { name: 'mainmast', f: -length * 0.03, height, drive: 0.42 },
  { name: 'mizzenmast', f: -length * 0.32, height: height * 0.78, drive: 0.24 },
];

const row = (guns: number, y: number, shot: number, from = 0.31, to = -0.42): DeckSpec => ({ guns, y, shot, from, to });

type Draft = Omit<ShipSpec, 'gunHeight' | 'masts' | 'rig' | 'oldRig' | 'weatherly'> & {
  mastHeight: number;
  rig?: ShipSpec['rig'];
  oldRig?: boolean;
  weatherly?: number;
};

function ship({ mastHeight, ...d }: Draft): ShipSpec {
  const guns = d.decks.reduce((n, k) => n + k.guns, 0);
  const gunHeight = d.decks.reduce((n, k) => n + k.guns * k.y, 0) / guns;
  return { rig: 'square', oldRig: false, weatherly: 0, ...d, gunHeight, masts: masts(d.length, mastHeight) };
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
  heavy: ship({
    id: 'heavy', rate: '48-gun heavy frigate', year: 1812, length: 56, beam: 13.8, deckHeight: 6.8,
    decks: [row(24, 4, 24)],
    crew: 380, maxSpeed: 11.5, turnRate: 0.125, reload: 27, ignition: 0.28, toughness: 1.2,
    mastHeight: 52,
  }),
} satisfies Record<string, ShipSpec>;

export type SpecId = keyof typeof SPECS;

/** Weight of metal thrown by one side, in pounds. */
export const broadsideWeight = (s: ShipSpec) => s.decks.reduce((n, d) => n + d.guns * d.shot, 0);

/** Half-width of the hull at a distance f forward of midships. Shared by hit tests and the 3D model. */
export function halfWidth(spec: ShipSpec, f: number): number {
  const t = f / (spec.length / 2);
  const b = spec.beam / 2;
  if (t > 1 || t < -1) return 0;
  if (t > 0.3) return b * Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.3) / 0.7, 2.3)));
  if (t < -0.45) return b * (1 - 0.32 * Math.pow((-t - 0.45) / 0.55, 2));
  return b;
}
