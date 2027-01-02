import { describe, expect, it } from 'vitest';
import { AMMO, TUNING } from '../src/sim/config';
import { strikeShip } from '../src/sim/damage';
import { offBeam, rangeAt, sideOf, solve, solveElevation, type Shot } from '../src/sim/gunnery';
import { DEG, Rng, bearing, forward, starboard, wrap } from '../src/sim/math';
import { createShip, inIrons, loadedFrac, portsShut, windAngle, type Ship, workShip } from '../src/sim/ship';
import { SPECS, gunCount, isBlind, type SpecId } from '../src/sim/specs';
import { World } from '../src/sim/world';

const ship = (heading = 0, x = 0, z = 0, id = 1) =>
  createShip(id, id, 'Test', SPECS.frigate, { x, z, heading }, new Rng(1));

function sail(s: Ship, seconds: number, wind = { from: 0, strength: 1 }, each?: () => void) {
  const w = new World(1);
  w.setWind(wind);
  w.add(s);
  for (let i = 0; i < seconds * 60; i++) {
    each?.();
    w.step();
  }
  return w;
}

describe('conventions', () => {
  it('has north at -z and turns clockwise', () => {
    expect(forward(0).z).toBeCloseTo(-1);
    expect(forward(90 * DEG).x).toBeCloseTo(1);
    expect(starboard(0).x).toBeCloseTo(1);
    expect(bearing(1, 0)).toBeCloseTo(90 * DEG);
  });
  it('tells port from starboard on any heading', () => {
    expect(sideOf(ship(0), { x: 10, z: 0 })).toBe(1);
    expect(sideOf(ship(180 * DEG), { x: 10, z: 0 })).toBe(-1);
    expect(offBeam(ship(0), 1, { x: 10, z: 0 })).toBeCloseTo(0);
    expect(offBeam(ship(0), -1, { x: -10, z: 0 })).toBeCloseTo(0);
  });
  it('puts wind over the correct side', () => {
    expect(windAngle(0, { from: 90 * DEG, strength: 1 })).toBeGreaterThan(0);
  });
});

describe('sailing', () => {
  const settled = (off: number) => {
    const s = ship(off * DEG);
    s.cmd.sail = 3;
    // Hold course against headsail push and drift in the wind direction.
    sail(s, 60, undefined, () => (s.cmd.helm = Math.max(-1, Math.min(1, wrap(off * DEG - s.heading) * 4))));
    return s.speed;
  };
  it('is fastest on a broad reach and cannot sail into the wind', () => {
    const [close, beam, broad, run] = [65, 90, 125, 180].map(settled);
    expect(broad).toBeGreaterThan(beam);
    expect(beam).toBeGreaterThan(close);
    expect(broad).toBeGreaterThan(run);
    expect(settled(0)).toBeLessThan(0.5);
  });
  it('turns to starboard on positive helm', () => {
    const s = ship(120 * DEG);
    s.cmd.helm = 1;
    sail(s, 4);
    expect(wrap(s.heading - 120 * DEG)).toBeGreaterThan(0.1);
  });

  const tack = (speed: number) => {
    const s = ship(70 * DEG);
    s.speed = speed;
    s.sail = 1;
    s.cmd.sail = 3;
    s.cmd.helm = -1;
    let stuck = false;
    let across = 0;
    let t = 0;
    sail(s, 90, undefined, () => {
      t += 1 / 60;
      stuck ||= inIrons(s, { from: 0, strength: 1 });
      if (!across && wrap(s.heading) < -60 * DEG) across = t;
    });
    return { stuck, across };
  };
  it('tacks cleanly with way on', () => {
    const r = tack(8.5);
    expect(r.across).toBeGreaterThan(0);
    expect(r.across).toBeLessThan(35);
  });
  it('misses stays when slow, but always gets out again', () => {
    const r = tack(2);
    expect(r.stuck).toBe(true);
    expect(r.across).toBeGreaterThan(0);
  });
  it('heels away from the wind', () => {
    const s = ship(90 * DEG); // wind from north is over the port side
    sail(s, 10);
    expect(s.heel).toBeGreaterThan(0);
  });
});

describe('gunnery', () => {
  it('solves elevations that land where intended', () => {
    for (const r of [60, 150, 300, 420]) expect(rangeAt(solveElevation(r, -1, AMMO.round), -1, AMMO.round)).toBeCloseTo(r, 1);
  });
  it('clamps training to the gun ports', () => {
    const sol = solve(ship(0), 1, { x: 10, z: -200 }, 'round');
    expect(sol.bears).toBe(false);
    expect(wrap(sol.bearing - 90 * DEG)).toBeCloseTo(-TUNING.gunnery.traverse);
  });
  it('shortens the range of the lee guns when heeled', () => {
    const s = ship(0);
    s.heel = 6 * DEG;
    const lee = solve(s, 1, { x: 400, z: 0 }, 'round').landing.range;
    const weather = solve(s, -1, { x: -400, z: 0 }, 'round').landing.range;
    expect(lee).toBeLessThan(weather - 50);
  });
  it('hits a target abeam with most of a close broadside', () => {
    const w = new World(5);
    w.setWind({ from: 0, strength: 1 });
    const a = ship(90 * DEG, 0, 0, 1);
    const b = ship(90 * DEG, 0, 110, 2);
    w.add(a);
    w.add(b);
    a.cmd.aim = { x: 8, z: 110 };
    a.cmd.fire = { side: 1, rolling: false };
    let hits = 0;
    for (let i = 0; i < 240; i++) {
      w.step();
      hits += w.events.filter((e) => e.type === 'hit' && e.ship === b).length;
      w.events = [];
    }
    expect(hits).toBeGreaterThan(8);
    expect(b.hull).toBeLessThan(1);
  });
});

describe('damage', () => {
  /** Puts 200 shots into a fresh ship from one direction and counts the dead. */
  const bleed = (from: 'side' | 'stern') => {
    let dead = 0;
    const rng = new Rng(9);
    for (let i = 0; i < 200; i++) {
      const s = ship(0);
      const shot: Shot =
        from === 'side'
          ? { owner: 9, ammo: 'round', weight: 18, shell: false, x: -5.5, y: 3, z: rng.range(-12, 12), vx: 130, vy: 0, vz: 0, travelled: 100, dead: false }
          : { owner: 9, ammo: 'round', weight: 18, shell: false, x: rng.range(-3, 3), y: 3, z: 23.5, vx: 0, vy: 0, vz: -130, travelled: 100, dead: false };
      strikeShip(s, shot, 1 / 60, rng);
      dead += s.spec.crew - s.crew;
    }
    return dead / 200;
  };
  it('makes a stern rake far bloodier than a broadside hit', () => {
    expect(bleed('stern')).toBeGreaterThan(bleed('side') * 3);
  });
  it('slows a ship that loses a mast', () => {
    const whole = ship(120 * DEG);
    const hurt = ship(120 * DEG);
    hurt.masts[1].standing = false;
    sail(whole, 30);
    sail(hurt, 30);
    expect(hurt.speed).toBeLessThan(whole.speed * 0.75);
  });
  it('sinks a holed ship once pumps are overwhelmed', () => {
    const s = ship(120 * DEG);
    s.leak = 0.05;
    sail(s, 60);
    expect(['sinking', 'sunk', 'struck']).toContain(s.status);
  });
  it('separates ships that run into each other', () => {
    const a = ship(90 * DEG, -30, 0, 1);
    const b = ship(0, 10, 0, 2);
    const w = new World(1);
    w.setWind({ from: 200 * DEG, strength: 1 });
    w.add(a);
    w.add(b);
    for (let i = 0; i < 60 * 30; i++) w.step();
    expect(w.events.some((e) => e.type === 'collide')).toBe(true);
    for (const s of [a, b]) expect(Number.isFinite(s.x + s.z + s.heading + s.speed)).toBe(true);
  });
});

describe('the fleet', () => {
  const north = { from: 0, strength: 1 };
  const make = (id: keyof typeof SPECS, heading: number) => createShip(1, 1, id, SPECS[id], { x: 0, z: 0, heading }, new Rng(1));
  const closeHauled = (id: keyof typeof SPECS, off: number) => {
    const s = make(id, off * DEG);
    s.cmd.sail = 3;
    sail(s, 60, north, () => (s.cmd.helm = Math.max(-1, Math.min(1, wrap(off * DEG - s.heading) * 4))));
    return s.speed;
  };

  it('carries the guns each rate claims', () => {
    for (const s of Object.values(SPECS)) {
      expect(s.rate).toContain(`${gunCount(s)}-gun`);
    }
  });
  for (const id of Object.keys(SPECS) as (keyof typeof SPECS)[]) {
    it(`lets the ${id} tack from a run-up`, () => {
      const s = make(id, 75 * DEG);
      // Full sail would lay a tender ship on her side.
      s.cmd.sail = SPECS[id].tender > 1 ? 2 : 3;
      sail(s, 45, north, () => (s.cmd.helm = Math.max(-1, Math.min(1, wrap(75 * DEG - s.heading) * 4))));
      let t = 0;
      let across = 0;
      s.cmd.helm = -1;
      sail(s, 90, north, () => {
        t += 1 / 60;
        if (!across && wrap(s.heading) < -62 * DEG) across = t;
      });
      expect(across).toBeGreaterThan(0);
      // The three-decker and the high-built ships of the 1600s get round, but only just.
      expect(across).toBeLessThan(id === 'threedecker' || SPECS[id].castle ? 75 : 45);
    });
  }
  it('lets a xebec sail closer to the wind than a square-rigger', () => {
    expect(closeHauled('xebec', 52)).toBeGreaterThan(3);
    expect(closeHauled('frigate', 52)).toBeLessThan(1.5);
  });
  it('shuts a three-decker’s lower lee ports under full sail, and opens them again', () => {
    const s = make('threedecker', 90 * DEG); // wind over the port side, so starboard is the lee
    const hold = () => (s.cmd.helm = Math.max(-1, Math.min(1, wrap(90 * DEG - s.heading) * 4)));
    s.cmd.sail = 3;
    sail(s, 40, north, hold);
    expect(portsShut(s, 1)).toBe(true);
    expect(portsShut(s, -1)).toBe(false);
    expect(loadedFrac(s, 1)).toBeCloseTo(35 / 50);
    s.cmd.sail = 1;
    sail(s, 20, north, hold);
    expect(loadedFrac(s, 1)).toBe(1);
  });
  it('fires a slow-match broadside more raggedly than one with gunlocks', () => {
    const spread = (id: keyof typeof SPECS) => {
      const s = make(id, 90 * DEG);
      const w = new World(3);
      w.setWind(north);
      w.add(s);
      s.cmd.aim = { x: 0, z: 100 };
      s.cmd.fire = { side: 1, rolling: false };
      const times: number[] = [];
      for (let i = 0; i < 120; i++) {
        w.step();
        for (const e of w.events) if (e.type === 'gun') times.push(w.time);
        w.events = [];
      }
      return Math.max(...times) - Math.min(...times);
    };
    expect(spread('frigate32')).toBeGreaterThan(spread('frigate') * 2);
  });
  it('wrecks a ship with a few heavy shells that would shrug off solid shot', () => {
    const harm = (shell: boolean, weight: number) => {
      const rng = new Rng(4);
      let n = 0;
      for (let i = 0; i < 100; i++) {
        const s = make('threedecker', 0);
        strikeShip(s, { owner: 9, ammo: 'round', weight, shell, x: -6.5, y: 3, z: rng.range(-9, 9), vx: 130, vy: 0, vz: 0, travelled: 300, dead: false }, 1 / 60, rng);
        n += 1 - s.hull;
      }
      return n;
    };
    expect(harm(true, 103)).toBeGreaterThan(harm(false, 103) * 2);
    expect(harm(true, 103)).toBeGreaterThan(harm(true, 51) * 1.5);
  });

  const holding = (s: Ship, h: number) => () => (s.cmd.helm = Math.max(-1, Math.min(1, wrap(h - s.heading) * 4)));
  it('steams straight into the wind, where a sailing ship stops', () => {
    const speeds = (['susquehanna', 'saratoga'] as const).map((id) => {
      const s = make(id, 0);
      sail(s, 60, north, holding(s, 0));
      return s.speed;
    });
    expect(speeds[0]).toBeGreaterThan(8);
    expect(speeds[1]).toBeLessThan(1);
  });
  it('slows and pulls to the side of a lost paddle wheel, then falls back on sail without either', () => {
    const s = make('susquehanna', 90 * DEG);
    sail(s, 40, north, holding(s, 90 * DEG));
    const whole = s.speed;
    s.wheels[1] = 0;
    s.cmd.helm = 0;
    sail(s, 6, north);
    expect(wrap(s.heading - 90 * DEG)).toBeGreaterThan(0.02);
    sail(s, 40, north, holding(s, 90 * DEG));
    expect(s.speed).toBeLessThan(whole * 0.7);
    s.wheels[-1] = 0;
    sail(s, 60, north, holding(s, 90 * DEG));
    expect(s.sail).toBeGreaterThan(0.5);
    expect(s.speed).toBeGreaterThan(2);
  });
  it('fires a pivot gun to one side only', () => {
    const s = make('susquehanna', 90 * DEG);
    s.cmd.aim = { x: 0, z: 100 };
    s.cmd.fire = { side: 1, rolling: false };
    sail(s, 2, north);
    expect(s.guns[-1].filter((g) => g.timer <= 0).length).toBe(3);
    expect(s.guns[1].filter((g) => g.timer <= 0).length).toBe(0);
  });
  it('sets ships alight with shell but not with shot', () => {
    const burn = (shell: boolean) => {
      const s = make('frigate', 0);
      const rng = new Rng(2);
      for (let i = 0; i < 6; i++)
        strikeShip(s, { owner: 9, ammo: 'round', weight: 51, shell, x: -5.5, y: 3, z: i * 3 - 8, vx: 130, vy: 0, vz: 0, travelled: 80, dead: false }, 1 / 60, rng);
      return s;
    };
    expect(burn(false).fire).toBe(0);
    expect(burn(true).fire).toBeGreaterThan(0.1);
    expect(burn(true).crew).toBeLessThan(burn(false).crew);
  });
  it('puts out a small fire, but a big one reaches the magazine', () => {
    const burn = (fire: number, seed: number) => {
      const world = new World(seed);
      const s = createShip(1, 0, 'x', SPECS.frigate, { x: 0, z: 0, heading: 2 }, world.rng);
      s.stubbornness = 99;
      s.fire = fire;
      world.add(s);
      for (let i = 0; i < 60 * 45; i++) world.step();
      return s;
    };
    const small = burn(0.2, 1);
    expect(small.fire).toBe(0);
    expect(small.status).toBe('fighting');
    const big = [1, 2, 3, 4, 5, 6].map((seed) => burn(0.9, seed));
    expect(big.every((s) => s.status === 'sinking')).toBe(true);
    expect(big.some((s) => s.blownUp)).toBe(true);
  });
  it('takes longer to go the less it took to kill her, by the end she was holed in', () => {
    const lost = (own: 'frigate' | 'victory' | 'yamato', how: 'leak' | 'wrecked' | 'magazine', fore = 0, seed = 1) => {
      const world = new World(seed);
      const s = createShip(1, 0, 'x', SPECS[own], { x: 0, z: 0, heading: 0 }, world.rng);
      world.add(s);
      s.stubbornness = 99;
      if (how === 'magazine') {
        s.fire = 1;
        s.overkill = 2;
      } else {
        s.flood = 1;
        s.hull = how === 'leak' ? 0.8 : 0.05;
        s.leak = how === 'leak' ? 0.002 : 0.02;
      }
      s.wounds = { fore: fore * 100, stb: 0, total: 100 };
      let t = 0;
      while (s.status !== 'sunk' && t < 400) {
        world.step();
        t += TUNING.dt;
        world.events = [];
      }
      return { t, trim: s.death!.trim, split: s.death!.split };
    };
    const seeds = [1, 2, 3, 4, 5, 6];
    const mean = (own: 'frigate' | 'victory' | 'yamato', how: 'leak' | 'wrecked' | 'magazine') => seeds.reduce((n, k) => n + lost(own, how, 0, k).t, 0) / seeds.length;
    const table = (['frigate', 'victory', 'yamato'] as const).map((own) => ({ own, leak: mean(own, 'leak'), wrecked: mean(own, 'wrecked'), magazine: mean(own, 'magazine') }));
    if (import.meta.env.VERBOSE) console.log('deaths', JSON.stringify(table));
    for (const r of table) {
      expect(r.leak).toBeGreaterThan(r.wrecked * 1.3);
      expect(r.magazine).toBeGreaterThan(30);
      expect(r.leak).toBeLessThan(260);
    }
    for (const k of seeds) {
      expect(lost('frigate', 'wrecked', 0.8, k).trim).toBeGreaterThan(0.5);
      expect(lost('frigate', 'wrecked', -0.8, k).trim).toBeLessThan(-0.5);
    }
    expect(seeds.some((k) => lost('victory', 'magazine', 0, k).split !== null)).toBe(true);
  });

  it('swings a turret to any bearing, and fires only once it is there', () => {
    const s = make('monitor', 0);
    for (const at of [40, 90, 180, -90]) {
      const aim = { x: s.x + Math.sin(at * DEG) * 200, z: s.z - Math.cos(at * DEG) * 200 };
      s.cmd.aim = aim;
      for (let i = 0; i < 60 * 10; i++) workShip(s, 1 / 60);
      expect(solve(s, sideOf(s, aim), aim, 'round').bears).toBe(true);
    }
    const ahead = { x: s.x, z: s.z - 200 };
    expect(solve(s, 1, { x: s.x + 200, z: s.z }, 'round').bears).toBe(false);
    expect(solve(s, 1, ahead, 'round').bears).toBe(false);
  });
  it('will not fire over her own pilot house', () => {
    const s = make('monitor', 0);
    s.cmd.aim = { x: 0, z: -200 };
    for (let i = 0; i < 600; i++) workShip(s, 1 / 60);
    expect(solve(s, 1, s.cmd.aim, 'round').bears).toBe(false);
    s.heading = 45 * DEG; // turn her, and the same target is clear
    expect(solve(s, -1, s.cmd.aim, 'round').bears).toBe(true);
  });
  it('shrugs off round shot, but not an eleven-inch gun close to', () => {
    const batter = (weight: number) => {
      const s = make('monitor', 0);
      const rng = new Rng(3);
      for (let i = 0; i < 40; i++) {
        const hit = strikeShip(s, { owner: 9, ammo: 'round', weight, shell: false, x: -2.5, y: 2, z: 0, vx: 130, vy: 0, vz: 0, travelled: 60, dead: false }, 1 / 60, rng);
        expect(hit?.kind).toBe('armour');
      }
      return 1 - s.hull;
    };
    expect(batter(18)).toBeLessThan(0.02);
    expect(batter(42)).toBeLessThan(0.12);
    expect(batter(136)).toBeGreaterThan(0.8);
  });
  const shell = (ammo: 'he' | 'ap', x: number, y = 4) =>
    ({ owner: 9, ammo, weight: 2998, shell: true, x, y, z: 0, vx: 260, vy: 0, vz: 0, travelled: 500, dead: false });
  it('destroys a three-decker with one high explosive shell, while armour-piercing goes clean through', () => {
    const [blown, holed] = (['he', 'ap'] as const).map((ammo) => {
      const s = make('threedecker', 0);
      const hit = strikeShip(s, shell(ammo, -6), 1 / 60, new Rng(3))!;
      return { s, hit };
    });
    expect(blown.hit.exploded).toBe(true);
    expect(blown.s.fire).toBe(1);
    expect(holed.hit.stops).toBe(false);
    expect(holed.s.fire).toBe(0);
    expect(holed.s.hull).toBeGreaterThan(0.7);
  });
  it('needs armour-piercing to hurt another battleship, and ignores wooden ones', () => {
    const [he, ap] = (['he', 'ap'] as const).map((ammo) => {
      const s = make('yamato', 0);
      for (let i = 0; i < 5; i++) expect(strikeShip(s, shell(ammo, -17), 1 / 60, new Rng(i))?.kind).toBe('armour');
      return 1 - s.hull;
    });
    expect(ap).toBeGreaterThan(0.3);
    expect(he).toBeLessThan(ap / 5);
    const s = make('yamato', 0);
    for (let i = 0; i < 500; i++) strikeShip(s, { ...shell('he', -17), ammo: 'round', weight: 42, shell: false, vx: 130 }, 1 / 60, new Rng(i));
    expect(s.hull).toBeGreaterThan(0.99);
  });
  it('lets a broadside alongside kill men and wreck gear, but not touch her vitals', () => {
    const fire = (volleys: number) => {
      const world = new World(5);
      const foe = createShip(1, 0, 'target', SPECS.yamato, { x: 110, z: 0, heading: 0 }, world.rng);
      const me = createShip(2, 1, 'shooter', SPECS.victory, { x: 0, z: 0, heading: 0 }, world.rng);
      foe.speed = me.speed = 0;
      foe.cmd.sail = me.cmd.sail = 0;
      foe.secondary.forEach((m) => (m.timer = 1e9));
      world.add(foe);
      world.add(me);
      for (let v = 0; v < volleys; v++) {
        for (const g of me.guns[1]) g.timer = 0;
        me.crew = me.spec.crew;
        foe.x = 110;
        foe.z = me.x = me.z = foe.heading = me.heading = foe.speed = me.speed = 0;
        me.cmd.aim = { x: 110, z: 0, y: 13 };
        me.cmd.fire = { side: 1, rolling: false };
        for (let i = 0; i < 60 * 5; i++) world.step();
        world.events = [];
      }
      return foe;
    };
    const once = fire(1);
    const often = fire(20);
    if (import.meta.env.VERBOSE)
      for (const s of [once, often]) console.log('broadsides:', JSON.stringify({ lost: s.spec.crew - s.crew, director: s.director.toFixed(2), mounts: s.secondary.filter((m) => m.hp <= 0).length, hull: s.hull.toFixed(3), flood: s.flood.toFixed(3) }));
    expect(once.spec.crew - once.crew).toBeGreaterThan(10);
    expect(once.spec.crew - once.crew).toBeLessThan(120);
    expect(often.director).toBeLessThan(0.7);
    expect(often.secondary.some((m) => m.hp <= 0)).toBe(true);
    expect(often.hull).toBeGreaterThan(0.95);
    expect(often.guns[1].every((g) => g.alive)).toBe(true);
    expect(often.status).toBe('fighting');
  });
  it('holds flooding from a holed bow behind the bulkheads', () => {
    const s = make('yamato', 0);
    for (let i = 0; i < 400; i++) strikeShip(s, { owner: 9, ammo: 'round', weight: 32, shell: false, x: -8, y: 1, z: -100, vx: 130, vy: 0, vz: 0, travelled: 60, dead: false }, 1 / 60, new Rng(i));
    for (let i = 0; i < 60 * 300; i++) workShip(s, 1 / 60);
    expect(s.flood).toBeGreaterThan(0.03);
    expect(s.flood).toBeLessThanOrEqual(0.2);
  });
  it('holds fire with every gun, and stops a ripple already going', () => {
    const count = (own: 'yamato' | 'victory', hold: 'never' | 'always' | 'midway') => {
      const world = new World(5);
      const me = createShip(1, 0, 'me', SPECS[own], { x: 0, z: 0, heading: 0 }, world.rng);
      const foe = createShip(2, 1, 'foe', SPECS.victory, { x: 250, z: 0, heading: 0 }, world.rng);
      world.add(me);
      world.add(foe);
      for (const g of me.guns[1]) g.timer = 0;
      me.cmd.sail = foe.cmd.sail = 0;
      me.cmd.aim = { x: 250, z: 0 };
      me.cmd.hold = hold === 'always';
      let fired = 0;
      for (let i = 0; i < 60 * 30; i++) {
        if (i === 60 * 20) me.cmd.fire = { side: 1, rolling: true };
        if (i === 60 * 21 && hold === 'midway') me.cmd.hold = true;
        world.step();
        for (const e of world.events) if (e.type === 'gun' && e.ship === me) fired++;
        world.events = [];
      }
      return fired;
    };
    for (const own of ['yamato', 'victory'] as const) {
      expect(count(own, 'never')).toBeGreaterThan(0);
      expect(count(own, 'always')).toBe(0);
    }
    expect(count('victory', 'midway')).toBeGreaterThan(0);
    expect(count('victory', 'midway')).toBeLessThan(count('victory', 'never'));
  });
  it('keeps turrets from swinging through the upperworks', () => {
    const s = make('yamato', 0);
    const settle = (deg: number) => {
      s.cmd.aim = { x: Math.sin(deg * DEG) * 900, z: -Math.cos(deg * DEG) * 900 };
      let closest = Math.PI;
      for (let i = 0; i < 60 * 40; i++) {
        workShip(s, 1 / 60);
        closest = Math.min(closest, Math.abs(wrap(s.turrets[0] - Math.PI)));
      }
      return closest;
    };
    settle(135);
    expect(settle(-135)).toBeGreaterThan(34 * DEG);
    expect(solve(s, -1, s.cmd.aim, 'he', 0).bears).toBe(true);
    settle(0);
    expect(solve(s, 1, s.cmd.aim, 'he', 0).bears).toBe(true);
    expect(solve(s, 1, s.cmd.aim, 'he', 2).bears).toBe(false);
  });
  it('lets shot at deck height on a wooden ship pass over a monitor', () => {
    const s = make('monitor', 0);
    const over = { owner: 9, ammo: 'round' as const, weight: 42, shell: false, x: 1, y: 2.5, z: 10, vx: 130, vy: 0, vz: 0, travelled: 60, dead: false };
    expect(strikeShip(s, over, 1 / 60, new Rng(3))).toBeNull();
  });
});

describe('torpedoes', () => {
  const setup = (foe: SpecId, at: { x: number; z: number; heading: number }) => {
    const world = new World(3);
    const me = createShip(1, 0, 'me', SPECS.fletcher, { x: 0, z: 0, heading: 0 }, world.rng);
    const she = createShip(2, 1, 'she', SPECS[foe], at, world.rng);
    me.speed = she.speed = 0;
    for (const s of [me, she]) {
      s.cmd.sail = 0;
      s.secondary.forEach((m) => (m.timer = 1e9));
      world.add(s);
    }
    return { world, me, she };
  };
  const run = (world: World, seconds: number) => {
    const seen: string[] = [];
    for (let t = 0; t < seconds; t += 1 / 60) {
      world.step();
      seen.push(...world.events.map((e) => e.type));
      world.events = [];
    }
    return seen.filter((t) => t === 'launch' || t === 'torpedo');
  };

  it('sinks a wooden ship with one salvo, and never hits the ship that fired it', () => {
    const { world, me, she } = setup('victory', { x: 400, z: 0, heading: 0 });
    me.cmd.torpedo = { x: 400, z: 0 };
    expect(run(world, 20)).toContain('torpedo');
    expect(she.status).not.toBe('fighting');
    expect(me.hull).toBe(1);
    expect(me.torpedoes).toBe(5);
  });

  it('needs several to sink a battleship', () => {
    const { world, me, she } = setup('yamato', { x: 400, z: 0, heading: 0 });
    me.cmd.torpedo = { x: 400, z: 0 };
    run(world, 15);
    expect(she.status).toBe('fighting');
    expect(she.hull).toBeLessThan(0.9);
  });

  it('cannot be fired ahead, while holding fire, or once they have all gone', () => {
    const { world, me } = setup('victory', { x: 0, z: -400, heading: 0 });
    me.cmd.torpedo = { x: 0, z: -400 };
    expect(run(world, 1)).toEqual([]);
    me.cmd.hold = true;
    me.cmd.torpedo = { x: 400, z: 0 };
    expect(run(world, 1)).toEqual([]);
    me.cmd.hold = false;
    for (let i = 0; i < 4; i++) {
      me.cmd.torpedo = { x: -400, z: 0 };
      run(world, 5);
    }
    expect(me.torpedoes).toBe(0);
  });
});

it('gives Dreadnought eight guns on either beam, and six ahead', () => {
  const s = SPECS.dreadnought;
  const guns = (rel: number) => s.decks.reduce((n, d) => n + (isBlind(s.turrets[d.mount!], rel) ? 0 : d.guns), 0);
  expect(guns(Math.PI / 2)).toBe(8);
  expect(guns(-Math.PI / 2)).toBe(8);
  expect(guns(0)).toBe(6);
});
