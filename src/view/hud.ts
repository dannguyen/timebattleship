import { worksOf } from './works';
import { AMMO, TUNING, type AmmoId } from '../sim/config';
import { sizeUp } from '../sim/intel';
import { clamp, wrap } from '../sim/math';
import { inIrons, noGo, portsShut, resolve, steamPower, underSteam, type Ship, type Side, type Wind } from '../sim/ship';
import { firesShell, halfWidth } from '../sim/specs';

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as unknown as T;
const NS = 'http://www.w3.org/2000/svg';
const deg = (r: number) => (r * 180) / Math.PI;

function svg(tag: string, attrs: Record<string, string | number>, parent: Element): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  parent.appendChild(e);
  return e;
}

/** A plan of the ship, bow to the left, that shows every gun, each mast, the rudder and water in the hold. */
class DeckPlan {
  private guns: Record<Side, SVGElement[]> = { [-1]: [], [1]: [] } as never;
  private masts: SVGElement[] = [];
  private hull: SVGElement;
  private water: SVGElement;
  private rudder: SVGElement;
  private wheels: [Side, SVGElement][] = [];
  private turrets: SVGElement[] = [];
  private mounts: SVGElement[] = [];
  private tower: SVGElement | null = null;

  constructor(
    host: Element,
    private ship: Ship,
    /** Somebody else's ship: you can see a gun is gone, but not whether it's loaded. */
    private rough = false,
  ) {
    host.replaceChildren();
    const s = ship.spec;
    const L = s.length;
    // Gun decks are drawn as rows, the lowest outermost.
    const rows = s.turrets.length ? 1 : s.decks.length;
    const tall = rows > 1 ? 2.3 : 3.2;
    const pad = 2.3 + tall * rows * 0.9;
    const root = svg('svg', { viewBox: `${-L / 2 - 4} ${-s.beam / 2 - pad} ${L + 8} ${s.beam + pad * 2}`, class: 'plan' }, host);
    const pts: string[] = [];
    for (let i = 0; i <= 40; i++) pts.push(`${L / 2 - (L * i) / 40 - L / 2 - L / 2 + (L * i) / 20},${halfWidth(s, L / 2 - (L * i) / 40)}`);
    const edge = pts.map((p) => p.split(',').map(Number));
    const d = `M${edge.map(([x, y]) => `${x},${y}`).join('L')}L${edge.reverse().map(([x, y]) => `${x},${-y}`).join('L')}Z`;
    this.hull = svg('path', { d, class: 'plan-hull' }, root);
    const clip = svg('clipPath', { id: `hull-${ship.id}` }, root);
    svg('path', { d }, clip);
    this.water = svg('rect', { x: -L / 2, width: L, y: s.beam / 2, height: 0, class: 'plan-water', 'clip-path': `url(#hull-${ship.id})` }, root);
    const gunY = (side: Side, f: number, deck: number) => {
      const out = halfWidth(s, f) - 0.9 + (rows - 1 - deck) * (tall + 0.35);
      return side > 0 ? out : -out - tall;
    };
    if (s.form === 'raft') {
      const t = s.turrets[0];
      const reach = L / 2 + t.f;
      const half = Math.min(s.beam / 2 - 0.6, Math.tan(t.blind) * reach);
      svg('path', { d: `M${-t.f} 0L${-t.f - half / Math.tan(t.blind)} ${-half}L${-L / 2 + 5} ${-half * 0.7}V${half * 0.7}L${-t.f - half / Math.tan(t.blind)} ${half}Z`, class: 'blind' }, root);
      svg('rect', { x: -s.pilotF - 1.7, y: -1.4, width: 3.4, height: 2.8, class: 'turret' }, root);
    }
    const works = worksOf(s);
    for (const b of works?.blocks.filter((k) => !k.foot) ?? []) svg('rect', { x: -b.to, width: b.to - b.from, y: -b.half, height: b.half * 2, class: 'works' }, root);
    const wide = s.beam * 0.1;
    if (s.house) this.tower = svg('rect', { x: works ? -works.bridge.f - wide : -14, width: works ? wide * 2 : 12, y: -wide, height: wide * 2, rx: 2, class: 'wheel' }, root);
    for (const m of s.secondary) this.mounts.push(svg('circle', { cx: -m.f, cy: m.s, r: m.radius * 0.8, class: 'wheel' }, root));
    // One set of guns, whichever side they serve, turning with the gunhouse.
    s.turrets.forEach((t, k) => {
      const house = svg('g', {}, root);
      svg('circle', { r: t.radius, class: 'turret' }, house);
      const mine = ship.guns[1].filter((g) => g.mount === k);
      const thick = s.form === 'raft' ? 1.1 : Math.min(2, t.radius * 0.35);
      mine.forEach((_, i) => {
        const y = (i - (mine.length - 1) / 2) * t.gap * 1.2;
        this.guns[1].push(svg('rect', { x: 0.5, y: y - thick / 2, width: t.radius + t.barrel + 0.8, height: thick, class: 'gun' }, house));
      });
      this.turrets.push(house);
    });
    if (!s.turrets.length) for (const side of [-1, 1] as const)
      for (const g of ship.guns[side])
        this.guns[side].push(
          svg('rect', { x: -g.f - 0.55, y: gunY(side, g.f, g.deck), width: 1.1, height: tall, class: 'gun' }, root),
        );
    if (s.steam) {
      const { wheelF, wheelR, funnelF } = s.steam;
      for (const side of wheelR ? ([-1, 1] as const) : []) {
        const y = halfWidth(s, wheelF) * side;
        this.wheels.push([side, svg('rect', { x: -wheelF - wheelR, width: wheelR * 2, y: side > 0 ? y - 0.4 : y - 2.4, height: 2.8, rx: 0.6, class: 'wheel' }, root)]);
      }
      for (const u of works?.funnels ?? [{ f: funnelF, r: s.form === 'steel' ? 4 : 1.5 }]) svg('circle', { cx: -u.f, cy: 0, r: u.r, class: 'funnel' }, root);
    }
    for (const m of s.masts) this.masts.push(svg('circle', { cx: -m.f, cy: 0, r: 1.7, class: 'mast' }, root));
    this.rudder = svg('rect', { x: L / 2, y: -0.45, width: 3, height: 0.9, class: 'rudder' }, root);
  }

  update() {
    const s = this.ship;
    for (const side of [-1, 1] as const)
      s.guns[side].forEach((g, i) => {
        const state = !g.alive ? 'lost' : this.rough ? 'ready' : g.deck === 0 && portsShut(s, side) ? 'shut' : g.timer <= 0 ? 'ready' : 'loading';
        const e = this.guns[side][i];
        if (!e) return;
        if (e.dataset.s !== state) e.dataset.s = state;
        e.style.opacity = state === 'loading' ? String(0.25 + 0.5 * clamp(1 - g.timer / s.spec.reload, 0, 1)) : '1';
      });
    // The plan has the bow to the left, so a relative bearing of zero points there.
    this.turrets.forEach((e, k) => e.setAttribute('transform', `translate(${-s.spec.turrets[k].f} ${s.spec.turrets[k].s ?? 0}) rotate(${180 - deg(wrap(s.turrets[k] - s.heading))}) scale(1 -1)`));
    s.masts.forEach((m, i) => (this.masts[i].dataset.s = !m.standing ? 'lost' : m.hp < 0.45 || m.sail < 0.5 ? 'hurt' : 'ok'));
    const grade = (hp: number) => (hp <= 0 ? 'lost' : hp < 0.6 ? 'hurt' : 'ok');
    this.mounts.forEach((e, i) => (e.dataset.s = grade(s.secondary[i].hp)));
    if (this.tower) this.tower.dataset.s = s.director < 0.3 ? 'lost' : s.director < 0.7 ? 'hurt' : 'ok';
    for (const [side, e] of this.wheels) e.dataset.s = s.wheels[side] <= 0 ? 'lost' : s.wheels[side] < 0.6 ? 'hurt' : 'ok';
    this.hull.style.fill = `color-mix(in oklab, var(--wound) ${Math.round((1 - s.hull) * 100)}%, ${s.spec.armour ? '#66727a' : 'var(--timber)'})`;
    const h = s.spec.beam * s.flood;
    this.water.setAttribute('y', String(s.spec.beam / 2 - h));
    this.water.setAttribute('height', String(h));
    this.rudder.setAttribute('transform', `rotate(${-s.rudder * 32} ${s.spec.length / 2} 0)`);
    this.rudder.dataset.s = s.rudderHp < 0.3 ? 'lost' : s.rudderHp < 0.75 ? 'hurt' : 'ok';
  }
}

export class Hud {
  private mine!: DeckPlan;
  /** What you know of each enemy: her plan and state as last seen, and when that was. */
  private known = new Map<Ship, { host: HTMLElement; plan: DeckPlan; lines: string[]; at: number | null }>();
  private enemies: Ship[] = [];
  private shown: Ship | null = null;
  private rose: { ship: Element; wedge: Element; wind: Element };
  private lines: { el: HTMLElement; until: number }[] = [];

  constructor(private pickAmmo: (a: AmmoId) => void) {
    const r = $('#rose');
    svg('circle', { r: 46, class: 'rose-ring' }, r);
    for (let i = 0; i < 16; i++) svg('line', { y1: -46, y2: i % 4 ? -42 : -38, transform: `rotate(${i * 22.5})`, class: 'rose-tick' }, r);
    const wedge = svg('path', { class: 'rose-nogo' }, r);
    const wind = svg('path', { d: 'M0 -26L-7 -44L0 -40L7 -44Z', class: 'rose-wind' }, r);
    const ship = svg('path', { d: 'M0 -24C7 -12 7 8 4.5 20L-4.5 20C-7 8 -7 -12 0 -24Z', class: 'rose-ship' }, r);
    this.rose = { ship, wedge, wind };
  }

  load(player: Ship, enemies: Ship[]) {
    this.mine = new DeckPlan($('#my-plan'), player);
    const a = noGo(player.spec);
    this.rose.wedge.setAttribute('d', `M0 0L${-Math.sin(a) * 45} ${-Math.cos(a) * 45}A45 45 0 0 1 ${Math.sin(a) * 45} ${-Math.cos(a) * 45}Z`);
    const all = player.spec.decks.every((d) => d.shell);
    $('#ammo').replaceChildren(
      ...player.spec.ammo.map((id, i) => {
        // Shell guns fire shell in place of round shot.
        const shell = id === 'round' && firesShell(player.spec);
        const name = shell ? 'Shell' : AMMO[id].name.replace(/ ?(shot|shell|incendiary)$/, '');
        const b = document.createElement('button');
        b.dataset.ammo = id;
        b.innerHTML = `<kbd>${i + 1}</kbd><b>${name}</b>`;
        b.title = shell ? `${all ? 'Shell' : 'Shell and solid shot'}. Bursts inside, starts fires` : `${AMMO[id].name}. ${AMMO[id].use}`;
        b.onclick = () => this.pickAmmo(id);
        // iOS sends no click for a second finger, so react to the touch itself.
        b.onpointerdown = () => this.pickAmmo(id);
        return b;
      }),
    );
    if (player.spec.torpedoes) {
      const b = document.createElement('button');
      b.id = 'tubes';
      b.title = 'Fire a salvo of torpedoes at the ship you are looking at (R)';
      b.innerHTML = '<kbd>R</kbd><b>Torpedoes</b> <span></span>';
      b.onclick = () => (b.blur(), this.fireTubes());
      $('#ammo').append(b);
    }
    $('#my-name').textContent = player.name;
    this.enemies = enemies;
    this.shown = null;
    this.known.clear();
    const many = enemies.length > 1;
    $('#foe-fleet').hidden = !many;
    $('#foe-fleet').classList.toggle('dense', enemies.length > 20);
    $('#foe-fleet').replaceChildren(...enemies.map(() => document.createElement('i')));
    $('#pointers').replaceChildren(...enemies.map(() => document.createElement('b')));
    $('#log').replaceChildren();
    this.lines = [];
  }

  /** Set by the game. */
  fireTubes = () => {};

  orders(text: string, holding: boolean) {
    const e = $('#orders');
    if (e.textContent !== text) e.textContent = text;
    e.classList.toggle('hold', holding);
  }

  say(text: string, tone: 'good' | 'bad' | 'plain' = 'plain') {
    const last = this.lines[this.lines.length - 1];
    if (last?.el.textContent === text) {
      last.until = performance.now() + 6500;
      return;
    }
    const el = document.createElement('p');
    el.textContent = text;
    el.className = tone;
    $('#log').append(el);
    this.lines.push({ el, until: performance.now() + 6500 });
    while (this.lines.length > 3) this.lines.shift()!.el.remove();
  }

  private file(s: Ship) {
    let f = this.known.get(s);
    if (!f) {
      const host = document.createElement('div');
      this.known.set(s, (f = { host, plan: new DeckPlan(host, s, true), lines: [], at: null }));
    }
    return f;
  }

  /** You've had a good look at her. Until the next one, this is what you know. */
  observe(s: Ship, time: number) {
    const f = this.file(s);
    f.plan.update();
    f.lines = sizeUp(s);
    f.at = time;
  }

  /** Puts one enemy's plan and name in the corner panel. */
  private show(enemy: Ship) {
    if (this.shown === enemy) return;
    this.shown = enemy;
    $('#foe-plan').replaceChildren(this.file(enemy).host);
    $('#foe-name').textContent = enemy.name;
    $('#foe-rate').textContent = enemy.spec.rate;
  }

  /** What the crew are doing about the course you set, in place of the point of sailing. */
  course: string | null = null;

  update(player: Ship, enemy: Ship, wind: Wind, time: number) {
    const tubes = document.querySelector<HTMLButtonElement>('#tubes');
    if (tubes) {
      tubes.querySelector('span')!.textContent = String(player.torpedoes);
      tubes.disabled = player.torpedoes === 0;
    }
    this.show(enemy);
    this.enemies.forEach((e, i) => {
      const pip = $('#foe-fleet').children[i] as HTMLElement;
      const state = e.status !== 'fighting' ? 'beaten' : e === enemy ? 'target' : 'fighting';
      if (pip && pip.dataset.s !== state) pip.dataset.s = state;
    });
    const now = performance.now();
    while (this.lines.length && this.lines[0].until < now) this.lines.shift()!.el.remove();
    this.mine.update();

    this.rose.ship.setAttribute('transform', `rotate(${deg(player.heading)})`);
    this.rose.wedge.setAttribute('transform', `rotate(${deg(wind.from)})`);
    this.rose.wind.setAttribute('transform', `rotate(${deg(wind.from)})`);
    const irons = inIrons(player, wind);
    const off = Math.abs(deg(wrap(wind.from - player.heading)));
    const tight = deg(noGo(player.spec));
    const steaming = underSteam(player);
    (this.rose.wedge as SVGElement).style.display = steaming ? 'none' : '';
    $('#point').textContent = this.course ?? (steaming ? (player.sail > 0.3 ? 'Steam and sail' : 'Under steam') : irons ? 'In irons' : off < tight ? 'Too near the wind' : off < Math.min(78, tight + 22) ? 'Close-hauled' : off < 105 ? 'Beam reach' : off < 155 ? 'Broad reach' : 'Running');
    $('#point').classList.toggle('alarm', !this.course && !steaming && off < tight);
    $('#speed').textContent = `${player.speed < 0 ? '−' : ''}${Math.abs(player.speed).toFixed(1)} kn`;

    document.querySelectorAll<HTMLElement>('#sails i').forEach((e, i) => {
      e.classList.toggle('on', i < player.cmd.sail);
    });
    $('#sail-name').textContent = (!player.masts.length ? TUNING.steam.mastless : steamPower(player) > 0.3 ? TUNING.steam : TUNING.sailing).levelNames[player.cmd.sail];
    document.querySelectorAll<HTMLElement>('#ammo button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ammo === player.cmd.ammo)));

    $('#my-resolve').style.width = `${resolve(player) * 100}%`;
    const trouble = player.fire > 0.08 ? ', on fire' : player.flood > 0.12 ? ', flooding' : '';
    $('#my-crew').textContent = `${player.crew} men${trouble}`;
    $('#my-crew').classList.toggle('alarm', !!trouble);
    const { lines, at } = this.file(enemy);
    const old = at === null ? 0 : time - at;
    const age = old < 3 ? '' : old < 90 ? `${Math.round(old / 5) * 5 || 5} s ago` : `${Math.round(old / 60)} min ago`;
    $('#foe-report').textContent = at === null ? 'Not looked over yet' : lines[0];
    $('#foe-age').textContent = age;
    $('#foe-more').textContent = lines.slice(1).join('. ');
    $('#foe').classList.toggle('stale', at === null || old > 30);
    $('#foe-range').textContent = `${Math.round(Math.hypot(enemy.x - player.x, enemy.z - player.z))} m`;
  }

  /** A pointer at the screen edge for every enemy out of view, and one over the ship you're aiming at. */
  track(target: Ship, project: (s: Ship) => { x: number; y: number }, player: Ship) {
    // Stay clear of the status line.
    const padX = Math.min(70, innerWidth * 0.3);
    // A pointer each for a big fleet would be a hedgehog, so only the nearest get one.
    const far = (s: Ship) => Math.hypot(s.x - player.x, s.z - player.z);
    const cut = this.enemies.filter((s) => s.status === 'fighting').map(far).sort((a, b) => a - b)[7] ?? Infinity;
    const padY = Math.min(110, innerHeight * 0.25);
    const cx = innerWidth / 2;
    const cy = innerHeight / 2;
    this.enemies.forEach((s, i) => {
      const e = $('#pointers').children[i] as HTMLElement;
      const p = project(s);
      const inside = p.x > 0 && p.x < innerWidth && p.y > 0 && p.y < innerHeight;
      const marked = s === target && this.enemies.length > 1;
      e.hidden = s.status !== 'fighting' || (inside && !marked) || (s !== target && far(s) > cut);
      if (e.hidden) return;
      e.dataset.s = s === target ? 'target' : 'other';
      if (inside) {
        e.style.transform = `translate(${p.x}px, ${p.y - 62}px) rotate(90deg)`;
        return;
      }
      const dx = p.x - cx;
      const dy = p.y - cy;
      const k = Math.min((cx - padX) / Math.abs(dx || 1), (cy - padY) / Math.abs(dy || 1));
      e.style.transform = `translate(${cx + dx * k}px, ${cy + dy * k}px) rotate(${Math.atan2(dy, dx)}rad) scale(${s === target ? 1 : 0.72})`;
    });
  }
}
