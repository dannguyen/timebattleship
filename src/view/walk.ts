import { clamp } from '../sim/math';
import { halfWidth, type ShipSpec } from '../sim/specs';
import { lightGuns, sheer, steelSheer } from './deck';
import { BRIDGE as YAMATO, CARRIAGE, EYE, deckBoats, gunSize, mastRadius, sideAt, steamBridge } from './scale';
import { worksOf } from './works';

/* Walking about your own ship. Positions are in her own axes: f forward of midships, s to starboard, in metres. */

/** How close you can come to anything solid. */
export const BODY = 0.35;
const STRIDE = 0.1;

/** A circle has no half-lengths, and a box no radius. */
export interface Solid {
  f: number;
  s: number;
  r: number;
  hf: number;
  hs: number;
}

const post = (f: number, s: number, r: number): Solid => ({ f, s, r, hf: 0, hs: 0 });
const block = (f: number, s: number, hf: number, hs: number): Solid => ({ f, s, r: 0, hf, hs });
const PORT_AND_STARBOARD = [-1, 1];

/** Everything too tall to step over, as it is drawn by the model. */
export function solids(spec: ShipSpec): Solid[] {
  return { timber, raft, steel }[spec.form](spec);
}

function timber(spec: ShipSpec): Solid[] {
  const { length: L, deckHeight: d, steam } = spec;
  const out = [
    ...spec.masts.map((m) => post(m.f, 0, fifeRail(spec, m.f) ? 1.4 : mastRadius(m.height) * 1.1 + 0.05)),
    // Belfry, galley chimney, capstan, wheel, binnacle and skylight.
    block(L * 0.325, 0, 0.5, 1),
    block(L * 0.255, 1.1, 0.7, 0.45),
    post(capstan(spec), 0, 0.9),
    block(-L * 0.34 + 0.3, 0, 0.2, 0.8),
    block(-L * 0.36, 0, 0.2, 0.45),
    block(-L * 0.34 + 1.9, 0, 0.25, 0.35),
    block(-L * 0.43, 0, 1.2, 1.1),
  ];
  for (const k of spec.decks)
    for (let i = 0; i < k.guns; i++) {
      const f = L * (k.from + ((k.to - k.from) * i) / Math.max(1, k.guns - 1));
      if (k.pivot) out.push(post(f, 0, 2.1));
      else if (k.y > d) {
        // From the breech to the side.
        const { length, breech } = gunSize(k);
        const reach = (CARRIAGE.inside + CARRIAGE.long / 2) * length;
        for (const side of PORT_AND_STARBOARD) out.push(block(f, side * (sideAt(spec, f, k.y) - reach / 2), breech + 0.26, reach / 2));
      }
    }
  if (steam) {
    const u = steam.funnelF;
    out.push(post(u, 0, 1.5), post(u - 1.7, 0, 0.3), block(steam.wheelF - 5.5, 0, 2, 1.3));
    for (const side of PORT_AND_STARBOARD) out.push(post(u + 3.1, side * 2.6, 0.62));
  } else {
    const [a, b] = deckBoats(spec);
    out.push(block(L * 0.13, (b.beam - a.beam) / 2, a.length / 2, (a.beam + b.beam) / 2 + 0.1));
  }
  // The break of the quarterdeck and the rail above it, open at each side.
  out.push(block(-L * 0.2075, 0, L * 0.0075 + 0.1, quarterRail(spec)));
  const { f, inner, outer } = cathead(spec);
  for (const side of PORT_AND_STARBOARD) out.push(block(f + 0.5, (side * (inner + outer)) / 2, 0.7, (outer - inner) / 2));
  return out;
}

/** The capstan stands before the break of the quarterdeck. A steamer's mainmast is there, so hers is forward. */
export const capstan = ({ length: L, steam }: ShipSpec) => (steam ? L * 0.125 : -L * 0.2 + 1.2);

/** Gratings over the hatches, low enough to step on: the middle of each, and half its length. */
export function hatches(spec: ShipSpec) {
  const { length: L, steam, castle } = spec;
  const out = [{ f: L * 0.18, half: 1.3 }];
  if (steam) return out;
  out.push({ f: L * 0.08, half: 1.3 });
  // The after one fits between the mainmast and the capstan. The high-sterned ships have steps there.
  const [from, to] = [capstan(spec) + 1, spec.masts[1].f - 1.5];
  const half = Math.min(1.3, (to - from) / 2);
  if (!castle) out.push({ f: clamp(-L * 0.14, from + half, to - half), half });
  return out;
}

/** The beams the anchors hang from: how far forward, and from where to where out from the centreline. */
export function cathead(spec: ShipSpec) {
  const f = spec.length * 0.415;
  const outer = halfWidth(spec, f) + 1.4;
  return { f, inner: Math.max(1.2, outer - 3), outer };
}

/** Where the deck rises a step: forward or aft of each, in metres from midships. */
export function breaks({ length: L, castle }: ShipSpec) {
  const up = (from: number, to: number) => ({ low: (L * from) / 2, high: (L * to) / 2 });
  return [up(0.62, 0.67), up(-0.4, -0.45), ...(castle ? [up(-0.24, -0.29), up(-0.58, -0.63), up(0.48, 0.53)] : [])];
}

/** A mast has a rail round its foot for the ropes, but not the mizzen, with the wheel so close. */
export const fifeRail = (spec: ShipSpec, f: number) => f > -0.24 * spec.length;

/** Half the length of the rail across the break of the quarterdeck. */
export const quarterRail = (spec: ShipSpec) => halfWidth(spec, -spec.length * 0.215) * 0.31;

function raft(spec: ShipSpec): Solid[] {
  const { length: L, turrets, pilotF } = spec;
  const u = spec.steam!.funnelF;
  return [
    // Room for the muzzles to pass.
    ...turrets.map((t) => post(t.f, 0, t.radius + 1.5)),
    block(pilotF, 0, 1.8, 1.5),
    block(u, 0, 0.95, 2.05),
    block(u - 5, 0, 0.5, 1.8),
    block(-L * 0.34, -3, 3.25, 0.9),
    post(-L * 0.45, 0, 0.15),
  ];
}

function steel(spec: ShipSpec): Solid[] {
  const works = worksOf(spec);
  if (works) {
    const d = spec.deckHeight;
    const { f, s, r } = works.capstan;
    return [
      ...works.blocks.filter((b) => !b.foot).map((b) => block((b.from + b.to) / 2, 0, (b.to - b.from) / 2, b.half + 0.1)),
      // One raised on a deckhouse swings over your head.
      ...spec.turrets.map((t) => post(t.f, t.s ?? 0, t.radius * (t.base > 2.5 ? 0.9 : works.swing))),
      ...spec.secondary.filter((m) => m.y < d + 2.5).map((m) => post(m.f, m.s, m.radius)),
      ...works.boats.filter((b) => b.y < 1.9).map((b) => block(b.f, b.s, b.length / 2, b.length * 0.14)),
      ...works.masts.flatMap((m) => (m.tripod ? PORT_AND_STARBOARD.map((side) => post(m.f - 4, side * 2.4, 0.4)) : [])),
      ...(s ? PORT_AND_STARBOARD : [0]).map((side) => post(f, side * s, r)),
    ];
  }
  const house = spec.house!;
  const out = [
    // Turrets are wedges, and swing their corners round well outside the ring.
    ...spec.turrets.map((t) => post(t.f, 0, t.radius * 1.43)),
    ...spec.secondary.map((m) => post(m.f, m.s, m.radius * 0.8)),
    ...lightGuns(spec).map(({ f, s }) => post(f, s, 1.7)),
    // The deckhouse is drawn a little bigger than the box that stops shells.
    block((house.from + house.to) / 2 - 1.5, 0, (house.to - house.from) / 2 + 3.5, house.half + 1.5),
    block(27, 0, 4.5, 4.5),
    post(-126, 0, 0.45),
  ];
  for (const side of PORT_AND_STARBOARD) {
    for (const f of [30, 13, -34, -52, -84, 84]) out.push(post(f, side * (Math.abs(f) > 80 ? 3 : Math.min(halfWidth(spec, f) - 3, 13)), 1.5));
    // Capstans, floatplanes on their catapults, and the boats between.
    out.push(post(86, side * 2.1, 1.2), block(-108, side * 8.4, 9.2, 4.4), block(-90, side * 3.2, 5.5, 1.5));
  }
  return out;
}

/** The furthest forward and aft you can stand. */
export const ends = ({ length: L, form }: ShipSpec) =>
  ({ timber: [-L / 2 + 0.9, L * 0.455], raft: [-L * 0.44, L * 0.44], steel: [-L / 2 + 1.5, L * 0.465] })[form] as [number, number];

/** How far from the centreline you can stand. Timber sides lean in, and have hammocks or a rail along the top. */
export const rail = (spec: ShipSpec, f: number) => Math.max(0, halfWidth(spec, f) * (spec.form === 'timber' ? 0.92 : 0.97) - (spec.form === 'timber' ? 0.65 : 0.5));

/** Height of the deck above the waterline, along the same straight planks the model has. */
export function deckAt(spec: ShipSpec, f: number) {
  const { length: L, deckHeight: d, form } = spec;
  if (form === 'raft') return d + 0.04;
  const n = form === 'steel' ? 72 : 44;
  const rise = form === 'steel' ? steelSheer : sheer;
  const k = clamp((f / L + 0.5) * n, 0, n - 1e-6);
  const i = Math.floor(k);
  const at = (j: number) => rise(spec, L * (j / n - 0.5));
  return d + at(i) + (at(i + 1) - at(i)) * (k - i);
}

/** How deep a body is in something, and the way out. */
function overlap(o: Solid, f: number, s: number) {
  const [df, ds] = [f - o.f, s - o.s];
  const [qf, qs] = [Math.abs(df) - o.hf, Math.abs(ds) - o.hs];
  const [sf, ss] = [df < 0 ? -1 : 1, ds < 0 ? -1 : 1];
  const reach = o.r + BODY;
  // Right inside a box: out by the nearest side.
  if (!o.r && qf < 0 && qs < 0) return qf > qs ? { depth: reach - qf, f: sf, s: 0 } : { depth: reach - qs, f: 0, s: ss };
  const [nf, ns] = [Math.max(0, qf) * sf, Math.max(0, qs) * ss];
  const dist = Math.hypot(nf, ns);
  return dist ? { depth: reach - dist, f: nf / dist, s: ns / dist } : { depth: reach, f: 0, s: ss };
}

/** Height of your eye above the waterline, standing here. Looks a pace each way, so as to rise over the steps and not through them. */
export function eyeAt(spec: ShipSpec, f: number) {
  let y = 0;
  for (let q = -0.6; q < 0.7; q += 0.3) y = Math.max(y, deckAt(spec, f + q));
  return y + EYE;
}

const beats = new WeakMap<ShipSpec, { f: number; reach: number }>();

/** The captain's beat across the quarterdeck: the line near the rail on which he can get furthest to either side. */
export function beat(spec: ShipSpec) {
  let best = beats.get(spec);
  if (best) return best;
  best = { f: 0, reach: -1 };
  const things = solids(spec);
  for (let k = 0; k <= 30; k++) {
    const f = -0.25 * spec.length + 1 - k * 0.1;
    let reach = -1;
    for (let s = 0; s <= rail(spec, f) && things.every((o) => overlap(o, f, s).depth <= 0 && overlap(o, f, -s).depth <= 0); s += 0.05) reach = s;
    if (reach > best.reach + 0.01) best = { f, reach };
  }
  beats.set(spec, best);
  return best;
}

/** Where you stand to command your ship, looking this far round from the bow. You walk to the rail you look over. */
export function helm(spec: ShipSpec, rel: number) {
  const [n, c] = [Math.sin(rel), Math.cos(rel)];
  const d = spec.deckHeight;
  // On the gallery round the tower. Looking aft, you go out along one wing of the bridge or the other, clear of the funnel.
  if (spec.form === 'steel') {
    const BRIDGE = worksOf(spec)?.bridge ?? YAMATO;
    const out = BRIDGE.gallery - 0.6;
    return { f: BRIDGE.f + Math.max(0, c) * out, s: c > 0 ? n * out : clamp(n * 5, -1, 1) * (out + clamp(-c * 3, 0, 1) * (BRIDGE.wing - 0.4 - out)), y: d + BRIDGE.floor + EYE };
  }
  // On the bridge between the paddle boxes, and out at one end of it to look aft past the funnel.
  if (spec.form === 'timber' && spec.steam) return { f: spec.steam.wheelF, s: (c > 0 ? n : clamp(n * 5, -1, 1)) * (spec.beam / 2 + 1.5), y: steamBridge(spec) + EYE };
  // On the turret's roof.
  if (spec.form === 'raft') return { f: spec.turrets[0].f + c * 1.6, s: n * 1.6, y: d + spec.turrets[0].height + 0.08 + EYE };
  const { f, reach } = beat(spec);
  return { f, s: n * reach, y: eyeAt(spec, f) };
}

export class Walk {
  f = 0;
  s = 0;
  private solids: Solid[];
  private ends: [number, number];
  private paced = 0;
  private gait = 0;

  /** Sets you down near the wheel, or at the foot of the bridge. */
  constructor(private spec: ShipSpec) {
    this.solids = solids(spec);
    this.ends = ends(spec);
    const [f, s] = { timber: [-0.27 * spec.length, 0], raft: [spec.pilotF - 5, 0], steel: [(spec.house?.to ?? 0) + 10, 11] }[spec.form];
    for (let r = 0; r < spec.beam; r += 0.25)
      for (let a = 0; a < 6.28; a += 0.4) {
        const [pf, ps] = [f + Math.cos(a) * r, s + Math.sin(a) * r];
        if (!this.clear(pf, ps)) continue;
        [this.f, this.s] = [pf, ps];
        return;
      }
  }

  /** Is there room to stand here? */
  clear(f: number, s: number) {
    const slack = 1e-6;
    return f >= this.ends[0] - slack && f <= this.ends[1] + slack && Math.abs(s) <= rail(this.spec, f) + slack && this.solids.every((o) => overlap(o, f, s).depth <= slack);
  }

  /** Height of the eye above the waterline. */
  get eye() {
    return eyeAt(this.spec, this.f);
  }

  /** Rise and fall of your head, in metres. */
  get bob() {
    return Math.sin(this.paced * 4) * 0.035 * this.gait;
  }

  /** Walks for dt seconds. `ahead` and `right` are -1 to 1, relative to where you look, which is `facing` round from the bow. */
  step(ahead: number, right: number, facing: number, run: boolean, dt: number) {
    const push = Math.hypot(ahead, right);
    this.gait += ((push ? 1 : 0) - this.gait) * (1 - Math.exp(-dt * 8));
    if (!push) return;
    // Nobody wants to spend a minute and a half walking the length of a battleship.
    const pace = clamp(this.spec.length / 12, 6, 14) * (run ? 1 : 0.42);
    const far = pace * dt;
    const [c, n] = [Math.cos(facing), Math.sin(facing)];
    const [df, ds] = [(ahead * c - right * n) / push, (ahead * n + right * c) / push];
    const from = { f: this.f, s: this.s };
    for (let left = far; left > 1e-9; left -= STRIDE) this.shift(df * Math.min(left, STRIDE), ds * Math.min(left, STRIDE));
    // Long strides at a run.
    this.paced += Math.min(far, Math.hypot(this.f - from.f, this.s - from.s)) / (run ? 1.8 : 1);
  }

  /** One small move, sliding along whatever is in the way. */
  private shift(df: number, ds: number) {
    let [f, s] = [this.f + df, this.s + ds];
    for (let pass = 0; pass < 6; pass++) {
      f = clamp(f, ...this.ends);
      const w = rail(this.spec, f);
      s = clamp(s, -w, w);
      if (this.clear(f, s)) {
        [this.f, this.s] = [f, s];
        return;
      }
      for (const o of this.solids) {
        const hit = overlap(o, f, s);
        if (hit.depth <= 0) continue;
        f += hit.f * hit.depth;
        s += hit.s * hit.depth;
      }
    }
    // Wedged in a corner: stay put.
  }
}
