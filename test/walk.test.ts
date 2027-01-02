import { describe, expect, it } from 'vitest';
import { Rng } from '../src/sim/math';
import { SPECS, halfWidth, type ShipSpec } from '../src/sim/specs';
import { EYE } from '../src/view/scale';
import { BODY, Walk, deckAt, ends, rail, solids } from '../src/view/walk';

const GRID = 0.2;

/** Spreads out from where you start, over every spot there's room to stand. Each remembers how it was reached. */
function explore(walk: Walk) {
  const from = new Map<string, string | null>();
  const key = (i: number, j: number) => `${i},${j}`;
  const origin = { f: walk.f, s: walk.s };
  const queue: [number, number][] = [[0, 0]];
  from.set(key(0, 0), null);
  for (let n = 0; n < queue.length; n++) {
    const [i, j] = queue[n];
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = key(i + a, j + b);
      if (from.has(k) || !walk.clear(origin.f + (i + a) * GRID, origin.s + (j + b) * GRID)) continue;
      from.set(k, key(i, j));
      queue.push([i + a, j + b]);
    }
  }
  const at = (k: string) => {
    const [i, j] = k.split(',').map(Number);
    return { f: origin.f + i * GRID, s: origin.s + j * GRID };
  };
  const spots = [...from.keys()].map((k) => ({ k, ...at(k) }));
  const pathTo = (k: string) => {
    const path = [];
    for (let q: string | null = k; q; q = from.get(q)!) path.unshift(at(q));
    return path;
  };
  return { spots, pathTo };
}

/** Walks to each point in turn, using nothing but the controls. */
function follow(walk: Walk, path: { f: number; s: number }[]) {
  for (const p of path)
    for (let n = 0; n < 40 && Math.hypot(p.f - walk.f, p.s - walk.s) > 0.12; n++) {
      walk.step(1, 0, Math.atan2(p.s - walk.s, p.f - walk.f), false, 0.01);
      if (!walk.clear(walk.f, walk.s)) return false;
    }
  const end = path[path.length - 1];
  return Math.hypot(end.f - walk.f, end.s - walk.s) < 0.3;
}

describe.each(Object.values(SPECS) as ShipSpec[])('walking the $rate', (spec) => {
  const [aft, fore] = ends(spec);

  it('starts on a clear patch of deck', () => {
    const w = new Walk(spec);
    expect(w.f).not.toBe(0);
    expect(w.clear(w.f, w.s)).toBe(true);
  });

  it('can be walked from stern to bow', () => {
    const w = new Walk(spec);
    const { spots, pathTo } = explore(w);
    const sternmost = spots.reduce((a, b) => (b.f < a.f ? b : a));
    const foremost = spots.reduce((a, b) => (b.f > a.f ? b : a));
    expect(sternmost.f - aft).toBeLessThan(0.5);
    expect(fore - foremost.f).toBeLessThan(0.5);
    expect(follow(w, pathTo(sternmost.k))).toBe(true);
    expect(follow(w, [...pathTo(sternmost.k).reverse(), ...pathTo(foremost.k)])).toBe(true);
  });

  it('never lets you off the deck or into anything, however you run about', () => {
    const w = new Walk(spec);
    const rng = new Rng(7);
    const things = solids(spec);
    let bad = 0;
    for (let n = 0; n < 6000; n++) {
      if (n % 12 === 0) w.step(0, 0, 0, false, 0.1);
      const way = Math.floor(n / 12) * 2.4 + rng.range(-0.3, 0.3);
      w.step(1, rng.range(-1, 1), way, true, n % 3 ? 0.016 : 0.1);
      if (w.f < aft - 0.01 || w.f > fore + 0.01 || Math.abs(w.s) > rail(spec, w.f) + 0.01 || Math.abs(w.s) > halfWidth(spec, w.f) - BODY) bad++;
      for (const o of things) if (Math.hypot(Math.max(0, Math.abs(w.f - o.f) - o.hf), Math.max(0, Math.abs(w.s - o.s) - o.hs)) < o.r + BODY - 0.01) bad++;
    }
    expect(bad).toBe(0);
  });

  it('keeps the eye at head height, with no sudden jumps', () => {
    const w = new Walk(spec);
    let last = NaN;
    for (let f = aft; f < fore; f += 0.05) {
      w.f = f;
      const up = w.eye - deckAt(spec, f);
      expect(up).toBeGreaterThanOrEqual(EYE - 1e-9);
      expect(up).toBeLessThan(EYE + 1);
      if (last) expect(Math.abs(w.eye - last)).toBeLessThan(0.12);
      last = w.eye;
    }
  });
});

it('slides along a wall, and leaves the ship’s own frame alone when you stand still', () => {
  const w = new Walk(SPECS.frigate);
  const s = w.s;
  w.step(0, 0, 1, false, 1);
  expect(w.s).toBe(s);
  // Out to the starboard rail, then ahead while still leaning on it.
  for (let n = 0; n < 100; n++) w.step(1, 0, Math.PI / 2, false, 0.05);
  const before = w.f;
  for (let n = 0; n < 20; n++) w.step(1, 0, 1.2, false, 0.05);
  expect(w.f).toBeGreaterThan(before + 0.3);
});
