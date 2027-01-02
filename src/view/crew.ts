import { sideOf } from '../sim/gunnery';
import { clamp, wrap } from '../sim/math';
import { crewFrac, type Gun, type Ship, type Side } from '../sim/ship';
import type { Marks } from '../sim/smallarms';
import { halfWidth, type ShipSpec } from '../sim/specs';
import { lightGuns } from './deck';
import { deckBoats, gunSize, sideAt } from './scale';
import { beat, deckAt, ends, hatches, solids, type Solid } from './walk';
import { worksOf } from './works';

/*
 * What the people on deck are doing, free of Three.js so that it can be tested.
 * Nothing here touches the fight: the sim says how many men are left, who is
 * shooting and when a gun goes off, and the figures act it out. Positions are
 * in the ship's own axes, as for walking: f forward of midships, s to starboard.
 */

/** Room a man needs round him. Less than a visitor is given. */
export const MAN = 0.28;
const CELL = 0.5;
/** Arm's length from the bulwark, for a man loading a musket behind it. */
const ELBOW = 0.24;

export interface Spot {
  f: number;
  s: number;
}

const gap = (o: Solid, f: number, s: number) => Math.hypot(Math.max(0, Math.abs(f - o.f) - o.hf), Math.max(0, Math.abs(s - o.s) - o.hs)) - o.r;

/** Where a ship's people can stand, and how they get about. Ships of a class share one. */
export class Ground {
  private static made = new WeakMap<ShipSpec, Ground>();
  static of(spec: ShipSpec) {
    let g = Ground.made.get(spec);
    if (!g) Ground.made.set(spec, (g = new Ground(spec)));
    return g;
  }

  /** Places along each rail to shoot from. */
  readonly rails: Record<Side, Spot[]>;
  private things: Solid[];
  private ends: [number, number];
  private wide: number;
  private long: number;
  /** 0 = not looked at yet, 1 = clear, 2 = blocked. */
  private cells: Uint8Array;

  private constructor(private spec: ShipSpec) {
    // You can step onto a grating, but nobody stands on one if he can help it.
    this.things = [...solids(spec), ...(spec.form === 'timber' ? hatches(spec).map(({ f, half }) => ({ f, s: 0, r: 0, hf: half, hs: 1.55 })) : [])];
    this.ends = ends(spec);
    this.long = Math.ceil((this.ends[1] - this.ends[0]) / CELL) + 1;
    this.wide = Math.ceil(spec.beam / CELL) + 1;
    this.cells = new Uint8Array(this.long * this.wide);
    const along = (side: Side) => {
      const out: Spot[] = [];
      for (let f = this.ends[0] + 1; f < this.ends[1] - 1; f += 0.9) {
        // The captain keeps his own place at the rail.
        if (spec.form === 'timber' && !spec.steam?.wheelR && Math.abs(f - beat(spec).f) < 1.6) continue;
        const s = side * (this.reach(f) - ELBOW);
        if (Math.abs(s) > 1 && this.clear(f, s)) out.push({ f, s });
      }
      return out;
    };
    this.rails = { [-1]: along(-1), [1]: along(1) } as Record<Side, Spot[]>;
  }

  /** Furthest from the centreline a man can stand. */
  reach(f: number) {
    return Math.max(0, this.spec.form === 'timber' ? halfWidth(this.spec, f) * 0.92 - 0.42 : halfWidth(this.spec, f) * 0.97 - 0.4);
  }

  clear(f: number, s: number, slack = 1e-6) {
    if (f < this.ends[0] - slack || f > this.ends[1] + slack || Math.abs(s) > this.reach(f) + slack) return false;
    return this.things.every((o) => gap(o, f, s) >= MAN - slack);
  }

  /** Nearest place with room to stand. */
  near(f: number, s: number, most = 4): Spot | null {
    for (let r = 0; r < most; r += 0.15) for (let a = 0; a < 6.28; a += r ? 0.5 : 7) if (this.clear(f + Math.cos(a) * r, s + Math.sin(a) * r)) return { f: f + Math.cos(a) * r, s: s + Math.sin(a) * r };
    return null;
  }

  open(a: Spot, b: Spot) {
    const n = Math.ceil(Math.hypot(b.f - a.f, b.s - a.s) / 0.12);
    for (let i = 1; i <= n; i++) if (!this.clear(a.f + ((b.f - a.f) * i) / n, a.s + ((b.s - a.s) * i) / n)) return false;
    return true;
  }

  private at = (k: number): Spot => ({ f: this.ends[0] + ((k / this.wide) | 0) * CELL, s: ((k % this.wide) - (this.wide - 1) / 2) * CELL });
  private free(k: number) {
    if (!this.cells[k]) {
      const p = this.at(k);
      this.cells[k] = this.clear(p.f, p.s) ? 1 : 2;
    }
    return this.cells[k] === 1;
  }
  private enter(p: Spot) {
    const [i, j] = [Math.round((p.f - this.ends[0]) / CELL), Math.round(p.s / CELL + (this.wide - 1) / 2)];
    let best = -1;
    let near = Infinity;
    for (let a = i - 2; a <= i + 2; a++)
      for (let b = j - 2; b <= j + 2; b++) {
        if (a < 0 || b < 0 || a >= this.long || b >= this.wide) continue;
        const k = a * this.wide + b;
        const q = this.at(k);
        const d = Math.hypot(q.f - p.f, q.s - p.s);
        if (d < near && this.free(k) && this.open(p, q)) [best, near] = [k, d];
      }
    return best;
  }

  /** The way from one place to another round whatever is between, as corners to walk to. Null if there is none. */
  path(from: Spot, to: Spot): Spot[] | null {
    if (this.open(from, to)) return [to];
    const [start, goal] = [this.enter(from), this.enter(to)];
    if (start < 0 || goal < 0) return null;
    const end = this.at(goal);
    const cost = new Map([[start, 0]]);
    const back = new Map<number, number>();
    const done = new Set<number>();
    // A binary heap of [estimate, cell].
    const heap: [number, number][] = [[0, start]];
    const push = (e: [number, number]) => {
      let i = heap.push(e) - 1;
      for (let up = (i - 1) >> 1; i && heap[up][0] > heap[i][0]; i = up, up = (i - 1) >> 1) [heap[i], heap[up]] = [heap[up], heap[i]];
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ; ) {
          const l = i * 2 + 1;
          const m = l + 1 < heap.length && heap[l + 1][0] < heap[l][0] ? l + 1 : l;
          if (m >= heap.length || heap[m][0] >= heap[i][0]) break;
          [heap[i], heap[m]] = [heap[m], heap[i]];
          i = m;
        }
      }
      return top[1];
    };
    while (heap.length) {
      const k = pop();
      if (k === goal) break;
      if (done.has(k)) continue;
      done.add(k);
      const [i, j] = [(k / this.wide) | 0, k % this.wide];
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++) {
          if ((!a && !b) || i + a < 0 || i + a >= this.long || j + b < 0 || j + b >= this.wide) continue;
          const q = k + a * this.wide + b;
          if (done.has(q) || !this.free(q)) continue;
          const c = cost.get(k)! + Math.hypot(a, b) * CELL;
          if (c >= (cost.get(q) ?? Infinity) || !this.open(this.at(k), this.at(q))) continue;
          cost.set(q, c);
          back.set(q, k);
          const p = this.at(q);
          push([c + Math.hypot(p.f - end.f, p.s - end.s), q]);
        }
    }
    if (goal !== start && !back.has(goal)) return null;
    const way = [to];
    for (let k: number | undefined = goal; k !== undefined; k = back.get(k)) way.unshift(this.at(k));
    // Cut the corners that can be cut.
    const out: Spot[] = [];
    let here = from;
    for (let i = 0; i < way.length; ) {
      let j = way.length - 1;
      while (j > i && !this.open(here, way[j])) j--;
      out.push((here = way[j]));
      i = j + 1;
    }
    return out;
  }
}

export type Act =
  | 'still' | 'walk'
  /** Small arms. */
  | 'ready' | 'fire' | 'load'
  /** At the great guns. */
  | 'stand-by' | 'clear' | 'ram' | 'haul'
  | 'boats'
  /** Knocked down but alive, killed, going over the side, and no longer on deck. */
  | 'down' | 'dead' | 'leap' | 'below' | 'gone';

type Role = 'gun' | 'arms' | 'hand';

export interface Man extends Spot {
  role: Role;
  /** Which way he faces, round from the bow, clockwise. */
  face: number;
  act: Act;
  /** Seconds he has been at it, and how long it lasts where that varies. */
  t: number;
  last: number;
  /** Extra height, for the man on a turret's roof and anyone in mid-air. */
  up: number;
  roof: boolean;
  home: Spot & { face: number };
  /** Where he has been sent, and the corners still to walk round. */
  post: (Spot & { face: number; key: string }) | null;
  way: Spot[] | null;
  /** The gun he serves, and which of its places is his. */
  gun: number;
  place: number;
  armed: boolean;
  /** Fell on his back, or his face. */
  supine: boolean;
  /** How far he has walked, and how quick he is about things. */
  paced: number;
  quick: number;
  think: number;
  /** Not where he should be, so he has to find his way there. */
  astray: boolean;
  /** Still to be thrown, or to step back. */
  slid: Spot;
}

/** A muzzle flash to draw. */
export interface Muzzle extends Spot {
  y: number;
  face: number;
}

const onDeck = (m: Man) => m.act !== 'dead' && m.act !== 'gone' && m.act !== 'leap' && m.act !== 'below';
const alive = (m: Man) => m.act !== 'dead' && m.act !== 'gone' && m.act !== 'leap';
const turnTo = (from: Spot, to: Spot) => Math.atan2(to.s - from.s, to.f - from.f);

/** Seconds from one shot to the next, as seen on deck. */
const LOADING: Record<string, number> = { matchlock: 13, musket: 8, 'rifle-musket': 8, rifle: 0.9, 'machine gun': 0.25 };
const RUN = 3.1;
const SEARCHES = 3;
/** How much room he gives you. */
const ROOM = 1;

export class Hands {
  readonly men: Man[];
  readonly ground: Ground;
  /** Somebody walking about among them. */
  you: Spot | null = null;
  /** Where you were last, and which way you are going, if at all. */
  private was: Spot | null = null;
  private going: Spot = { f: 0, s: 0 };
  private served: Gun[];
  private timers: number[];
  private firedAt: number[];
  private side: Side = 1;
  private clock = 0;
  private hurt: (Spot & { at: number }) | null = null;
  private searches = 0;
  private loading = 8;

  /** Spots are as `crewSpots` gives them: x, y, z and turn. */
  constructor(
    private ship: Ship,
    spots: [number, number, number, number][],
  ) {
    const { spec } = ship;
    this.ground = Ground.of(spec);
    this.men = spots.map(([x, y, z, turn], i) => {
      const roof = y > deckAt(spec, -z) + 1;
      const p = roof ? { f: -z, s: x } : (this.ground.near(-z, x) ?? { f: -z, s: x });
      return {
        ...p, role: 'hand', face: -turn, act: 'still', t: 0, last: 0, up: roof ? y - deckAt(spec, -z) : 0, roof, home: { ...p, face: -turn }, post: null, way: null,
        gun: -1, place: 0, armed: false, supine: i % 2 === 0, paced: i, quick: 0.85 + ((i * 7) % 10) / 33, think: (i % 12) / 30, astray: false, slid: { f: 0, s: 0 },
      };
    });
    // Guns in the open, which need men you can see.
    this.served = ship.guns[1].filter((g) => g.mount < 0 && (g.pivot || g.y > spec.deckHeight));
    this.timers = this.served.map(() => 0);
    this.firedAt = this.served.map(() => -99);
    let most = spec.form === 'timber' ? Math.floor(this.men.length * 0.42) : 0;
    const free = new Set(this.men.filter((m) => !m.roof));
    for (let place = 0; place < 4; place++)
      for (let g = 0; g < this.served.length && most > 0; g++) {
        const at = this.station(g, place, 1);
        if (!at) continue;
        let best: Man | null = null;
        for (const m of free) if (!best || Math.hypot(m.f - at.f, m.s - at.s) < Math.hypot(best.f - at.f, best.s - at.s)) best = m;
        if (!best) break;
        free.delete(best);
        Object.assign(best, { role: 'gun', gun: g, place, ...at, home: at });
        most--;
      }
    // Most of the rest take a musket. A few stay with the ropes. Steel ships keep their men to their posts.
    const share = { timber: 0.72, steel: 0.3, raft: 0 }[spec.form];
    // Shared out side by side, so that neither rail goes short.
    for (const side of [-1, 1])
      [...free].filter((m) => (m.home.s >= 0 ? 1 : -1) === side).forEach((m, i) => {
        if ((i * 0.618) % 1 < share) m.role = 'arms';
      });
  }

  /** Where the men of a gun stand, when it is fought on this side. */
  private station(g: number, place: number, side: Side): (Spot & { face: number }) | null {
    const { spec } = this.ship;
    const gun = this.served[g];
    const deck = spec.decks[gun.deck];
    let at: Spot;
    let look: Spot;
    if (gun.pivot) {
      const a = [2.6, -2.6, 1.75, -1.75][place];
      at = { f: gun.f + Math.sin(a) * 2.5, s: side * Math.cos(a) * 2.5 };
      look = { f: gun.f, s: side * 0.6 };
    } else {
      const { length, breech } = gunSize(deck);
      const edge = sideAt(spec, gun.f, gun.y);
      const beside = breech + 0.26 + MAN + 0.04;
      // The captain of the gun, clear of the recoil; then one by the muzzle and one at each tackle.
      const [df, back] = [[0, 0.67 * length + 1.55], [beside, 0.55], [-beside, length * 0.45], [beside, length * 0.62]][place];
      at = { f: gun.f + df, s: side * (edge - Math.max(back, edge - this.ground.reach(gun.f))) };
      look = { f: gun.f, s: side * (place ? edge - length * 0.3 : edge) };
    }
    if (!this.ground.clear(at.f, at.s)) return null;
    // Nobody stands where the captain walks from side to side.
    if (spec.form === 'timber' && !spec.steam?.wheelR && Math.abs(at.f - beat(spec).f) < 1.1) return null;
    return { ...at, face: turnTo(at, look) };
  }

  /** Everyone goes at once to where he would be by now, and the lost are gone without a show. For a ship nobody was watching. */
  settle(marks: Marks | null) {
    let changed = false;
    if (this.ship.spec.form === 'raft') {
      const act = marks?.[1] || marks?.[-1] ? 'below' : 'still';
      for (const m of this.men)
        if (m.act !== 'gone' && m.act !== 'dead' && (m.act === 'below') !== (act === 'below')) {
          m.act = act;
          changed = true;
        }
    }
    for (let n = this.surplus(); n > 0; n--) {
      const left = this.men.filter(alive);
      if (!left.length) break;
      left[(Math.random() * left.length) | 0].act = 'gone';
      changed = true;
    }
    return changed;
  }

  /** Figures on deck beyond what her crew runs to now. */
  private surplus() {
    const { ship } = this;
    const want = ship.blownUp || ship.status === 'sunk' ? 0 : Math.ceil(this.men.length * crewFrac(ship) * clamp(1.1 - (ship.death?.progress ?? 0) * 1.9, 0, 1));
    return this.men.filter(alive).length - want;
  }

  /** Something has struck her here, this high above the deck, and big enough to knock people down this far off. */
  blow(f: number, s: number, high: number, size: number) {
    this.hurt = { f, s, at: this.clock };
    for (const m of this.men) {
      if (!onDeck(m) || m.act === 'down' || m.roof) continue;
      const d = Math.hypot(m.f - f, m.s - s, high);
      if (d > size) continue;
      const a = Math.atan2(m.s - s, m.f - f) + (Math.random() - 0.5);
      const far = 1.6 * (1 - d / size) + 0.2;
      this.drop(m, 'down', a, far);
      m.last = 2.5 + Math.random() * 4;
    }
  }

  /** Men at this rail let fly. Returns the muzzles to draw smoke at. */
  volley(side: Side, rounds: number, weapon: string, foe: Spot, watched: boolean): Muzzle[] {
    this.loading = LOADING[weapon] ?? 8;
    const { spec } = this.ship;
    const out: Muzzle[] = [];
    const most = Math.min(rounds, weapon === 'machine gun' ? 3 : 7);
    if (weapon === 'machine gun') {
      // The light guns in their tubs along the deck edge do most of it.
      const tubs = lightGuns(spec).filter((g) => Math.sign(g.s) === side);
      for (let i = 0; i < 3 && tubs.length; i++) {
        const g = tubs[(Math.random() * tubs.length) | 0];
        out.push({ f: g.f, s: g.s + side * 1.9, y: deckAt(spec, g.f) + 2.3, face: this.aim(g, foe, side) });
      }
    }
    if (!watched) {
      const rail = this.ground.rails[side];
      for (let i = 0; i < most && rail.length; i++) {
        const p = rail[(Math.random() * rail.length) | 0];
        out.push({ f: p.f, s: p.s + side * 1.2, y: deckAt(spec, p.f) + 1.5, face: this.aim(p, foe, side) });
      }
      return out;
    }
    const set = this.men.filter((m) => m.act === 'ready' && m.armed && m.t > 0.1 && Math.sign(m.s) === side);
    for (let i = 0; i < most && set.length; i++) {
      const [m] = set.splice((Math.random() * set.length) | 0, 1);
      m.face = this.aim(m, foe, side);
      this.start(m, 'fire');
      const kneel = this.kneels(m) ? 0.45 : 0;
      out.push({ f: m.f + Math.cos(m.face) * 1.35, s: m.s + Math.sin(m.face) * 1.35, y: deckAt(spec, m.f) + 1.5 - kneel, face: m.face });
    }
    return out;
  }

  /** Behind a bulwark you have to stand up to shoot. At an open rail half of them kneel. */
  kneels(m: Man) {
    return this.ship.spec.form !== 'timber' && m.supine;
  }

  /** Out over the rail, more or less at her. */
  private aim(from: Spot, foe: Spot, side: Side) {
    const out = (side * Math.PI) / 2;
    return out + clamp(wrap(turnTo(from, foe) - out), -0.9, 0.9);
  }

  private start(m: Man, act: Act) {
    if (m.act === act) return;
    m.act = act;
    m.t = 0;
  }

  /** Puts a man on his back or his face, in whichever direction there's room to lie. */
  private drop(m: Man, act: 'down' | 'dead', a: number, slide: number) {
    this.start(m, act);
    m.t = 0;
    m.way = null;
    m.astray = false;
    m.slid = { f: 0, s: 0 };
    for (let far = slide; far > 0.1; far -= 0.3) {
      const p = { f: Math.cos(a) * far, s: Math.sin(a) * far };
      if (!this.ground.open(m, { f: m.f + p.f, s: m.s + p.s })) continue;
      m.slid = p;
      break;
    }
    const end = { f: m.f + m.slid.f, s: m.s + m.slid.s };
    let best = { face: m.face, room: -1 };
    for (let i = 0; i < 8; i++) {
      // His head goes the way he was thrown, if it can.
      const way = a + ((i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI) / 4;
      let room = 0;
      while (room < 1.5 && this.ground.clear(end.f + Math.cos(way) * (room + 0.3), end.s + Math.sin(way) * (room + 0.3), 0.15)) room += 0.3;
      if (room > best.room + 0.01) best = { face: way + (m.supine ? Math.PI : 0), room };
    }
    m.face = best.face;
  }

  private fall() {
    const left = this.men.filter((m) => alive(m) && m.act !== 'below');
    if (!left.length) {
      const m = this.men.find(alive);
      if (m) m.act = 'gone';
      return;
    }
    const near = this.hurt && this.clock - this.hurt.at < 0.6 ? this.hurt : null;
    let m = left[(Math.random() * left.length) | 0];
    if (near) for (const q of left) if (Math.hypot(q.f - near.f, q.s - near.s) < Math.hypot(m.f - near.f, m.s - near.s)) m = q;
    if (m.roof) m.act = 'gone';
    else if (m.act === 'down') this.start(m, 'dead'), (m.t = 1);
    else this.drop(m, 'dead', near ? Math.atan2(m.s - near.s, m.f - near.f) : m.armed ? m.face + Math.PI : Math.random() * 6.3, near ? 0.7 : 0.25);
    m.last = 50 + Math.random() * 40;
  }

  update(dt: number, marks: Marks | null, foes: Record<Side, Spot | null>) {
    if (dt <= 0) return;
    const { ship } = this;
    this.clock += dt;
    this.searches = SEARCHES;
    const { you, was } = this;
    const moved = you && was ? Math.hypot(you.f - was.f, you.s - was.s) : 0;
    this.going = moved > 0.2 * dt ? { f: (you!.f - was!.f) / moved, s: (you!.s - was!.s) / moved } : { f: 0, s: 0 };
    this.was = you && { f: you.f, s: you.s };
    const going = ship.death;
    // The ones she loses fall where they are. The ones who leave a sinking ship go over the side.
    const over = this.surplus();
    if (ship.blownUp || ship.status === 'sunk') {
      if (over > 0) for (const m of this.men) if (alive(m)) m.act = 'gone';
    } else if (!going) for (let n = Math.min(over, 40); n > 0; n--) this.fall();
    else this.leave(over, going.progress);

    const want = sideOf(ship, ship.cmd.aim);
    if (ship.status === 'fighting' && !ship.cmd.stow) this.side = want;
    // Before the guns are laid, they man the side she is on.
    else if (marks && !marks[this.side] && marks[-this.side as Side]) this.side = -this.side as Side;
    this.served.forEach((g, i) => {
      // A pivot gun is one gun with a place in both batteries.
      const now = Math.max(this.gunOn(i).timer, g.pivot ? ship.guns[-this.side as Side][ship.guns[1].indexOf(g)].timer : 0);
      if (now > this.timers[i] + 1) this.firedAt[i] = this.clock;
      this.timers[i] = now;
    });
    for (const m of this.men) this.live(m, dt, marks, foes);
  }

  private gunOn(i: number) {
    return this.ship.guns[this.side][this.ship.guns[1].indexOf(this.served[i])];
  }

  /** Those who have gone to the side jump as their turn comes. */
  private leave(n: number, progress: number) {
    if (progress > 0.59) {
      for (const m of this.men) if (onDeck(m)) m.act = 'gone';
      return;
    }
    if (n <= 0) return;
    for (const m of this.men) {
      if (n <= 0) return;
      if (!onDeck(m) || m.act === 'down' || m.way || Math.abs(m.s) < this.ground.reach(m.f) - 0.3) continue;
      m.face = (Math.sign(m.s) * Math.PI) / 2;
      this.start(m, 'leap');
      n--;
    }
  }

  private live(m: Man, dt: number, marks: Marks | null, foes: Record<Side, Spot | null>) {
    m.t += dt;
    if (m.act === 'gone') return;
    if (m.act === 'dead') {
      this.slide(m, dt);
      // Carried below.
      if (m.t > m.last) m.act = 'gone';
      return;
    }
    if (m.act === 'leap') {
      m.f += Math.cos(m.face) * 2.6 * dt;
      m.s += Math.sin(m.face) * 2.6 * dt;
      m.up = 5.5 * m.t - 6 * m.t * m.t;
      if (m.up < -this.ship.spec.deckHeight - 2) m.act = 'gone';
      return;
    }
    if (m.act === 'down') {
      this.slide(m, dt);
      if (m.t > m.last) {
        this.start(m, 'still');
        m.post = null;
      }
      return;
    }
    m.think -= dt;
    if (m.think <= 0) {
      m.think = 0.4;
      this.decide(m, marks);
    }
    if (m.act === 'below') return;
    if (this.sidestep(m, dt)) return;
    if (m.way) return this.walk(m, dt);
    this.work(m, foes, dt);
  }

  private slide(m: Man, dt: number) {
    const k = Math.min(1, dt * 5);
    m.f += m.slid.f * k;
    m.s += m.slid.s * k;
    m.slid = { f: m.slid.f * (1 - k), s: m.slid.s * (1 - k) };
  }

  /** Where he ought to be. */
  private decide(m: Man, marks: Marks | null) {
    const { ship } = this;
    const { spec } = ship;
    const d = ship.death;
    const both = marks && (marks[1] || marks[-1]);
    const send = (key: string, find: () => (Spot & { face: number }) | null) => {
      if (m.post?.key === key) return;
      const at = find();
      m.post = at ? { ...at, key } : { f: m.f, s: m.s, face: m.face, key };
      m.way = null;
      m.astray = true;
    };
    if (spec.form === 'raft' && both) {
      // Nobody stands about on a monitor's deck in action.
      if (m.act === 'below') return;
      if (m.roof) return this.start(m, 'below');
      const hatch = [0.2, 0.13, -0.14].map((k) => ({ f: k * spec.length, s: 2.4 })).sort((a, b) => Math.hypot(a.f - m.f, a.s - m.s) - Math.hypot(b.f - m.f, b.s - m.s))[0];
      send('hatch', () => ({ ...hatch, face: 0 }));
      if (m.post && Math.hypot(m.f - m.post.f, m.s - m.post.s) < 0.1) this.start(m, 'below');
      return;
    }
    if (m.act === 'below') this.start(m, 'still');
    m.armed = false;
    if (m.roof) return;
    if (d) {
      const high = Math.abs(d.list) > 0.08 ? (-Math.sign(d.list) as Side) : ((Math.sign(m.s) || 1) as Side);
      if (d.progress < 0.24 && m.place % 2 === 0 && m.role !== 'arms') return send('boats', () => this.boat(m));
      return send(`side${high}`, () => {
        const f = clamp(m.home.f * 0.5 - Math.sign(d.trim) * spec.length * 0.16, -0.4 * spec.length, 0.4 * spec.length);
        return this.berth(m, high, f);
      });
    }
    if (m.role === 'gun') {
      if (this.gunOn(m.gun).alive) return send(`gun${this.side}`, () => this.station(m.gun, m.place, this.side) ?? null);
      m.role = 'arms';
    }
    if (m.role === 'arms' && both) {
      const near: Side = m.home.s >= 0 ? 1 : -1;
      const side: Side = marks[near] ? near : (-near as Side);
      // It's a long way round a battleship's upperworks.
      if (side === near || spec.form === 'timber') {
        send(`rail${side}`, () => this.berth(m, side, m.home.f) ?? m.home);
        // No room at the rail: he waits his turn.
        m.armed = m.post !== null && this.ground.reach(m.post.f) - Math.abs(m.post.s) < ELBOW + 0.05;
        return;
      }
    }
    send('home', () => m.home);
  }

  /** The nearest place at this rail that nobody has taken. */
  private berth(m: Man, side: Side, f: number) {
    const taken = this.men.filter((q) => q !== m && onDeck(q) && q.post).map((q) => q.post!);
    let best: Spot | null = null;
    for (const p of this.ground.rails[side]) {
      if (best && Math.abs(p.f - f) >= Math.abs(best.f - f)) continue;
      if (taken.every((q) => Math.hypot(q.f - p.f, q.s - p.s) > 0.7)) best = p;
    }
    return best && { ...best, face: (side * Math.PI) / 2 };
  }

  private boat(m: Man): (Spot & { face: number }) | null {
    const { spec } = this.ship;
    const near: Side = m.s >= 0 ? 1 : -1;
    const works = worksOf(spec);
    let look: Spot;
    let at: Spot;
    if (spec.form === 'timber' && !spec.steam) {
      const [a, b] = deckBoats(spec);
      look = { f: spec.length * 0.13 + (((m.paced * 0.37) % 1) - 0.5) * b.length, s: near < 0 ? a.s : b.s };
      at = { f: look.f, s: near < 0 ? a.s - a.beam / 2 - 0.6 : b.s + b.beam / 2 + 0.6 };
    } else {
      const f = spec.steam && spec.form === 'timber' ? -0.28 * spec.length : (works?.boats[0]?.f ?? -0.1 * spec.length);
      at = { f: f + (((m.paced * 0.37) % 1) - 0.5) * 8, s: near * 99 };
      at.s = near * this.ground.reach(at.f);
      look = { f: at.f, s: near * 99 };
    }
    const spot = this.ground.near(at.f, at.s, 2);
    return spot && { ...spot, face: turnTo(spot, look) };
  }

  /** Out of the way of whoever is walking by. True while it takes up his time. */
  private sidestep(m: Man, dt: number) {
    const { you, going } = this;
    if (!you || m.roof) return false;
    const [df, ds] = [m.f - you.f, m.s - you.s];
    const d = Math.hypot(df, ds);
    const ahead = df * going.f + ds * going.s;
    const aside = ds * going.f - df * going.s;
    const coming = (going.f || going.s) && ahead > -0.3 && ahead < 2.4 && Math.abs(aside) < ROOM;
    if (!coming && d > ROOM) return m.astray && d < 1.5 && !m.way;
    const goals: Spot[] = [];
    if (coming) {
      // Off your line to whichever side he is nearer, or across it if he'd have to go through the bulwark.
      const near = aside < 0 ? -1 : 1;
      for (const side of [near, -near]) for (const far of [ROOM, ROOM * 0.75]) goals.push({ f: m.f - going.s * (side * far - aside), s: m.s + going.f * (side * far - aside) });
    }
    const away = d > 0.01 ? Math.atan2(ds, df) : 0;
    for (const turn of [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, 2.6]) goals.push({ f: you.f + Math.cos(away + turn) * (ROOM + 0.05), s: you.s + Math.sin(away + turn) * (ROOM + 0.05) });
    const to = goals.find((g) => this.ground.open(m, g));
    if (to) {
      const far = Math.hypot(to.f - m.f, to.s - m.s);
      const k = Math.min(1, (5 * dt) / Math.max(1e-6, far));
      m.f += (to.f - m.f) * k;
      m.s += (to.s - m.s) * k;
    }
    m.astray = true;
    m.way = null;
    this.start(m, 'still');
    return true;
  }

  private walk(m: Man, dt: number) {
    this.start(m, 'walk');
    const busy = !!this.ship.death || m.armed || m.role === 'gun';
    let far = (busy ? RUN : 1.3) * m.quick * dt;
    while (far > 0 && m.way?.length) {
      const to = m.way[0];
      const d = Math.hypot(to.f - m.f, to.s - m.s);
      if (d > 0.02) m.face += wrap(turnTo(m, to) - m.face) * Math.min(1, dt * 12);
      if (d > far) {
        m.f += ((to.f - m.f) / d) * far;
        m.s += ((to.s - m.s) / d) * far;
        m.paced += far;
        return;
      }
      m.f = to.f;
      m.s = to.s;
      m.paced += d;
      far -= d;
      m.way.shift();
    }
    m.way = null;
    this.start(m, 'still');
  }

  private work(m: Man, foes: Record<Side, Spot | null>, dt: number) {
    const post = m.post;
    if (post && m.astray) {
      if (Math.hypot(m.f - post.f, m.s - post.s) < 0.05) m.astray = false;
      else {
        if (this.searches <= 0) return;
        this.searches--;
        m.way = this.ground.path(m, post);
        m.astray = false;
        // No way through: he makes do with where he is.
        if (!m.way) [post.f, post.s] = [m.f, m.s];
        return;
      }
    }
    if (!post) return;
    let face = post.face;
    if (m.armed) {
      const side: Side = m.s >= 0 ? 1 : -1;
      const foe = foes[side];
      if (foe) face = this.aim(m, foe, side);
      if (m.act === 'fire') {
        if (m.t > 0.45) this.start(m, 'load');
      } else if (m.act === 'load') {
        if (m.t > this.loading * m.quick) this.start(m, 'ready');
      } else this.start(m, 'ready');
    } else if (m.role === 'gun' && !this.ship.death && this.ship.status === 'fighting') {
      const left = this.timers[m.gun] / this.ship.spec.reload;
      const since = this.clock - this.firedAt[m.gun];
      if (since < 1.1) {
        if (m.act !== 'clear') {
          // Back from the recoil, if there's room behind him.
          const back = { f: -Math.cos(m.face) * 0.45, s: -Math.sin(m.face) * 0.45 };
          m.slid = this.ground.open(m, { f: m.f + back.f, s: m.s + back.s }) ? back : { f: 0, s: 0 };
          this.start(m, 'clear');
        }
        this.slide(m, dt);
        return;
      }
      if (m.act === 'clear' && Math.hypot(m.f - post.f, m.s - post.s) > 0.05) m.astray = true;
      if (left > 0.3) this.start(m, m.place === 1 ? 'ram' : 'stand-by');
      else if (left > 0) this.start(m, 'haul');
      else this.start(m, 'stand-by');
    } else this.start(m, post.key === 'boats' ? 'boats' : 'still');
    m.face += wrap(face - m.face) * Math.min(1, dt * 6);
  }
}
