export interface MastSpec {
  name: string;
  /** Distance forward of midships. */
  f: number;
  /** Top of mast above the water. */
  height: number;
  /** Share of total drive this mast provides. */
  drive: number;
}

export interface ShipSpec {
  id: string;
  rate: string;
  length: number;
  beam: number;
  deckHeight: number;
  gunHeight: number;
  gunsPerSide: number;
  crew: number;
  maxSpeed: number;
  turnRate: number;
  reload: number;
  /** Multiplies how much damage the hull, masts and planking absorb. */
  toughness: number;
  masts: MastSpec[];
}

const rig = (length: number, height: number): MastSpec[] => [
  { name: 'foremast', f: length * 0.3, height: height * 0.92, drive: 0.34 },
  { name: 'mainmast', f: -length * 0.03, height, drive: 0.42 },
  { name: 'mizzenmast', f: -length * 0.32, height: height * 0.78, drive: 0.24 },
];

export const SPECS = {
  corvette: {
    id: 'corvette',
    rate: '24-gun corvette',
    length: 38,
    beam: 9.6,
    deckHeight: 4.8,
    gunHeight: 3,
    gunsPerSide: 12,
    crew: 160,
    maxSpeed: 12.6,
    turnRate: 0.165,
    reload: 20,
    toughness: 0.78,
    masts: rig(38, 36),
  },
  frigate: {
    id: 'frigate',
    rate: '36-gun frigate',
    length: 48,
    beam: 12,
    deckHeight: 6,
    gunHeight: 3.6,
    gunsPerSide: 18,
    crew: 260,
    maxSpeed: 12,
    turnRate: 0.145,
    reload: 22,
    toughness: 1,
    masts: rig(48, 46),
  },
  heavy: {
    id: 'heavy',
    rate: '48-gun heavy frigate',
    length: 56,
    beam: 13.8,
    deckHeight: 6.8,
    gunHeight: 4,
    gunsPerSide: 24,
    crew: 380,
    maxSpeed: 11.5,
    turnRate: 0.125,
    reload: 25,
    toughness: 1.3,
    masts: rig(56, 52),
  },
} satisfies Record<string, ShipSpec>;

export type SpecId = keyof typeof SPECS;

/** Half-width of the hull at a distance f forward of midships. Shared by hit tests and the 3D model. */
export function halfWidth(spec: ShipSpec, f: number): number {
  const t = f / (spec.length / 2);
  const b = spec.beam / 2;
  if (t > 1 || t < -1) return 0;
  if (t > 0.3) return b * Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.3) / 0.7, 2.3)));
  if (t < -0.45) return b * (1 - 0.32 * Math.pow((-t - 0.45) / 0.55, 2));
  return b;
}
