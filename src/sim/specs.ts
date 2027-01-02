import { TUNING, type AmmoId } from './config';
import { DEG, wrap } from './math';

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
  /** Short and wide, for close work. */
  carronade?: boolean;
  /** Which turret these guns are in. */
  mount?: number;
}

export interface SteamSpec {
  /** Speed under steam alone. */
  speed: number;
  /** Paddle wheels: distance forward of midships, and radius. Zero radius means a screw propeller, safe under water. */
  wheelF: number;
  wheelR: number;
  funnelF: number;
}

/** A revolving gunhouse. Its guns are one pivot deck. */
export interface TurretSpec {
  f: number;
  /** Distance to starboard of the centreline, for a wing turret. */
  s?: number;
  radius: number;
  height: number;
  /** Height of its floor above the deck. */
  base: number;
  /** How far the muzzles stand out from the wall, and how far apart they are. */
  barrel: number;
  gap: number;
  /** Radians per second. */
  turn: number;
  /** Where the ship's own upperworks are in the way: the middle of it, relative to the bow, and the half-angle. */
  blindAt: number;
  blind: number;
  /** Cannot swing through the blind arc, so goes the long way round. */
  stops?: boolean;
}

/** A smaller mount that picks its own targets. */
export interface SecondarySpec {
  f: number;
  /** Distance to starboard of the centreline. */
  s: number;
  y: number;
  guns: number;
  shot: number;
  reload: number;
  range: number;
  radius: number;
  /** Middle of its field of fire, relative to the bow, and the half-angle. */
  face: number;
  arc: number;
}

/** Torpedoes, fired over either side in salvoes. What she carries is all she has. */
export interface TorpedoSpec {
  carried: number;
  salvo: number;
  /** Weight of the warhead, in pounds. */
  weight: number;
  speed: number;
  range: number;
}

/** For grouping and paintwork only. A newer ship wins through her guns, shells, aim and engines. */
export const ERAS = { 0: '17th century', 1: '18th century', 2: 'Early 19th century', 3: 'Steam and shell guns', 4: 'Ironclads', 5: 'First World War', 6: 'Second World War' } as const;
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
  /** How far the stern towers above the usual height, in metres. Ships of the 1600s also set a spritsail and a lateen mizzen. */
  castle: number;
  /** Multiplies heel. A tender ship lies right over, and can take in water through her lower ports. */
  tender: number;
  /** No square sails on the mizzen. */
  barque: boolean;
  steam: SteamSpec | null;
  /** Timber hull, a monitor's raft, or a steel battleship. */
  form: 'timber' | 'raft' | 'steel';
  turrets: TurretSpec[];
  secondary: SecondarySpec[];
  /** The armoured box a monitor is steered from. */
  pilotF: number;
  /** A battleship's upperworks, as a box. */
  house: { from: number; to: number; half: number; top: number } | null;
  /** What she can load, the usual choice first. */
  ammo: AmmoId[];
  /** Furthest her guns can be raised, in radians, which sets their range. */
  elevation: number;
  torpedoes: TorpedoSpec | null;
  /** Share of the usual roll she feels. */
  roll: number;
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

/** One turret's guns, as a deck of their own. Put the muzzles at the height the turret is drawn with. */
const barbette = (length: number, mount: number, f: number, guns: number, y: number, shot: number): DeckSpec => ({ guns, y, shot, from: f / length, to: f / length, shell: true, pivot: true, mount });
const sides = <T>(make: (side: 1 | -1) => T[]) => [...make(1), ...make(-1)];

/** Yamato's mounts: 46 cm triples, 15.5 cm triples, 12.7 cm twins. */
const main = (mount: number, f: number, y: number): DeckSpec => ({ guns: 3, y, shot: 2998, from: f / 263, to: f / 263, shell: true, pivot: true, mount });
const gunhouse = (f: number, base: number, blindAt: number): TurretSpec => ({
  f, radius: 7.6, height: 4.2, base, barrel: 14, gap: 3.1, turn: 0.16, blindAt, blind: 35 * DEG, stops: true,
});
const triple = (f: number, s: number, y: number, face: number): SecondarySpec => ({ f, s, y, face, guns: 3, shot: 123, reload: 15, range: 620, radius: 4.2, arc: (s ? 75 : 140) * DEG });
const twin = (f: number, s: number, side: number): SecondarySpec => ({ f, s, y: 14, face: (side * Math.PI) / 2, guns: 2, shot: 51, reload: 9, range: 480, radius: 2.3, arc: 75 * DEG });

type Draft = Omit<ShipSpec, 'gunHeight' | 'masts' | 'rig' | 'oldRig' | 'castle' | 'tender' | 'weatherly' | 'barque' | 'steam' | 'form' | 'turrets' | 'secondary' | 'pilotF' | 'house' | 'ammo' | 'elevation' | 'torpedoes' | 'roll' | 'armour' | 'scatter' | 'era'> & {
  /** Leave out for a ship with no masts at all. */
  mastHeight?: number;
  rig?: ShipSpec['rig'];
  oldRig?: boolean;
  castle?: number;
  tender?: number;
  weatherly?: number;
  era?: Era;
  barque?: boolean;
  steam?: SteamSpec;
  form?: ShipSpec['form'];
  turrets?: TurretSpec[];
  secondary?: SecondarySpec[];
  pilotF?: number;
  house?: ShipSpec['house'];
  ammo?: AmmoId[];
  elevation?: number;
  torpedoes?: TorpedoSpec;
  roll?: number;
  armour?: number;
  scatter?: number;
};

function ship({ mastHeight, ...d }: Draft): ShipSpec {
  const guns = d.decks.reduce((n, k) => n + k.guns, 0);
  const gunHeight = d.decks.reduce((n, k) => n + k.guns * k.y, 0) / guns;
  return {
    rig: 'square', oldRig: false, castle: 0, tender: 1, weatherly: 0, barque: false, steam: null, armour: 0, scatter: 1,
    form: 'timber', turrets: [], secondary: [], pilotF: 0, house: null, ammo: ['round', 'chain', 'grape'], elevation: TUNING.gunnery.maxElevation, torpedoes: null, roll: 1,
    era: d.year < 1700 ? 0 : d.year < 1800 ? 1 : 2,
    ...d,
    gunHeight,
    // Steamers leave room amidships for the engines and funnel.
    masts: !mastHeight ? [] : d.steam ? masts(d.length, mastHeight, d.steam.wheelR ? -0.17 : -0.15, -0.36) : masts(d.length, mastHeight),
  };
}

/*
 * Hull sizes, crews and batteries follow typical ships of each type: the sloop is
 * close to the Swan class, the 32 to the Southampton and Niger classes, the 74 to
 * the Temeraire class, and the three-decker to Victory as first armed. Sailing,
 * loading and strength are game values that keep their relative order.
 */
export const SPECS = {
  /*
   * The 1600s. Hulls, crews and gun counts follow Nuestra Señora de Atocha, Vasa,
   * Sovereign of the Seas and De Zeven Provinciën. Calibres are recorded for Vasa and
   * the Dutchman (here with her later, all 36-pounder lower deck); the galleon's are a
   * guess, and so are the Sovereign's above her lowest deck. Vasa's six howitzers and
   * two 1-pounders are left out. The Sovereign's 42-pounders were drakes: short, light
   * guns that threw a heavy ball without much force or accuracy.
   */
  galleon: ship({
    id: 'galleon', rate: '20-gun Spanish galleon', year: 1620, length: 34, beam: 10, deckHeight: 5,
    decks: [row(8, 3, 18, 0.28, -0.4), row(2, 5.9, 8, -0.28, -0.4)],
    crew: 265, maxSpeed: 9, turnRate: 0.155, reload: 42, ignition: 1.1, toughness: 0.8, scatter: 1.25,
    weatherly: -5, oldRig: true, barque: true, castle: 4.2, mastHeight: 37,
  }),
  vasa: ship({
    id: 'vasa', rate: '56-gun royal ship', year: 1628, length: 47.5, beam: 11.7, deckHeight: 6.4,
    decks: [row(12, 1.9, 24, 0.32, -0.42), row(12, 4.3, 24, 0.33, -0.42), row(4, 7.3, 3, -0.24, -0.42)],
    crew: 445, maxSpeed: 9.8, turnRate: 0.135, reload: 58, ignition: 1.1, toughness: 1, scatter: 1.5,
    weatherly: -4, oldRig: true, barque: true, castle: 4.6, tender: 1.9, mastHeight: 48,
  }),
  sovereign: ship({
    id: 'sovereign', rate: '102-gun royal ship', year: 1637, length: 51, beam: 14.7, deckHeight: 8.4,
    decks: [row(13, 2.3, 42, 0.33, -0.43), row(13, 4.5, 18, 0.32, -0.42), row(13, 6.7, 9, 0.33, -0.43), row(12, 9.3, 6, 0.1, -0.43)],
    crew: 800, maxSpeed: 9.2, turnRate: 0.12, reload: 62, ignition: 1.1, toughness: 1.5, scatter: 1.5,
    weatherly: -4, oldRig: true, barque: true, castle: 3.8, mastHeight: 55,
  }),
  sevenprov: ship({
    id: 'sevenprov', rate: '80-gun Dutch flagship', year: 1665, length: 46, beam: 12.3, deckHeight: 6.4,
    decks: [row(14, 2.3, 36, 0.33, -0.43), row(7, 4.5, 18, 0.33, 0), row(6, 4.5, 12, -0.06, -0.42), row(13, 7.3, 6, 0.1, -0.43)],
    crew: 420, maxSpeed: 10.3, turnRate: 0.14, reload: 36, ignition: 1, toughness: 1.45, scatter: 1.05,
    weatherly: -3, oldRig: true, barque: true, castle: 2.6, mastHeight: 49,
  }),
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
    id: 'threedecker', rate: '100-gun three-decker', year: 1765, length: 57, beam: 15.8, deckHeight: 8.8,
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
    decks: [row(15, 2.4, 32, 0.33, -0.43), row(14, 4.7, 24, 0.32, -0.42), row(15, 7, 12, 0.33, -0.43), row(7, 9.5, 12, -0.12, -0.43), { ...row(1, 9.5, 68, 0.3), carronade: true }],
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
   * Hull, crew and speed are the real Napoléon's, her length on the gun deck. The
   * published list of her guns adds up to only 80 of the 90, so the missing ten are
   * put with the light shell guns on the upper deck. French 30-pounders threw 32
   * English pounds.
   */
  napoleon: ship({
    id: 'napoleon', rate: '90-gun steam ship of the line', year: 1850, era: 3, length: 71, beam: 17, deckHeight: 7,
    decks: [
      row(16, 2.4, 32, 0.31, -0.38), { ...row(2, 2.4, 59, 0.36, -0.43), shell: true },
      row(13, 4.9, 32, 0.29, -0.35), { ...row(2, 4.9, 59, 0.345, -0.405), shell: true },
      { ...row(9, 7.7, 26, -0.08, -0.42), shell: true }, { ...row(3, 7.7, 26, 0.35, 0.24), shell: true },
    ],
    crew: 910, maxSpeed: 10.5, turnRate: 0.115, reload: 24, ignition: 0.15, toughness: 2.3, scatter: 0.75,
    mastHeight: 60, steam: { speed: 12, wheelF: 0, wheelR: 0, funnelF: 2 },
  }),
  /*
   * Hull, turret, crew and guns are the real Monitor's. She took about eight minutes
   * to load; here it is scaled like everyone else's. Armour is a game value.
   */
  monitor: ship({
    id: 'monitor', rate: '2-gun ironclad monitor', year: 1862, era: 4, length: 54.6, beam: 12.6, deckHeight: 0.5,
    decks: [{ ...row(2, 1.7, 136, 0, 0), shell: true, pivot: true, mount: 0 }],
    crew: 49, maxSpeed: 7, turnRate: 0.13, reload: 40, ignition: 0.1, toughness: 1.6, scatter: 0.6, armour: 5,
    steam: { speed: 7, wheelF: 0, wheelR: 0, funnelF: -15 },
    form: 'raft', pilotF: 17,
    turrets: [{ f: 0, radius: 3.25, height: 2.75, base: 0, barrel: 0.6, gap: 2, turn: 0.35, blindAt: 0, blind: 30 * DEG }],
  }),
  /*
   * Hull, guns, shells, crew and speed are the real ships'. Armour is scaled from the
   * thickness of the belt against Yamato's, and range is squeezed as hers is. Where
   * the turrets stand is approximate. Dreadnought's two wing turrets each fire over
   * their own side only, so her broadside is eight guns of ten; her twenty-seven
   * 12-pounders are stood for by twelve. Hood was laid down in 1916 and finished
   * in 1920. The destroyer follows the American Fletcher class.
   */
  dreadnought: ship({
    id: 'dreadnought', rate: '10-gun dreadnought', year: 1906, era: 5, length: 160.6, beam: 25, deckHeight: 6,
    decks: [barbette(160.6, 0, 50, 2, 9.5, 850), barbette(160.6, 1, 13, 2, 7.9, 850), barbette(160.6, 2, 13, 2, 7.9, 850), barbette(160.6, 3, -25, 2, 8.1, 850), barbette(160.6, 4, -53, 2, 7.9, 850)],
    crew: 700, maxSpeed: 21, turnRate: 0.1, reload: 12, ignition: 0.15, toughness: 4, scatter: 0.34, armour: 26, roll: 0.25, elevation: 4.4 * DEG,
    steam: { speed: 21, wheelF: 0, wheelR: 0, funnelF: 21 },
    form: 'steel', house: { from: -15, to: 38, half: 3, top: 17 }, ammo: ['he', 'ap'],
    turrets: [
      { f: 50, base: 2.3, blindAt: Math.PI, blind: 38 * DEG }, { f: 13, s: -7.7, base: 0.7, blindAt: Math.PI / 2, blind: 88 * DEG }, { f: 13, s: 7.7, base: 0.7, blindAt: -Math.PI / 2, blind: 88 * DEG },
      { f: -25, base: 0.9, blindAt: 0, blind: 42 * DEG }, { f: -53, base: 0.7, blindAt: 0, blind: 35 * DEG },
    ].map((t) => ({ radius: 3.9, height: 2.7, barrel: 8, gap: 2.2, turn: 0.18, stops: true, ...t })),
    secondary: sides((side) => [36, 32.5, 29, -7.5, -10.5, -13.5].map((f) => ({ f, s: side * (f > 0 ? 3.1 : 2.2), y: 10.2, guns: 1, shot: 12.5, reload: 6, range: 330, radius: 1, face: (side * Math.PI) / 2, arc: 75 * DEG }))),
  }),
  hood: ship({
    id: 'hood', rate: '8-gun battlecruiser', year: 1920, era: 5, length: 262.3, beam: 31.8, deckHeight: 7,
    decks: [barbette(262.3, 0, 79, 2, 10.3, 1938), barbette(262.3, 1, 61, 2, 13.5, 1938), barbette(262.3, 2, -58, 2, 12.1, 1938), barbette(262.3, 3, -77, 2, 9.3, 1938)],
    crew: 1433, maxSpeed: 31, turnRate: 0.082, reload: 8.5, ignition: 0.12, toughness: 5, scatter: 0.26, armour: 29, roll: 0.18, elevation: 7.2 * DEG,
    steam: { speed: 31, wheelF: 0, wheelR: 0, funnelF: 13 },
    form: 'steel', house: { from: -42, to: 45, half: 6, top: 24 }, ammo: ['he', 'ap'],
    turrets: [
      { f: 79, base: 1.7, blindAt: Math.PI, blind: 35 * DEG }, { f: 61, base: 4.9, blindAt: Math.PI, blind: 35 * DEG },
      { f: -58, base: 3.5, blindAt: 0, blind: 35 * DEG }, { f: -77, base: 0.7, blindAt: 0, blind: 35 * DEG },
    ].map((t) => ({ radius: 5.2, height: 3.6, barrel: 11, gap: 2.6, turn: 0.17, stops: true, ...t })),
    secondary: sides((side) => [33, 21, 9, -3, -15, -27].map((f) => ({ f, s: side * 11, y: 8.9, guns: 1, shot: 82, reload: 10, range: 520, radius: 1.5, face: (side * Math.PI) / 2, arc: 70 * DEG }))),
  }),
  fletcher: ship({
    id: 'fletcher', rate: '5-gun destroyer', year: 1942, era: 6, length: 114.8, beam: 12, deckHeight: 3.6,
    decks: [barbette(114.8, 0, 39, 1, 6.2, 54), barbette(114.8, 1, 31.5, 1, 8.9, 54), barbette(114.8, 2, -20.5, 1, 7.4, 54), barbette(114.8, 3, -30.5, 1, 7.4, 54), barbette(114.8, 4, -38.5, 1, 4.9, 54)],
    crew: 329, maxSpeed: 36, turnRate: 0.15, reload: 3, ignition: 0.1, toughness: 1.3, scatter: 0.3, armour: 1, roll: 0.5, elevation: 4.4 * DEG,
    steam: { speed: 36, wheelF: 0, wheelR: 0, funnelF: 10 },
    form: 'steel', house: { from: -33, to: 29, half: 3, top: 11 }, ammo: ['he', 'ap'],
    torpedoes: { carried: 10, salvo: 5, weight: 825, speed: 45, range: 1700 },
    turrets: [
      { f: 39, base: 1.6, blindAt: Math.PI, blind: 35 * DEG }, { f: 31.5, base: 4.3, blindAt: Math.PI, blind: 35 * DEG },
      { f: -20.5, base: 2.8, blindAt: 0, blind: 40 * DEG }, { f: -30.5, base: 2.8, blindAt: 0, blind: 40 * DEG }, { f: -38.5, base: 0.3, blindAt: 0, blind: 35 * DEG },
    ].map((t) => ({ radius: 1.7, height: 2.1, barrel: 4, gap: 1, turn: 0.6, stops: true, ...t })),
    secondary: sides((side) => [23, -15].map((f) => ({ f, s: side * (f > 0 ? 2.5 : 1.5), y: f > 0 ? 7.5 : 7, guns: 2, shot: 2, reload: 1.3, range: 380, radius: 0.9, face: (side * Math.PI) / 2, arc: 80 * DEG }))),
  }),
  /*
   * Size, guns, shells, crew, speed and armour thickness are the real Yamato's, as
   * completed in 1941. Her guns outrange everything by miles, so range is squeezed
   * the most: 42 km becomes 5. Loading and training are about four times as fast as
   * life, as for everyone; the small guns are held to a slower rate than they managed.
   */
  yamato: ship({
    id: 'yamato', rate: '9-gun battleship', year: 1941, era: 6, length: 263, beam: 38.9, deckHeight: 8.6,
    decks: [main(0, 62, 11.2), main(1, 41, 15), main(2, -66, 11.2)],
    crew: 2767, maxSpeed: 27, turnRate: 0.085, reload: 9, ignition: 0.12, toughness: 6, scatter: 0.22, armour: 40, roll: 0.15,
    steam: { speed: 27, wheelF: 0, wheelR: 0, funnelF: -17 },
    form: 'steel', house: { from: -42, to: 17, half: 8, top: 27 }, ammo: ['he', 'ap', 'type3'],
    turrets: [gunhouse(62, 0.6, Math.PI), gunhouse(41, 4.4, Math.PI), gunhouse(-66, 0.6, 0)],
    secondary: [
      triple(20, 0, 19, 0), triple(-45, 0, 15.5, Math.PI), triple(-13, 14.5, 12, Math.PI / 2), triple(-13, -14.5, 12, -Math.PI / 2),
      ...[1, -1].flatMap((side) => [3, -3, -26].map((f) => twin(f, side * 11.5, side))),
    ],
  }),
} satisfies Record<string, ShipSpec>;

export type SpecId = keyof typeof SPECS;

/** Guns aboard, counting centreline pivots once. */
export const gunCount = (s: ShipSpec) => s.decks.reduce((n, d) => n + d.guns * (d.pivot ? 1 : 2), 0);
export const firesShell = (s: ShipSpec) => s.decks.some((d) => d.shell);

/** Paddle wheels at her sides, and a bridge across between them. */
export const paddles = (s: ShipSpec) => s.form === 'timber' && !!s.steam?.wheelR;

/** A steel ship with no armour to speak of. */
export const thinSkinned = (s: ShipSpec) => s.form === 'steel' && s.armour < 5;

/** Share of a turret ship's guns with a clear field at this angle from the bow. */
export const clearShare = (s: ShipSpec, rel: number) => s.turrets.filter((t) => !isBlind(t, rel)).length / s.turrets.length;
export const isBlind = (t: TurretSpec, rel: number) => Math.abs(wrap(rel - t.blindAt)) < t.blind;

/** Weight of metal thrown by one side, in pounds. */
export const broadsideWeight = (s: ShipSpec) => s.decks.reduce((n, d) => n + d.guns * d.shot, 0);

/** Covered gun decks at different heights. */
export const tierCount = (s: ShipSpec) => Math.max(1, new Set(s.decks.filter((d) => d.y < s.deckHeight).map((d) => d.y)).size);

/** Half-width of the hull at a distance f forward of midships. Shared by hit tests and the 3D model. */
export function halfWidth(spec: ShipSpec, f: number): number {
  const t = f / (spec.length / 2);
  const b = spec.beam / 2;
  if (t > 1 || t < -1) return 0;
  if (spec.form === 'steel') {
    // A long fine bow, full amidships, and a narrow cruiser stern.
    if (t > 0.1) return b * (1 - Math.pow((t - 0.1) / 0.9, 1.9));
    return t < -0.35 ? b * (1 - 0.74 * Math.pow((-t - 0.35) / 0.65, 1.7)) : b;
  }
  // A monitor's raft is pointed at both ends.
  if (spec.form === 'raft') return b * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, Math.abs(t) - 0.3) / 0.7, 2.3)));
  if (t > 0.3) return b * Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.3) / 0.7, 2.3)));
  if (t < -0.45) return b * (1 - 0.32 * Math.pow((-t - 0.45) / 0.55, 2));
  return b;
}
