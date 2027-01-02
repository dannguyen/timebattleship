import type { ShipSpec } from '../sim/specs';

/* What stands on the decks of the steel ships, in metres, free of Three.js so that walking round it can be tested. Yamato's is drawn by hand. */

export interface Works {
  /** Deckhouses: from aft to fore, half-width, and height of foot and roof above the deck. */
  blocks: { from: number; to: number; half: number; foot: number; roof: number }[];
  /** The floor you command from, above the deck, its radius, and how far out its wings go. */
  bridge: { f: number; floor: number; gallery: number; wing: number };
  funnels: { f: number; r: number; top: number; rake: number }[];
  masts: { f: number; top: number; tripod: boolean }[];
  /** Boats, on a roof or chocks: middle, length, and height of the keel above the deck. */
  boats: { f: number; s: number; length: number; y: number }[];
  /** Banks of torpedo tubes on the centreline. */
  tubes: { f: number; y: number }[];
  planked: boolean;
  /** How far a turret's corners reach as it swings, in radii. */
  swing: number;
  capstan: { f: number; s: number; r: number };
  /** Spacing of the portholes, and how far the ship's own colours fly. */
  ensign: number;
}

const WORKS: Record<string, Works> = {
  dreadnought: {
    blocks: [
      { from: 26, to: 38, half: 4, foot: 0, roof: 3.6 }, { from: -6, to: 26, half: 1.7, foot: 0, roof: 2.8 }, { from: -15, to: -6, half: 3, foot: 0, roof: 3.6 },
      { from: 28, to: 36, half: 2, foot: 3.6, roof: 6.2 },
    ],
    bridge: { f: 33, floor: 8.4, gallery: 2.8, wing: 6 },
    funnels: [{ f: 21, r: 1.6, top: 19, rake: 0 }, { f: -1, r: 1.9, top: 19, rake: 0 }],
    masts: [{ f: 25.5, top: 34, tripod: true }, { f: -11, top: 27, tripod: true }],
    boats: [{ f: 2, s: -5.2, length: 10, y: 0.4 }, { f: 2, s: 5.2, length: 10, y: 0.4 }],
    tubes: [], planked: true, swing: 1.25, capstan: { f: 64, s: 1.9, r: 0.8 }, ensign: 6,
  },
  hood: {
    blocks: [
      { from: -43, to: 46, half: 8.5, foot: 0, roof: 3 }, { from: 20, to: 45, half: 5, foot: 3, roof: 6 }, { from: -40, to: -27, half: 4, foot: 3, roof: 6.2 },
      { from: 30, to: 42, half: 3.6, foot: 6, roof: 10 },
    ],
    bridge: { f: 38, floor: 13, gallery: 4.4, wing: 7.5 },
    funnels: [{ f: 13, r: 3.1, top: 22, rake: 0.5 }, { f: -7, r: 3.1, top: 22, rake: 0.5 }],
    masts: [{ f: 31, top: 43, tripod: true }, { f: -25, top: 38, tripod: true }],
    boats: [{ f: 3, s: 6.5, length: 11, y: 3.2 }, { f: 3, s: -6.5, length: 11, y: 3.2 }, { f: -18, s: 5.5, length: 12, y: 3.2 }, { f: -18, s: -5.5, length: 12, y: 3.2 }],
    tubes: [], planked: true, swing: 1.43, capstan: { f: 104, s: 2.1, r: 1.1 }, ensign: 7,
  },
  fletcher: {
    blocks: [
      { from: 28, to: 34, half: 2.1, foot: 0, roof: 4.2 }, { from: 14, to: 28.5, half: 3.4, foot: 0, roof: 2.9 }, { from: -16, to: 14, half: 2.3, foot: 0, roof: 2.4 },
      { from: -33, to: -17, half: 2.3, foot: 0, roof: 2.7 }, { from: 19, to: 28, half: 2.1, foot: 2.9, roof: 6.6 },
    ],
    bridge: { f: 24.5, floor: 7.1, gallery: 2.3, wing: 4 },
    funnels: [{ f: 10, r: 1.35, top: 12.5, rake: 0.8 }, { f: -3.5, r: 1.35, top: 12.5, rake: 0.8 }],
    masts: [{ f: 16.5, top: 27, tripod: false }],
    boats: [{ f: 11, s: 4.1, length: 7, y: 2 }, { f: 11, s: -4.1, length: 7, y: 2 }],
    tubes: [{ f: 3.3, y: 3 }, { f: -9.3, y: 3 }], planked: false, swing: 1.1, capstan: { f: 46, s: 0, r: 0.45 }, ensign: 3.6,
  },
};

/** Null for Yamato, and for anything that isn't a steel ship. */
export const worksOf = (spec: ShipSpec): Works | null => WORKS[spec.id] ?? null;

/** Masthead above the sea, roughly. */
export const topOf = (spec: ShipSpec) => spec.deckHeight + Math.max(...(worksOf(spec)?.masts.map((m) => m.top) ?? [35.4]));
