import { clamp } from '../sim/math';
import { halfWidth, type DeckSpec, type ShipSpec } from '../sim/specs';
import { worksOf } from './works';

/*
 * How big things are next to a person, in metres. Fittings made for the hand are
 * the same on every ship. Spars, anchors and guns follow the rules of their time.
 * "Falconer" is his Universal Dictionary of the Marine, 1769.
 */

/** A sailor to the crown of his head, and with his hat on. */
export const PERSON = 1.7;
export const HATTED = 1.74;
/** Height of your eye. */
export const EYE = 1.6;
/** Top of the solid bulwark, and of the hammocks stowed along it: chest high, so that you can see over. */
export const BULWARK = 1.24;
export const HAMMOCKS = 1.45;
/** A rail to lean on. */
export const RAIL = 1.05;
export const RISER = 0.25;
/** Across the spokes, and the height of the hub. */
export const WHEEL = 1.6;
export const WHEEL_HUB = 1.05;
export const DECK_PLANK = 0.25;
export const SIDE_PLANK = 0.32;
/** Ratlines and ladder rungs, one easy step apart. */
export const RATLINE = 0.38;
export const RUNG = 0.3;

/** Falconer's iron sea-service guns, then a ten-inch shell gun (estimated). Weight of shot in pounds, length in metres. */
const LENGTHS: [number, number][] = [[3, 1.37], [4, 1.83], [6, 2.13], [9, 2.57], [12, 2.74], [18, 2.74], [24, 2.87], [32, 2.9], [42, 3.05], [103, 3.05]];

export interface GunSize {
  length: number;
  bore: number;
  /** Radius at breech and muzzle. */
  breech: number;
  muzzle: number;
}

export function gunSize(deck: Pick<DeckSpec, 'shot' | 'shell' | 'carronade'>): GunSize {
  const { shot, shell, carronade } = deck;
  // The width of an iron ball. Shells are hollow, so bigger for their weight.
  const bore = 0.051 * Math.cbrt(shot) * (shell ? 1.07 : 1);
  if (carronade) return { length: 1.6, bore, breech: bore * 1.25, muzzle: bore * 0.85 };
  const i = clamp(LENGTHS.findIndex(([s]) => s >= shot), 1, LENGTHS.length - 1);
  const [[s0, l0], [s1, l1]] = [LENGTHS[i - 1], LENGTHS[i]];
  return { length: l0 + (l1 - l0) * clamp((shot - s0) / (s1 - s0), 0, 1), bore, breech: bore * 1.6, muzzle: bore * 1.05 };
}

/** Share of a gun's length that stands outside the ship when run out. */
export const RUN_OUT = 0.38;
/** A truck carriage, as shares of the length of its gun: how long, and how far its middle is inside the port. */
export const CARRIAGE = { long: 0.6, inside: 0.37 };

/** Ports were cut in proportion to the gun. The proportion is estimated. */
export function portSize(deck: DeckSpec) {
  const w = 0.25 + 4.7 * gunSize(deck).bore;
  return { w, h: w * 0.87 };
}

/** Half-width of her side at a gun. The bulwarks lean in above the deck. */
export const sideAt = (spec: ShipSpec, f: number, y: number) => halfWidth(spec, f) * (y > spec.deckHeight ? 0.93 : 1);

/** Radius of a lower mast at the deck. Estimated: about a metre through for a first rate's main, half that for a sloop's. */
export const mastRadius = (height: number) => height * 0.008;

/** Radius of a yard at the slings: 5/7, 9/14 and 8/13 of an inch through to each yard of length, from the lowest up (Falconer). */
export const yardRadius = (length: number, tier: number) => (length * [5 / 7, 9 / 14, 8 / 13][tier]) / 36 / 2;

/** A top is a third as broad as its topmast is long, and three quarters as long as it is broad (Falconer). Takes the mast's height above the deck. */
export function topSize(rise: number) {
  const breadth = (rise * 0.33) / 3;
  return { breadth, length: breadth * 0.75 };
}

/** Length of an anchor's shank. A 100-gun ship's was 19 ft 8 in by the 1784 establishment. */
export const anchorShank = (spec: ShipSpec) => spec.beam * 0.38;

/** The two boats on their chocks amidships. `s` is the middle of each, to starboard. */
export function deckBoats({ length: L }: ShipSpec) {
  const [a, b] = [L * 0.16, L * 0.13].map((length) => ({ length, beam: length * 0.29 }));
  return [{ ...a, s: -a.beam / 2 - 0.1 }, { ...b, s: b.beam / 2 + 0.1 }];
}

/** Windows in each tier across the stern. */
export function sternLights(half: number) {
  const n = Math.max(3, Math.round((half * 1.8) / 1.1));
  const pitch = (half * 1.8) / n;
  return { pitch, w: pitch * 0.74, h: 1.2, at: Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * pitch) };
}

/** Length of her ensign. */
export const ensign = (spec: ShipSpec) => (spec.form === 'steel' ? (worksOf(spec)?.ensign ?? 7.5) : spec.form === 'raft' ? 4.6 : clamp(spec.length * 0.15, 4.6, 9));

/** Height of the floor of a paddle steamer's bridge, which runs from one paddle box to the other. */
export const steamBridge = ({ deckHeight, steam }: ShipSpec) => Math.max(deckHeight + 2.2, steam!.wheelR + 1.9) + 0.125;

/** Height of the floor of a battleship's bridge wings above her deck, and how far out the gallery round the tower goes. */
export const BRIDGE = { f: 8, floor: 14.1, gallery: 6.6, wing: 8.9 };
