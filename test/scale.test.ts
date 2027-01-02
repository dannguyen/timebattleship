import { describe, expect, it } from 'vitest';
import { SPECS, halfWidth, paddles, type ShipSpec } from '../src/sim/specs';
import { crewSpots, figure, hullDetail } from '../src/view/details';
import { BULWARK, EYE, HAMMOCKS, HATTED, PERSON, anchorShank, deckBoats, gunSize, mastRadius, portSize, steamBridge, topSize } from '../src/view/scale';
import { BODY, capstan, deckAt, fifeRail, hatches, helm, solids } from '../src/view/walk';

const all = Object.values(SPECS) as ShipSpec[];
const timber = all.filter((s) => s.form === 'timber');
const gap = (o: ReturnType<typeof solids>[number], f: number, s: number) => Math.hypot(Math.max(0, Math.abs(f - o.f) - o.hf), Math.max(0, Math.abs(s - o.s) - o.hs)) - o.r;

describe('people', () => {
  it('draws a sailor at life size, standing on his feet', () => {
    const g = figure();
    g.computeBoundingBox();
    expect(g.boundingBox!.min.y).toBeCloseTo(0, 1);
    expect(g.boundingBox!.max.y).toBeCloseTo(HATTED, 1);
  });

  it('puts your eye below the crown of your head, and above what you look over', () => {
    expect(EYE).toBeLessThan(PERSON);
    expect(EYE).toBeGreaterThan(HAMMOCKS + 0.1);
    expect(HAMMOCKS).toBeGreaterThan(BULWARK);
  });

  it.each(all)('stands the hands of the $rate on the deck, clear of her fittings', (spec) => {
    const things = solids(spec);
    const spots = crewSpots(spec);
    expect(spots.length).toBeGreaterThan(4);
    for (const [x, y, z] of spots) {
      if (spec.turrets.some((t) => spec.form === 'raft' && Math.hypot(x, -z - t.f) < t.radius)) {
        expect(y - spec.deckHeight - spec.turrets[0].height).toBeLessThan(0.15);
        continue;
      }
      expect(y).toBeCloseTo(deckAt(spec, -z), 5);
      expect(Math.abs(x)).toBeLessThan(halfWidth(spec, -z));
      for (const o of things) expect(gap(o, -z, x)).toBeGreaterThan(0.2);
      if (spec.form === 'timber') for (const h of hatches(spec)) expect(Math.abs(-z - h.f) > h.half || Math.abs(x) > 1.5).toBe(true);
    }
  });

  it.each(all)('gives the captain of the $rate somewhere to stand, with no jumps as he looks round', (spec) => {
    const things = solids(spec);
    let last = helm(spec, -1.5);
    for (let rel = -1.5; rel <= 1.5; rel += 0.02) {
      const at = helm(spec, rel);
      expect(Math.hypot(at.f - last.f, at.s - last.s)).toBeLessThan(0.35);
      last = at;
      if (spec.form !== 'timber') continue;
      if (paddles(spec)) expect(at.y).toBeCloseTo(steamBridge(spec) + EYE, 5);
      else {
        expect(at.y - deckAt(spec, at.f)).toBeGreaterThanOrEqual(EYE - 1e-9);
        for (const o of things) expect(gap(o, at.f, at.s)).toBeGreaterThan(BODY - 0.02);
      }
    }
  });
});

describe('guns', () => {
  it('gives each weight of shot the gun of its time', () => {
    const size = (shot: number) => gunSize({ shot });
    // Falconer: 9 ft 6 in, 9 ft and 7 ft. The ball of a 32-pounder is a little over six inches across.
    expect(size(32).length).toBeCloseTo(2.9, 1);
    expect(size(18).length).toBeCloseTo(2.74, 1);
    expect(size(6).length).toBeCloseTo(2.13, 1);
    expect(size(32).bore).toBeCloseTo(0.162, 2);
    expect(gunSize({ shot: 68, carronade: true }).length).toBeLessThan(size(6).length);
  });

  it.each(timber)('leaves a gap between the ports of the $rate, and headroom between her decks', (spec) => {
    for (const d of spec.decks.filter((k) => !k.pivot && k.guns > 1)) {
      expect((spec.length * (d.from - d.to)) / (d.guns - 1)).toBeGreaterThan(portSize(d).w + 0.7);
      expect(portSize(d).w).toBeGreaterThan(gunSize(d).breech * 2);
    }
    const tiers = [...new Set(spec.decks.filter((d) => d.y < spec.deckHeight).map((d) => d.y))];
    for (let i = 1; i < tiers.length; i++) expect(tiers[i] - tiers[i - 1]).toBeGreaterThan(PERSON + 0.3);
  });
});

describe('spars and gear', () => {
  const near = (n: number, real: number, share = 0.12) => expect(Math.abs(n / real - 1)).toBeLessThan(share);

  it('grows with the ship', () => {
    const [small, big] = [SPECS.sloop, SPECS.victory];
    const main = (s: ShipSpec) => s.masts[1].height;
    // A 100-gun ship's anchor was 19 ft 8 in by the 1784 establishment, as quoted by model makers.
    near(anchorShank(big), 19.67 * 0.3048);
    expect(mastRadius(main(small))).toBeLessThan(mastRadius(main(big)) * 0.55);
    expect(anchorShank(small)).toBeLessThan(anchorShank(big) * 0.6);
    expect(topSize(main(small)).breadth).toBeGreaterThan(2);
    for (const s of timber) for (const b of deckBoats(s)) expect(b.length).toBeGreaterThan(3.9);
  });

  it.each(timber)('finds room amidships for everything on the $rate', (spec) => {
    const along = [
      ...hatches(spec).map(({ f, half }) => [f - half, f + half]),
      ...spec.masts.filter((m) => fifeRail(spec, m.f)).map((m) => [m.f - 1.4, m.f + 1.4]),
      [capstan(spec) - 0.85, capstan(spec) + 0.85],
      [-spec.length * 0.215, -spec.length * 0.2],
    ].sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < along.length; i++) expect(along[i][0]).toBeGreaterThan(along[i - 1][1]);
    for (const { half } of hatches(spec)) expect(half).toBeGreaterThan(0.5);
  });

  it.each(all)('keeps the fittings of the $rate cheap to draw', (spec) => {
    const { solid } = hullDetail(spec, { hull: '#222222', stripe: '#aaaa88', wale: '#111111', trim: '#224466', sail: '#eeeeee', flag: ['#112233', '#eeeeee'] });
    expect(solid.getAttribute('position').count / 3).toBeLessThan(17_000);
  });
});
