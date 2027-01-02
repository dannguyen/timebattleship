import { DEG } from './math';

/**
 * Every scale and time-compression knob. Distances are true to ship size, but
 * ships sail about twice as fast, guns load about four times as fast, and round
 * shot flies about two-thirds as fast as the real thing, so a fight fits on one
 * screen and you can just follow a broadside in.
 */
export const TUNING = {
  dt: 1 / 60,

  sailing: {
    /** Fraction of top speed by angle off the wind (degrees), for a square rig. */
    polar: [
      [0, -0.24],
      [40, -0.14],
      [54, 0.1],
      [62, 0.42],
      [72, 0.62],
      [90, 0.82],
      [120, 1.0],
      [145, 0.97],
      [180, 0.8],
    ] as const,
    noGo: 56 * DEG,
    accelTau: 9,
    decelTau: 15,
    /** Share of canvas set at each sail order. */
    levels: [0, 0.4, 0.72, 1] as const,
    levelNames: ['Furled', 'Topsails', 'Easy sail', 'Full sail'] as const,
    sailRate: 0.13,
    rudderRate: 0.9,
    yawTau: 1.6,
    leeway: 0.9,
    maxHeel: 8 * DEG,
    rollAmp: 2.6 * DEG,
    rollPeriod: 7,
  },

  gunnery: {
    gravity: 14,
    maxElevation: 11 * DEG,
    minElevation: -4 * DEG,
    /** How far guns can be trained either side of the beam. */
    traverse: 32 * DEG,
    /** Share of the ship's roll that gun crews fail to compensate for. */
    rollError: 0.24,
    sigmaElevation: 0.5 * DEG,
    sigmaBearing: 1.0 * DEG,
    /** A rolling broadside is laid gun by gun, so each gun shoots straighter. */
    rollingAccuracy: 0.68,
    rollingInterval: 0.2,
    /** 0 = guns fire parallel, 1 = all guns converge on the aim point. */
    convergence: 0.35,
    /** Changing shot means drawing the charge: this share of a reload. */
    swapCost: 0.3,
    /** Lowest tier of a multi-decker: lee ports must shut past this heel. */
    lowPortHeight: 2.6,
    portShutHeel: 6.5 * DEG,
    /** Past this, a tender ship takes the sea in through them before they can be shut. */
    swampHeel: 13.5 * DEG,
    swampRate: 0.012,
  },

  damage: {
    hullPerHit: 0.0062,
    leakPerHit: 0.00042,
    floodFromHull: 0.006,
    pumpRate: 0.0011,
    leakRepair: 0.000016,
    rudderRepair: 0.008,
    casualtiesPerMetre: 0.088,
    gunKill: 0.08,
  },

  /** Under steam the sail orders become engine orders; canvas is only set on the last. */
  steam: {
    /** How many times faster she stops with her engines astern than coasting. */
    astern: 2.5,
    /** A ship without masts has the whole range for her engine. */
    mastless: { engine: [0, 0.4, 0.7, 1] as const, levelNames: ['Engine stopped', 'Slow ahead', 'Half ahead', 'Full steam'] as const },
    engine: [0, 0.5, 1, 1] as const,
    canvas: [0, 0, 0, 1] as const,
    levelNames: ['Engines stopped', 'Half ahead', 'Full steam', 'Steam and sail'] as const,
    response: 0.16,
    /** Turn a lost wheel puts on the ship, towards the dead side. */
    pull: 0.022,
    wheelHit: 0.16,
  },

  armour: {
    /** Hull lost to a hit that equals the plating; falls off as the fourth power below that. */
    crack: 0.15,
    /** Chance of a man hurt by the concussion of such a hit. */
    concussion: 0.6,
    leak: 0.0012,
  },

  /** A battleship outside her armour: thin plating, a tower full of men, and guns in light shields. */
  soft: {
    /** The belt covers her between these points, as shares of length from midships. */
    beltFrom: -0.29,
    beltTo: 0.285,
    casualties: 1.1,
    shellCasualties: 4,
    /** Share of the rangefinders and directors lost to an 18-pound ball. */
    director: 0.004,
    mount: 0.11,
    /** Chance per step of hitting someone in the open, by a ball and by a grapeshot pellet. */
    deckBall: 0.02,
    deckGrape: 0.03,
    leak: 0.00005,
    /** Watertight bulkheads hold flooding from the ends to this. */
    floodCap: 0.2,
    /** A destroyer's side stops nothing. Harm from an 18-pound ball, and how much worse a shell is. */
    thinHull: 0.0055,
    thinShell: 2,
    thinLeak: 0.0003,
    thinGun: 0.2,
  },

  shell: {
    hull: 2.4,
    casualties: 6,
    blastRadius: 5,
    gunKill: 0.35,
    fire: 0.075,
    /** How steeply the burst grows with the weight of the shell. */
    heft: 0.8,
  },

  /** Fire grows on its own and is beaten down by the crew; past the tipping point it wins. */
  fire: {
    growth: 0.034,
    fight: 0.02,
    hull: 0.0035,
    casualties: 0.9,
  },

  /** A Type 3 shell opening over a ship: harm directly underneath, falling to nothing at the radius. */
  airburst: { radius: 75, short: 15, sail: 0.3, fire: 0.1, casualties: 7 },

  /**
   * Muskets and what came after. These fire at life speed, unlike the great guns, so
   * that cannon still decide a fight.
   */
  smallArms: {
    /** Seconds between counts of a ship's fire. */
    every: 0.5,
    /** Share of a crew with a weapon to hand, and the length of rail each needs. */
    armed: 0.2,
    armedSteel: 0.05,
    elbow: 0.9,
    /** Share of a crew working the sails, and of one that is below with the powder and the wounded. */
    sails: 0.08,
    below: 0.12,
    /** Share of a steel ship's crew in the open: her riflemen and the light guns. Her upperworks hide those on the far side. */
    topside: 0.05,
    lee: 0.5,
    /** Height of what a man on deck has in front of him: a bulwark, or the shields and tubs round a steel ship's light guns. Then how high a musket is held. */
    bulwark: 1.3,
    screen: 1.4,
    shoulder: 1.5,
    /** The least of a man that ever shows: at a gunport, or looking over the side. */
    glimpse: 0.06,
    /** Of the men who could be seen, the share who still show themselves in a minute under heavy fire. */
    bold: 0.6,
    /** They take up their weapons before she is in reach. */
    standTo: 1.7,
  },

  /** Ships further apart than this lose contact and the action ends. Modern guns see and shoot further. */
  contactRange: 1100,
  modernContactRange: 7000,
};

export type AmmoId = 'round' | 'chain' | 'grape' | 'he' | 'ap' | 'type3';

export interface AmmoSpec {
  id: AmmoId;
  name: string;
  use: string;
  speed: number;
  /** Pull on the shot. Scaled with the square of its speed, which sets its range. */
  gravity: number;
  pellets: number;
  spread: number;
  /** Height above the water that gunners lay for. */
  aimHeight: number;
  /** Harm to timber, and to iron plate, against a solid ball of the same weight. */
  punch: number;
  pierce: number;
  /** Size of the bursting charge, for guns that fire shell. */
  charge: number;
  /** Distance over which the blow fades. */
  carry: number;
}

const old = { gravity: TUNING.gunnery.gravity * (300 / 130) ** 2, charge: 1, carry: 620 };
const modern = { speed: 734, gravity: TUNING.gunnery.gravity * (734 / 432) ** 2, pellets: 1, spread: 1, aimHeight: 3, carry: 20000 };

export const AMMO: Record<AmmoId, AmmoSpec> = {
  round: { ...old, id: 'round', name: 'Round shot', use: 'Hull, guns, waterline', speed: 300, pellets: 1, spread: 1, aimHeight: 2.6, punch: 1, pierce: 1 },
  chain: { ...old, id: 'chain', name: 'Chain shot', use: 'Masts and sails', speed: 235, pellets: 1, spread: 1.5, aimHeight: 15, punch: 0.5, pierce: 0.4 },
  grape: { ...old, id: 'grape', name: 'Grapeshot', use: 'Crew, at close range', speed: 203, pellets: 5, spread: 2.6, aimHeight: 5, punch: 0.12, pierce: 0.05 },
  he: { ...modern, id: 'he', name: 'HE shell', use: 'Blows wooden ships apart', punch: 1, pierce: 0.5, charge: 1 },
  ap: { ...modern, id: 'ap', name: 'AP shell', use: 'For armour. Goes straight through wood', punch: 1, pierce: 1, charge: 0.39 },
  type3: { ...modern, id: 'type3', name: 'Type 3 incendiary', use: 'Bursts in the air, burns sails', punch: 0.5, pierce: 0.05, charge: 0.3 },
};

export interface SmallArm {
  name: 'matchlock' | 'musket' | 'rifle-musket' | 'rifle' | 'machine gun';
  since: number;
  /** Rounds a minute from each, kept up in action, and the men it takes. */
  rate: number;
  hands: number;
  /** Distance at which about two rounds in three hit a man standing in the open. It falls off with the square beyond. */
  sure: number;
  reach: number;
}

/** What a ship of each date hands out. Rates are the usual drill-book ones; the accuracy is a guess, shooting from one rolling deck at another. */
export const SMALL_ARMS: SmallArm[] = [
  { name: 'matchlock', since: 0, rate: 1, hands: 1, sure: 24, reach: 100 },
  { name: 'musket', since: 1690, rate: 2.5, hands: 1, sure: 30, reach: 110 },
  { name: 'rifle-musket', since: 1850, rate: 2.5, hands: 1, sure: 60, reach: 220 },
  { name: 'rifle', since: 1890, rate: 12, hands: 1, sure: 90, reach: 350 },
  { name: 'machine gun', since: 1930, rate: 150, hands: 4, sure: 45, reach: 400 },
];
