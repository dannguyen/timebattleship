import { clamp } from '../sim/math';
import { halfWidth, type ShipSpec } from '../sim/specs';
import { lightGuns, sheer, steelSheer } from './deck';

/* Walking about your own ship. Positions are in her own axes: f forward of midships, s to starboard, in metres. */

/** Just enough to see over the hammocks stowed along the waist. */
export const EYE = 1.8;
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
    // The rails round a mast's foot are buried where the deck is raised.
    ...spec.masts.map((m) => post(m.f, 0, sheer(spec, m.f) > 1.2 ? 0.75 : 1.4)),
    // Belfry, galley chimney, capstan, wheel, binnacle and skylight.
    block(L * 0.325, 0, 0.5, 1),
    block(L * 0.255, 1.1, 0.7, 0.45),
    post(-L * 0.19, 0, 0.9),
    block(-L * 0.34 + 0.3, 0, 0.2, 1),
    block(-L * 0.36, 0, 0.2, 0.45),
    block(-L * 0.34 + 1.9, 0, 0.25, 0.35),
    block(-L * 0.43, 0, 1.2, 1.1),
  ];
  for (const k of spec.decks)
    for (let i = 0; i < k.guns; i++) {
      const f = L * (k.from + ((k.to - k.from) * i) / Math.max(1, k.guns - 1));
      if (k.pivot) out.push(post(f, 0, 2.1));
      else if (k.y > d) for (const side of PORT_AND_STARBOARD) out.push(block(f, side * (halfWidth(spec, f) - 1.1), 0.55, 1.1));
    }
  if (steam) {
    const u = steam.funnelF;
    out.push(post(u, 0, 1.5), post(u - 1.7, 0, 0.3), block(steam.wheelF - 5.5, 0, 2, 1.3));
    for (const side of PORT_AND_STARBOARD) out.push(post(u + 3.1, side * 2.6, 0.62));
  } else out.push(block(L * 0.13, -0.12, L * 0.08, 2.43)); // the boats on their chocks
  // The rail at the break of the quarterdeck, open at each side.
  out.push(block(-L * 0.215, 0, 0.1, quarterRail(spec)));
  return out;
}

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

  /** Height of the eye above the waterline. Looks a pace each way, so as to rise over the steps and not through them. */
  get eye() {
    let y = 0;
    for (let q = -0.6; q < 0.7; q += 0.3) y = Math.max(y, deckAt(this.spec, this.f + q));
    return y + EYE;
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
