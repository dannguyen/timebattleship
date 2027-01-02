import { DEG, bearing, clamp, forward, starboard, wrap } from './math';
import { inIrons, noGo, sailShip, steamPower, stoppingTau, targetSpeed, turnAuthority, windAngle, type Ship, type Side, type Wind } from './ship';
import { TUNING } from './config';

export interface Point {
  x: number;
  z: number;
}

/** How far off the edge of the no-go zone she is sailed when working to windward. The wind shifts about. */
const FULL = 8 * DEG;
/** Bearing away for speed before a tack: how far off the wind, and for how many seconds. */
const REACH = 88 * DEG;
const RUN_UP = 22;

/** She can raise steam, even if the engine is stopped just now, so the wind needn't come into it. */
const steams = (s: Ship) => steamPower(s) > 0.3;

/**
 * Takes her where she's told with nobody at the keys. It only issues helm and sail
 * orders, so she handles exactly as she would for you: she beats to windward in legs,
 * goes about if she has the way on for it and wears round if not, and keeps clear of
 * other ships.
 */
export class Pilot {
  /** Marks still to pass, in order. */
  marks: Point[] = [];
  /** The heading to finish on and then hold. Without one she stops at the last mark. */
  heading: number | null = null;
  /** What the crew are about, for the display. */
  doing: 'sailing' | 'beating' | 'tacking' | 'wearing' | 'stopping' | 'holding' | 'lying' | 'arrived' = 'sailing';
  /** The side to show `foe`: hove to at the last mark, or under way if there is none. Overrules `heading`. */
  engage: Side | 0 = 0;
  foe: Ship | null = null;
  /** The heading ordered is too near the wind, so she's as close to it as she'll lie. If engaging, her guns won't bear. */
  pinched = false;

  /** Which side the wind is over on this leg to windward, or 0 when she can lay the mark. */
  private leg: Side | 0 = 0;
  private legFrom: Point = { x: 0, z: 0 };
  /** Way round of a turn too big to change your mind about. */
  private round: Side | 0 = 0;
  private sailBefore: number | null = null;
  /** Seconds spent bearing away for speed before a tack. */
  private runUp = 0;
  private judgeIn = 0;
  private dodge = 0;
  /** Making just enough way to turn, while hove to. */
  private creeping = false;
  /** Distance to keep when engaging under way: what it was when the order was given. */
  private range = 0;
  /** Coming round to start the run in to the mark: which way, and how long a run she needs. */
  private swing: { side: Side; run: number; since: number } | null = null;
  private linedUp = false;
  private lookIn = 0;

  constructor(marks: Point[], heading: number | null) {
    this.marks = marks.map((m) => ({ ...m }));
    this.heading = heading;
  }

  copy(): Pilot {
    return Object.assign(new Pilot(this.marks, this.heading), { leg: this.leg, legFrom: this.legFrom, round: this.round, sailBefore: this.sailBefore, runUp: this.runUp, doing: this.doing, engage: this.engage, foe: this.foe, creeping: this.creeping, range: this.range, swing: this.swing && { ...this.swing }, linedUp: this.linedUp });
  }

  step(s: Ship, wind: Wind, others: readonly Ship[], dt: number) {
    if (this.doing === 'arrived') {
      s.cmd.helm = 0;
      return;
    }
    const radius = Math.max(15, Math.abs(s.speed) / Math.max(0.005, turnAuthority(s, s.speed)));
    s.cmd.astern = false;
    if (this.doing === 'lying') return this.lie(s, wind, dt);
    this.passMarks(s, radius);
    const mark = this.marks[0];
    let want: number;
    let run = Infinity;
    this.pinched = false;

    if (!mark) {
      want = this.heading ?? s.heading;
      this.doing = 'holding';
      if (this.engage && this.foe) {
        // Edge in or out a little to keep the distance, but never so far that the guns come off her.
        const d = Math.hypot(this.foe.x - s.x, this.foe.z - s.z);
        this.range ||= d;
        want = wrap(this.facing(s) + this.engage * clamp((d - this.range) / this.range, -1, 1) * 22 * DEG);
      }
      want = this.lay(s, wind, want);
    } else {
      const last = this.marks.length === 1;
      const final = this.engage && this.foe ? this.lay(s, wind, this.facing(mark)) : this.heading;
      let at = last && final !== null ? this.approach(s, mark, final, radius) : mark;
      run = Math.hypot(mark.x - s.x, mark.z - s.z);
      want = bearing(at.x - s.x, at.z - s.z);
      this.doing = 'sailing';
      if (last && this.engage && this.foe && run < s.spec.length * 1.5 && Math.abs(s.speed) < 2) {
        // Already there: she only has to turn.
        this.doing = 'lying';
        return;
      }
      const swinging = last && this.engage && this.foe && !this.linedUp && this.comeRound(s, wind, mark, final!, dt);
      if (swinging) ({ at, want } = swinging);
      if (!steams(s)) want = this.beat(s, wind, want, at);
      if (last && !swinging && (this.engage || this.heading === null)) {
        if (this.stop(s, run)) return;
        // Nearly there with the way coming off her: round up to show the side asked for.
        if (this.engage && this.sailBefore !== null && run < Math.max(35, s.spec.length * 0.8)) {
          this.doing = 'lying';
          return;
        }
      }
      // A mark inside her turning circle can't be reached by turning harder. Stand on for room.
      const side = Math.sign(wrap(want - s.heading)) || 1;
      const stb = starboard(s.heading);
      const inside = Math.hypot(s.x + stb.x * side * radius - at.x, s.z + stb.z * side * radius - at.z) < radius * 0.92;
      if (!swinging && this.leg === 0 && inside && run < radius * 2.2) want = s.heading;
    }

    this.lookIn -= dt;
    if (this.lookIn <= 0) {
      this.lookIn = 0.5;
      this.dodge = this.clear(s, wind, others, want, run);
    }
    this.steer(s, wind, wrap(want + this.dodge), dt);
  }

  /**
   * Sails round a circle that leaves her on the final heading with just enough room to
   * lose her way by the mark. Null once she's round, or if she was never off the line.
   */
  private comeRound(s: Ship, wind: Wind, mark: Point, final: number, dt: number): { at: Point; want: number } | null {
    const f = forward(final);
    const o = starboard(final);
    const toMark = Math.abs(wrap(bearing(mark.x - s.x, mark.z - s.z) - final));
    const radius = Math.max(25, (s.spec.maxSpeed * 0.62) / Math.max(0.005, turnAuthority(s, s.spec.maxSpeed))) * 1.2;
    const circle = (side: Side, run: number) => {
      const [x, z] = [mark.x - f.x * run + o.x * side * radius, mark.z - f.z * run + o.z * side * radius];
      const d = Math.max(1, Math.hypot(x - s.x, z - s.z));
      const to = bearing(x - s.x, z - s.z);
      // Outside it, make for the edge; inside, ease out to it.
      const want = d > radius ? to - side * Math.asin(radius / d) : to + Math.PI + side * (Math.PI / 2 - clamp((radius - d) / radius, 0, 1));
      return { x, z, d, want: wrap(want) };
    };
    if (!this.swing) {
      const slow = stoppingTau(s, true) > 30;
      const steady = Math.abs(targetSpeed({ ...s, engine: Math.min(s.engine, 0.5) || 0.5 }, final, slow ? 0.4 : 0.72, wind));
      // She's still shedding speed when she comes out of the turn.
      const way = slow ? Math.max(steady, Math.abs(s.speed) * 0.75) : Math.min(Math.abs(s.speed), steady) || 4;
      const run = way * stoppingTau(s, true) * 0.95 + s.spec.length * 0.5;
      if (toMark < 50 * DEG && Math.hypot(mark.x - s.x, mark.z - s.z) > run * 0.8) {
        this.linedUp = true;
        return null;
      }
      const cost = (side: Side) => {
        const c = circle(side, run);
        const arc = (wrap(final - c.want) * side + Math.PI * 2) % (Math.PI * 2);
        const windward = (wrap(wind.from - c.want) * side + Math.PI * 2) % (Math.PI * 2);
        return c.d + arc * radius + (!steams(s) && windward < arc ? 1500 : 0);
      };
      this.swing = { side: cost(1) <= cost(-1) ? 1 : -1, run, since: 0 };
      // A heavy ship carries her way for half a mile, so she comes in slowly.
      if (slow && s.cmd.sail > 1) s.cmd.sail = 1;
    }
    this.swing.since += dt;
    const c = circle(this.swing.side, this.swing.run);
    if ((Math.abs(wrap(final - s.heading)) < 25 * DEG && toMark < 50 * DEG) || this.swing.since > 600) {
      this.linedUp = true;
      return null;
    }
    return { at: { x: mark.x - f.x * this.swing.run, z: mark.z - f.z * this.swing.run }, want: c.want };
  }

  /** The heading that puts her engaged side square to the enemy, from a given spot. */
  facing(from: Point): number {
    return this.foe ? wrap(bearing(this.foe.x - from.x, this.foe.z - from.z) - (this.engage * Math.PI) / 2) : 0;
  }

  /** The nearest heading to this one that she can sail. */
  private lay(s: Ship, wind: Wind, want: number): number {
    const off = windAngle(want, wind);
    if (steams(s) || Math.abs(off) >= noGo(s.spec) + 4 * DEG) {
      this.pinched = false;
      return want;
    }
    // Keep to the side she's already on, unless the order is clearly for the other.
    const side = Math.abs(off) > 12 * DEG ? Math.sign(off) : Math.sign(windAngle(s.heading, wind)) || 1;
    const near = wrap(wind.from - side * (noGo(s.spec) + FULL));
    this.pinched = !this.engage || Math.abs(wrap(near - want)) > TUNING.gunnery.traverse * 0.95;
    return near;
  }

  /** Hove to with her side to the enemy, making a little way only when she has to turn to keep it there. */
  private lie(s: Ship, wind: Wind, dt: number) {
    const fight = this.engage && this.foe;
    const want = fight ? this.lay(s, wind, this.facing(s)) : s.heading;
    const off = Math.abs(wrap(want - s.heading));
    if (off > 20 * DEG) this.creeping = true;
    else if (off < 7 * DEG) this.creeping = false;
    // Only a nudge: a big ship given her head would be half a mile off before she'd stopped again.
    s.cmd.sail = this.creeping && (!steams(s) || s.speed < 2) ? 1 : 0;
    s.cmd.astern = !this.creeping;
    this.steer(s, wind, want, dt);
    this.doing = 'lying';
  }

  /** True once she's hove to and as near square to the enemy as she'll get. */
  get settled() {
    return this.doing === 'lying' && !this.creeping;
  }

  /** Strikes off marks as she comes up to them. */
  private passMarks(s: Ship, radius: number) {
    while (this.marks.length > 1 || (this.marks.length && this.heading !== null && !this.engage)) {
      const m = this.marks[0];
      const d = Math.hypot(m.x - s.x, m.z - s.z);
      const f = forward(s.heading);
      const past = (m.x - s.x) * f.x + (m.z - s.z) * f.z < 0;
      if (d > Math.max(30, radius * 0.6) && !(past && d < radius * 1.4)) return;
      this.marks.shift();
      this.leg = this.round = 0;
    }
  }

  /** Aims for the line that runs through the mark on the final heading, so she's settled on it by the time she's there. */
  private approach(s: Ship, m: Point, heading: number, radius: number): Point {
    const f = forward(heading);
    const along = (m.x - s.x) * f.x + (m.z - s.z) * f.z;
    const aside = Math.abs((m.x - s.x) * f.z - (m.z - s.z) * f.x);
    const short = Math.max(0, along - Math.max(radius * 2, aside));
    return { x: m.x - f.x * short, z: m.z - f.z * short };
  }

  /** Lays the mark if she can, and otherwise works up to it in legs. */
  private beat(s: Ship, wind: Wind, to: number, at: Point): number {
    const close = noGo(s.spec) + FULL;
    const off = windAngle(to, wind);
    // Going about loses ground to leeward, so stand on until she could lay a spot well to windward of the mark.
    const spare = this.leg ? s.spec.length * 4 : 0;
    const safe = windAngle(bearing(at.x + Math.sin(wind.from) * spare - s.x, at.z - Math.cos(wind.from) * spare - s.z), wind);
    if (Math.abs(safe) >= close - 3 * DEG) {
      this.leg = 0;
      return to;
    }
    if (!this.leg) {
      this.leg = (Math.sign(windAngle(s.heading, wind)) || 1) as Side;
      this.legFrom = { x: s.x, z: s.z };
      // It's slow work at the best of times. All sail, unless she's one that can't stand up to it.
      if (s.cmd.sail === 2 && s.spec.tender <= 1) s.cmd.sail = 3;
    } else if (Math.hypot(at.x - s.x, at.z - s.z) > 1500 && off * this.leg < -35 * DEG && Math.hypot(s.x - this.legFrom.x, s.z - this.legFrom.z) > 18 * s.spec.length) {
      this.leg = -this.leg as Side;
      this.legFrom = { x: s.x, z: s.z };
    }
    this.doing = 'beating';
    return wrap(wind.from - this.leg * close);
  }

  /** Takes the way off her in time to stop at the mark. True once she has. */
  private stop(s: Ship, run: number): boolean {
    const level = s.masts.length ? s.sail / TUNING.sailing.sailRate : 0;
    const spindown = Math.max(level, s.engine / TUNING.steam.response);
    const need = Math.abs(s.speed) * (stoppingTau(s, true) + spindown * 0.5);
    const near = Math.max(25, s.spec.length * 0.6);
    if (this.sailBefore === null) {
      if (run > need + near * 0.5) return false;
      this.sailBefore = s.cmd.sail;
    } else if (s.cmd.sail !== 0) {
      // You want her to keep going, so she carries on past it as she's heading.
      this.sailBefore = null;
      this.marks = [];
      this.engage = 0;
      this.heading = s.heading;
      return false;
    } else if (run > need * 1.25 + near) {
      // Pulled up short.
      s.cmd.sail = Math.max(1, Math.min(2, this.sailBefore));
      this.sailBefore = null;
      return false;
    }
    s.cmd.sail = 0;
    s.cmd.astern = true;
    this.doing = 'stopping';
    if (Math.abs(s.speed) > 0.7) return false;
    this.doing = this.engage ? 'lying' : 'arrived';
    s.cmd.helm = 0;
    return true;
  }

  /** How far to bear away from the course to keep clear of everyone else. */
  private clear(s: Ship, wind: Wind, others: readonly Ship[], want: number, run: number): number {
    const speed = Math.max(2, s.speed);
    const ahead = Math.min(45, run / speed);
    const near = others.filter((o) => o !== s && o.status !== 'sunk' && Math.hypot(o.x - s.x, o.z - s.z) < 250 + (speed + Math.abs(o.speed)) * ahead);
    if (!near.length) return 0;
    const room = (turn: number) => {
      const f = forward(want + turn);
      let least = 1;
      for (const o of near) {
        const g = forward(o.heading);
        const [vx, vz] = [g.x * o.speed - f.x * speed, g.z * o.speed - f.z * speed];
        const [dx, dz] = [o.x - s.x, o.z - s.z];
        const t = clamp(-(dx * vx + dz * vz) / Math.max(0.01, vx * vx + vz * vz), Math.min(6, ahead), ahead);
        least = Math.min(least, Math.hypot(dx + vx * t, dz + vz * t) / (20 + 0.5 * (s.spec.length + o.spec.length)));
      }
      return least;
    };
    const way = this.dodge < 0 ? -1 : 1;
    let best = { turn: 0, room: -1 };
    for (const turn of [0, 20, -20, 40, -40, 65, -65, 95, -95].map((d) => d * way * DEG)) {
      if (!steams(s) && turn && Math.abs(windAngle(want + turn, wind)) < noGo(s.spec)) continue;
      const r = room(turn);
      if (r >= 1) return turn;
      if (r > best.room + 0.05) best = { turn, room: r };
    }
    return best.turn;
  }

  private steer(s: Ship, wind: Wind, want: number, dt: number) {
    if (!steams(s) && inIrons(s, wind)) {
      // Let her fall off the way she leans and gather way again.
      const lean = (windAngle(s.heading, wind) > 0 ? 1 : -1) as Side;
      this.round = -lean as Side;
      s.cmd.helm = -lean;
      return;
    }
    const off = wrap(want - s.heading);
    if (Math.abs(off) < 25 * DEG) this.round = 0;
    else if (!this.round) {
      const short = Math.sign(off) as Side;
      const toWind = windAngle(s.heading, wind);
      const through = !steams(s) && Math.sign(toWind) === short && Math.abs(toWind) < Math.abs(off);
      if (!through) this.round = short;
      else {
        // Too slow to get through the wind? Bear away to gather speed first, if that would do it. Otherwise wear.
        this.judgeIn -= dt;
        if (this.judgeIn <= 0) {
          this.judgeIn = 0.5;
          if (goesAbout(s, wind, want, short)) this.round = short;
          else if (this.runUp > RUN_UP * 1.5 || (!this.runUp && !goesAbout(s, wind, want, short, RUN_UP))) this.round = -short as Side;
        }
        if (!this.round) {
          this.runUp += dt;
          this.doing = 'tacking';
          s.cmd.helm = clamp(wrap(wind.from - short * REACH - s.heading) * 2.6 - s.yawRate * 4, -1, 1);
          return;
        }
      }
      this.runUp = 0;
    }
    if (this.round && !steams(s)) {
      const toWind = windAngle(s.heading, wind) * this.round;
      const left = (off * this.round + Math.PI * 4) % (Math.PI * 2);
      if (toWind > 0 && toWind < left) this.doing = 'tacking';
      else if (((toWind + Math.PI * 3) % (Math.PI * 2)) < left) this.doing = 'wearing';
    }
    s.cmd.helm = this.round || clamp(off * 2.6 - s.yawRate * 4, -1, 1);
  }
}

const rehearse = (s: Ship): Ship => ({ ...s, cmd: { ...s.cmd } });

/** Tries the tack in the mind's eye first: has she the way on to get through the wind? */
function goesAbout(s: Ship, wind: Wind, want: number, way: Side, runUp = 0): boolean {
  const r = rehearse(s);
  for (let t = -runUp; t < 60; t += 0.1) {
    r.cmd.helm = t < 0 ? clamp(wrap(wind.from - way * REACH - r.heading) * 2.6 - r.yawRate * 4, -1, 1) : way;
    sailShip(r, wind, 0.1);
    if (inIrons(r, wind)) return false;
    if (Math.abs(wrap(want - r.heading)) < 15 * DEG) return true;
  }
  return false;
}

/** The track she'll make good if nothing gets in the way, and how long it will take. */
export function forecast(s: Ship, pilot: Pilot, wind: Wind): { track: Point[]; seconds: number | null } {
  const r = rehearse(s);
  const p = pilot.copy();
  const track: Point[] = [{ x: r.x, z: r.z }];
  const dt = 0.25;
  let over: number | null = null;
  for (let i = 1; i < 7200; i++) {
    const t = i * dt;
    p.step(r, wind, [], dt);
    sailShip(r, wind, dt);
    if (i % 8 === 0) track.push({ x: r.x, z: r.z });
    if (p.doing === 'arrived' || p.doing === 'lying') return { track, seconds: t };
    if (!p.marks.length) {
      over ??= t;
      // A little of the heading she'll hold afterwards.
      if (t > over + 20) break;
    }
  }
  return { track, seconds: over };
}
