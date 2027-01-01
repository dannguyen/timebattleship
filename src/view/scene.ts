import * as THREE from 'three';
import { AMMO, TUNING, type AmmoId } from '../sim/config';
import type { Solution } from '../sim/gunnery';
import { clamp, forward, starboard } from '../sim/math';
import { longArm, maxRange, type Ship, type Side } from '../sim/ship';
import type { Era } from '../sim/specs';
import type { World, WorldEvent } from '../sim/world';
import { PLUNGE } from '../sim/death';
import { Lifeboats } from './lifeboats';
import { Debris } from './debris';
import { Ocean } from './ocean';
import { Particles } from './particles';
import { ShipModel, type Livery } from './shipModel';
import type { Sound } from './audio';

/** By era, then by team. Ochre, varnish and painted upperworks give way to black with gun-deck stripes. */
const LIVERIES: Record<Era, Livery[]> = {
  1: [
    { hull: '#b98535', stripe: '#cf9c48', wale: '#1b1917', trim: '#24507c', sail: '#eee2c6', flag: ['#1e4f86', '#f4ead0'] },
    { hull: '#7d3f22', stripe: '#96502b', wale: '#1b1513', trim: '#b02c22', sail: '#d8c8a9', flag: ['#b3271e', '#f0c542'] },
  ],
  2: [
  { hull: '#1d1f24', wale: '#1d1f24', stripe: '#d09a3e', trim: '#2f5d73', sail: '#f1e6cb', flag: ['#1e4f86', '#f4ead0'] },
  { hull: '#2a1b18', wale: '#2a1b18', stripe: '#a8362b', trim: '#e2d3b0', sail: '#dccdb0', flag: ['#b3271e', '#f0c542'] },
  ],
  // The Japanese called them the Black Ships.
  3: [
    { hull: '#131417', wale: '#131417', stripe: '#e4dcc8', trim: '#131417', sail: '#f4ecd8', flag: ['#1e4f86', '#f4ead0'] },
    { hull: '#16110f', wale: '#16110f', stripe: '#cdbb98', trim: '#7d241c', sail: '#dccdb0', flag: ['#b3271e', '#f0c542'] },
  ],
  4: [
    { hull: '#25282b', wale: '#25282b', stripe: '#3a3e42', trim: '#4a4f54', sail: '#f4ecd8', flag: ['#1e4f86', '#f4ead0'] },
    { hull: '#2c2624', wale: '#2c2624', stripe: '#453b37', trim: '#7d241c', sail: '#dccdb0', flag: ['#b3271e', '#f0c542'] },
  ],
  5: [
    { hull: '#6f787d', wale: '#6f787d', stripe: '#596166', trim: '#838c90', sail: '#f4ecd8', flag: ['#1e4f86', '#f4ead0'] },
    { hull: '#6b6862', wale: '#6b6862', stripe: '#56534e', trim: '#857f74', sail: '#dccdb0', flag: ['#b3271e', '#f0c542'] },
  ],
};

const PITCH = 50 * (Math.PI / 180);
const MAX_SHOTS = 4000;

export class Scene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(30, 1, 10, 9000);
  /** The target view: a second camera over the enemy, drawn into a corner panel. */
  private spotter = new THREE.PerspectiveCamera(30, 1, 10, 3000);
  private spotFocus = new THREE.Vector3();
  private spot: DOMRect | null = null;
  private lead: THREE.Mesh;
  /** Where the guns have been ordered to point, and where a finger is about to order them. */
  private laid = cross(0.95);
  private proposal = cross(0.5);
  private scene = new THREE.Scene();
  private sun = new THREE.DirectionalLight(0xffe2b8, 3.1);
  private ocean = new Ocean();
  private models = new Map<number, ShipModel>();
  private smoke = new Particles({ capacity: 9000, ragged: 0.8, order: 5 });
  private foam = new Particles({ capacity: 7000, ragged: 1.1, order: 1, flat: true });
  private spray = new Particles({ capacity: 5000, ragged: 0.5, order: 4 });
  private flash = new Particles({ capacity: 3000, ragged: 0.4, order: 6, additive: true });
  private debris = new Debris(matchMedia('(pointer: coarse)').matches ? 700 : 6000);
  private boats = new Lifeboats();
  private shots: THREE.InstancedMesh;
  private aim = new AimOverlay();
  private focus = new THREE.Vector3();
  private shake = 0;
  private wakeClock = 0;
  private calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private handheld = matchMedia('(pointer: coarse)').matches;
  zoom = 480;
  /** A battleship is five times the length of a frigate and fights ten times as far off. */
  private vast = false;
  private zoomNow = 620;
  /** Narrow screens stand further off, so both ships still fit across. */
  private standoff = 1;

  constructor(
    canvas: HTMLCanvasElement,
    private sound: Sound,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    // Broken hulls are cut in two with these.
    this.renderer.localClippingEnabled = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.scene.background = new THREE.Color(0x12343d);

    this.scene.add(new THREE.HemisphereLight(0xbcd8e0, 0x24403f, 1.5));
    this.sun.castShadow = true;
    const shadows = matchMedia('(pointer: coarse)').matches ? 2048 : 4096;
    this.sun.shadow.mapSize.set(shadows, shadows);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.5;
    this.scene.add(this.sun, this.sun.target);

    const ball = new THREE.SphereGeometry(0.55, 8, 6).scale(1, 1, 2.6);
    this.shots = new THREE.InstancedMesh(ball, new THREE.MeshBasicMaterial({ color: 0x0b0b0d }), MAX_SHOTS);
    this.shots.frustumCulled = false;
    this.scene.add(this.ocean.mesh, this.shots, this.debris.mesh, this.boats.group, this.foam.mesh, this.spray.mesh, this.smoke.mesh, this.flash.mesh, this.aim.group);
    this.lead = new THREE.Mesh(
      new THREE.RingGeometry(0.72, 1, 4, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xe3a53c, transparent: true, opacity: 0.95, depthTest: false, side: THREE.DoubleSide }),
    );
    this.lead.renderOrder = 3;
    this.scene.add(this.lead, this.laid, this.proposal);
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  private resize() {
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.camera.aspect = innerWidth / innerHeight;
    this.standoff = clamp(1.15 / this.camera.aspect, 1, 2);
    this.camera.updateProjectionMatrix();
  }

  load(world: World, subject: Ship) {
    for (const m of this.models.values()) {
      this.scene.remove(m.root);
      m.dispose();
    }
    this.models.clear();
    for (const p of [this.smoke, this.foam, this.spray, this.flash]) p.clear();
    this.debris.clear();
    this.boats.clear();
    this.ocean.reset();
    // A fleet action shares the same smoke budget.
    this.puffs = clamp(13 - world.ships.length, world.ships.length > 25 ? 3 : 5, 11);
    for (const ship of world.ships) {
      const m = new ShipModel(ship, LIVERIES[ship.spec.era][ship.team % 2]);
      this.models.set(ship.id, m);
      this.scene.add(m.root);
    }
    this.focus.set(subject.x, 0, subject.z);
    const vast = longArm(subject.spec);
    if (vast !== this.vast) {
      this.vast = vast;
      this.zoom = vast ? 1300 : 480;
      this.zoomNow = this.zoom * this.standoff;
    }
  }

  zoomBy(k: number) {
    this.zoom = clamp(this.zoom * k, this.vast ? 130 : 90, this.vast ? 4000 : 1400);
  }

  /** How near a ship you have to point to mean her. */
  get reach() {
    return Math.max(70, this.zoomNow * 0.09);
  }

  /** Shows the target view in this part of the window, or puts it away. */
  setSpot(rect: DOMRect | null, on: Ship) {
    if (rect && !this.spot) this.spotFocus.set(on.x, 0, on.z);
    this.spot = rect;
  }

  inSpot(px: number, py: number) {
    const b = this.spot;
    return !!b && px >= b.left && px <= b.right && py >= b.top && py <= b.bottom;
  }

  /** Marks where to aim for the shells to meet her. */
  showLead(at: { x: number; z: number } | null) {
    this.lead.visible = !!at;
    if (at) this.lead.position.set(at.x, 1, at.z);
  }

  showLaid(at: { x: number; z: number } | null, next: { x: number; z: number } | null) {
    for (const [o, p] of [[this.laid, at], [this.proposal, next]] as const) {
      o.visible = !!p;
      if (p) o.position.set(p.x, 1, p.z);
    }
  }

  /** Where a screen point meets the sea, through whichever view it is in. */
  pick(px: number, py: number): { x: number; z: number } {
    const b = this.inSpot(px, py) ? this.spot! : { left: 0, top: 0, width: innerWidth, height: innerHeight };
    const ndc = new THREE.Vector2(((px - b.left) / b.width) * 2 - 1, 1 - ((py - b.top) / b.height) * 2);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, b === this.spot ? this.spotter : this.camera);
    const { origin: o, direction: d } = ray.ray;
    const t = d.y < -0.01 ? -o.y / d.y : 2000;
    return { x: o.x + d.x * t, z: o.z + d.z * t };
  }

  /** Screen position of a point on the sea, in pixels. */
  project(x: number, z: number, y = 0) {
    const p = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: ((p.x + 1) / 2) * innerWidth, y: ((1 - p.y) / 2) * innerHeight };
  }

  handle(events: WorldEvent[], world: World, playerId: number) {
    for (const e of events) {
      if (e.type === 'gun') {
        this.fireGun(e.x, e.y, e.z, e.bearing, e.gun < 0 ? 0.8 : bulk(e.weight));
        if (e.weight > 500) this.sound.explosion(this.earshot(e.x, e.z) + 250);
        this.models.get(e.ship.id)?.kick(e.side, e.gun);
        this.sound.gun(this.earshot(e.x, e.z));
        if (e.ship.id === playerId) this.shake = Math.min(1, this.shake + 0.09);
      } else if (e.type === 'splash') {
        this.splash(e.x, e.z, e.big ? bulk(e.weight) : 0.35);
        if (e.big) this.sound.splash(this.earshot(e.x, e.z));
      } else if (e.type === 'hit') {
        this.splinters(e.x, e.y, e.z, e.result.kind, world);
        this.smash(e);
        if (e.result.exploded) this.blast(e.x, e.y + 1, e.z, bulk(e.weight));
        if (e.result.exploded && e.weight > 500) this.sound.explosion(this.earshot(e.x, e.z));
        if (e.result.kind !== 'rig' && e.result.kind !== 'deck') e.result.kind === 'armour' ? this.sound.clang(this.earshot(e.x, e.z)) : this.sound.hit(this.earshot(e.x, e.z));
        if (e.ship.id === playerId && e.result.kind !== 'deck') this.shake = Math.min(1, this.shake + 0.12);
      } else if (e.type === 'airburst') {
        this.shower(e.x, e.y, e.z);
        this.sound.hit(this.earshot(e.x, e.z));
      } else if (e.type === 'burst') {
        this.blast(e.x, e.y, e.z, e.size);
        if (!e.ship.spec.armour) {
          const a = Math.random() * Math.PI * 2;
          this.debris.shatter({ x: e.x, y: e.y, z: e.z, dx: Math.cos(a), dz: Math.sin(a), count: Math.ceil(16 * e.size), long: 6, speed: 15, last: 2, paint: this.paintOf(e.ship) });
        }
        this.sound.explosion(this.earshot(e.x, e.z) * 0.4);
      } else if (e.type === 'plunge') {
        this.sound.timber(this.earshot(e.ship.x, e.ship.z));
      } else if (e.type === 'sunk') {
        // The sea closes over her, and things keep coming up.
        const L = e.ship.spec.length;
        for (let i = 0; i < 5; i++) this.splash(e.ship.x + (Math.random() - 0.5) * L * 0.5, e.ship.z + (Math.random() - 0.5) * L * 0.5, 2.5);
        if (!e.ship.spec.armour)
          for (let i = 0; i < 6; i++) {
            const a = Math.random() * Math.PI * 2;
            this.debris.shatter({ x: e.ship.x + Math.cos(a) * L * 0.2, y: 1, z: e.ship.z + Math.sin(a) * L * 0.2, dx: Math.cos(a), dz: Math.sin(a), count: 14, long: 9, speed: 5, last: 6, paint: this.paintOf(e.ship) });
          }
      } else if (e.type === 'explode') {
        for (let i = 0; i < 7; i++) {
          const q = (i / 6 - 0.5) * e.ship.spec.length * 0.8;
          const f = forward(e.ship.heading);
          const a = Math.random() * Math.PI * 2;
          if (!e.ship.spec.armour)
            this.debris.shatter({
              x: e.ship.x + f.x * q, y: 5, z: e.ship.z + f.z * q, dx: Math.cos(a), dz: Math.sin(a),
              count: this.handheld ? 22 : 45, long: 13, speed: 36, last: 4, paint: this.paintOf(e.ship),
            });
          this.blast(e.ship.x + f.x * q, 6 + Math.random() * 8, e.ship.z + f.z * q, 4);
        }
        this.sound.explosion(this.earshot(e.ship.x, e.ship.z));
        this.shake = 1.4;
      } else if (e.type === 'mast' || e.type === 'collide') {
        const at = e.type === 'mast' ? e.ship : e;
        this.sound.timber(this.earshot(at.x, at.z));
        if (e.type === 'mast' && !e.ship.blownUp) {
          // The mast tears out a shower of wood where it breaks.
          const f = forward(e.ship.heading);
          const m = e.ship.spec.masts[e.index].f;
          for (const k of [-1, 1])
            this.debris.shatter({ x: e.ship.x + f.x * m, y: e.ship.spec.deckHeight + 3, z: e.ship.z + f.z * m, dx: -f.z * k, dz: f.x * k, count: 16, long: 6.5, speed: 13, paint: '#9a6b3c' });
        } else if (e.type === 'collide' && e.force > 1.5) {
          const soft = e.a.spec.armour ? e.b : e.a;
          if (!soft.spec.armour)
            this.debris.shatter({ x: e.x, y: 4, z: e.z, dx: e.x - soft.x, dz: e.z - soft.z, count: Math.min(40, 6 + e.force * 2), long: 5, speed: 9 + Math.min(12, e.force), paint: this.paintOf(soft) });
        }
      }
    }
  }

  private puffs = 11;
  private earshot = (x: number, z: number) => Math.hypot(x - this.focus.x, z - this.focus.z);

  /** A Type 3 shell opening: a cone of burning fragments falling on everything below. */
  private shower(x: number, y: number, z: number) {
    const r = Math.random;
    this.flash.add({ x, y, z, life: 0.25, size: 14, grow: 20, alpha: 1, color: [1, 0.85, 0.6] });
    for (let i = 0; i < 55; i++) {
      const a = r() * Math.PI * 2;
      const out = Math.sqrt(r()) * 42;
      this.flash.add({
        x, y, z, vx: Math.cos(a) * out, vy: 6 - r() * 12, vz: Math.sin(a) * out, gravity: 9, drag: 0.25,
        life: 1.3 + r() * 1.1, size: 1.5, grow: -0.4, alpha: 1, color: [1, 0.55 + r() * 0.35, 0.25],
      });
    }
    for (let i = 0; i < 8; i++)
      this.smoke.add({ x, y, z, vx: (r() - 0.5) * 30, vy: r() * 5, vz: (r() - 0.5) * 30, drag: 1.2, windage: 0.8, life: 4 + r() * 3, size: 4, grow: 9, alpha: 0.4, color: [0.8, 0.79, 0.76], fadeIn: 0.04 });
  }

  /** `k` is the size of the gun: 1 for anything a wooden ship carried. */
  private fireGun(x: number, y: number, z: number, brg: number, k = 1) {
    const dx = Math.sin(brg);
    const dz = -Math.cos(brg);
    const r = Math.random;
    this.flash.add({ x: x + dx * 2, y, z: z + dz * 2, life: 0.13 * Math.sqrt(k), size: 3.4 * k, grow: 2 * k, alpha: 1, color: [1, 0.72, 0.3] });
    this.flash.add({ x: x + dx * 5 * k, y, z: z + dz * 5 * k, life: 0.09 * Math.sqrt(k), size: 2.2 * k, grow: 2 * k, alpha: 0.9, color: [1, 0.55, 0.16] });
    for (let i = 0; i < this.puffs * (k > 1 ? 2 : 1); i++) {
      const push = (8 + r() * 42) * k;
      const g = 0.8 + r() * 0.16;
      this.smoke.add({
        x: x + dx * (1 + r() * 3),
        y: y + r(),
        z: z + dz * (1 + r() * 3),
        vx: dx * push + (r() - 0.5) * 7 * k,
        vy: r() * 2.5 * k,
        vz: dz * push + (r() - 0.5) * 7 * k,
        drag: 2.3,
        windage: 0.75,
        life: 4.5 + r() * 6.5,
        size: (1.2 + r() * 1.4) * k,
        grow: (6 + r() * 7) * Math.sqrt(k),
        alpha: 0.3 + r() * 0.16,
        color: [g, g * 0.97, g * 0.91],
        fadeIn: 0.03,
      });
    }
  }

  private blast(x: number, y: number, z: number, k: number) {
    const r = Math.random;
    this.flash.add({ x, y, z, life: 0.16 + 0.1 * k, size: 3 * k, grow: 5 * k, alpha: 1, color: [1, 0.66, 0.24] });
    for (let i = 0; i < 6 + 5 * k; i++) {
      const g = 0.12 + r() * 0.22;
      this.smoke.add({
        x, y, z, vx: (r() - 0.5) * 16 * k, vy: 2 + r() * 7 * k, vz: (r() - 0.5) * 16 * k, drag: 1.6, windage: 0.7,
        life: 2.5 + r() * 3 * Math.sqrt(k), size: 1.3 * k, grow: 4 * k, alpha: 0.55, color: [g, g * 0.95, g * 0.9], fadeIn: 0.04,
      });
      this.spray.add({
        x, y, z, vx: (r() - 0.5) * 32 * Math.sqrt(k), vy: 6 + r() * 16 * Math.sqrt(k), vz: (r() - 0.5) * 32 * Math.sqrt(k), gravity: 15,
        life: 1 + r() * 1.4, size: 0.4 + r() * 0.35 * k, grow: 0, alpha: 1, color: r() < 0.4 ? [1, 0.5, 0.14] : [0.3, 0.2, 0.12],
      });
    }
  }

  private splash(x: number, z: number, k: number) {
    const r = Math.random;
    const y = this.ocean.height(x, z);
    const wide = Math.max(1, k);
    for (let i = 0; i < 9 * k + 1; i++)
      this.spray.add({
        x: x + (r() - 0.5) * 1.5 * wide,
        y,
        z: z + (r() - 0.5) * 1.5 * wide,
        vx: (r() - 0.5) * 4 * wide,
        vy: (9 + r() * 13) * (k > 1 ? 1 + (k - 1) * 0.32 : 0.5 + k * 0.5),
        vz: (r() - 0.5) * 4 * wide,
        gravity: 14,
        life: (1.1 + r() * 0.7) * (k > 1 ? 1.7 : 1),
        size: (0.7 + r() * 0.5) * wide,
        grow: 1.9 * k,
        alpha: 0.62,
        color: [0.88, 0.94, 0.94],
      });
    this.foam.add({ x, y: y + 0.4, z, life: 3.5, size: 1, grow: 5 * k, alpha: 0.6, color: [0.8, 0.88, 0.88] });
  }

  private paintOf = (s: Ship) => LIVERIES[s.spec.era][s.team % 2].hull;

  /** Shot going through a wooden side throws planking outwards, and far more of it if a shell bursts. */
  private smash({ ship, x, y, z, result, weight }: Extract<WorldEvent, { type: 'hit' }>) {
    if (ship.spec.armour || result.kind === 'deck' || result.kind === 'armour') return;
    const heft = bulk(weight);
    const share = this.handheld ? 0.5 : 1;
    const out = { x, y: Math.max(1, y), z, dx: x - ship.x, dz: z - ship.z, paint: this.paintOf(ship) };
    if (result.kind === 'rig') {
      if (weight > 15) this.debris.shatter({ ...out, count: 2, long: 1.8, speed: 7, paint: '#9a6b3c' });
      return;
    }
    // Out from the side she was hit on, not along the keel.
    if (result.kind !== 'rake') {
      const o = starboard(ship.heading);
      const side = Math.sign(out.dx * o.x + out.dz * o.z) || 1;
      out.dx = o.x * side;
      out.dz = o.z * side;
    }
    const n = result.kind === 'glance' ? 4 : result.kind === 'rake' ? 20 : 12;
    this.debris.shatter({ ...out, count: Math.ceil(n * share * heft), long: (result.kind === 'glance' ? 2.2 : 4.4) * Math.sqrt(heft), speed: 13 * Math.sqrt(heft) });
    // A burst throws the deck up too, every way at once.
    if (result.exploded)
      for (const k of [1, -1]) this.debris.shatter({ ...out, y: ship.spec.deckHeight, dx: out.dx * k, dz: out.dz * k, count: Math.ceil(16 * share * heft), long: 5.5 * Math.sqrt(heft), speed: 16 * Math.sqrt(heft) });
    // Dust and powdered timber.
    for (let i = 0; i < (result.kind === 'glance' ? 1 : 3); i++)
      this.smoke.add({
        x, y, z, vx: out.dx * 0.1 + (Math.random() - 0.5) * 6, vy: 2 + Math.random() * 3, vz: out.dz * 0.1 + (Math.random() - 0.5) * 6, drag: 1.5, windage: 0.6,
        life: 1.2 + Math.random() * 1.3, size: 0.9 * heft, grow: 3.5 * heft, alpha: 0.34, color: [0.7, 0.57, 0.4], fadeIn: 0.05,
      });
  }

  private splinters(x: number, y: number, z: number, kind: string, world: World) {
    const r = Math.random;
    const cloth = kind === 'rig';
    if (kind === 'steel')
      for (let i = 0; i < 3; i++)
        this.smoke.add({ x, y, z, vx: (r() - 0.5) * 8, vy: 2 + r() * 4, vz: (r() - 0.5) * 8, drag: 1.2, windage: 0.6, life: 1.6 + r() * 1.6, size: 1.2, grow: 4, alpha: 0.45, color: [0.28, 0.28, 0.29], fadeIn: 0.05 });
    if (kind === 'armour' || kind === 'steel') {
      for (let i = 0; i < 10; i++)
        this.flash.add({ x, y, z, vx: (r() - 0.5) * 34, vy: 3 + r() * 16, vz: (r() - 0.5) * 34, gravity: 16, life: 0.35 + r() * 0.45, size: 0.55, grow: -0.5, alpha: 1, color: [1, 0.75, 0.35] });
      return;
    }
    const n = kind === 'deck' ? 2 : kind === 'rake' ? 14 : cloth ? 4 : 9;
    for (let i = 0; i < n; i++) {
      const g = r();
      this.spray.add({
        x,
        y,
        z,
        vx: (r() - 0.5) * 20,
        vy: 3 + r() * 11,
        vz: (r() - 0.5) * 20,
        gravity: cloth ? 7 : 15,
        life: 0.9 + r() * 0.8,
        size: 0.28 + r() * 0.42,
        grow: 0,
        alpha: 1,
        color: cloth ? [0.9, 0.85, 0.72] : [0.42 + g * 0.3, 0.27 + g * 0.2, 0.13 + g * 0.1],
      });
    }
    if (kind === 'hull' || kind === 'rake') {
      this.smoke.add({
        x, y, z, vy: 1.5, drag: 1, windage: 0.5, life: 2.2, size: 1, grow: 4, alpha: 0.38, color: [0.42, 0.36, 0.3],
        vx: world.wind.strength, vz: 0,
      });
    }
  }

  private wakes(world: World, dt: number) {
    this.wakeClock += dt;
    if (this.wakeClock < 0.09) return;
    this.wakeClock = 0;
    const r = Math.random;
    const foam = (x: number, z: number, vx: number, vz: number, k: number, life: number, size: number, grow: number) =>
      this.foam.add({
        x: x + (r() - 0.5), y: this.ocean.height(x, z) + 0.35, z: z + (r() - 0.5),
        vx, vz, drag: 0.7, life: life * (0.8 + r() * 0.4), size, grow, alpha: 0.5 * k, color: [0.72, 0.83, 0.84], fadeIn: 0.08,
      });
    for (const s of world.ships) {
      if (s.status === 'sunk') continue;
      const f = forward(s.heading);
      const o = starboard(s.heading);
      const L = s.spec.length / 2;
      const B = s.spec.beam / 2;
      const k = clamp(Math.abs(s.speed) / 9, 0, 1);
      const end = s.speed >= 0 ? 1 : -1;
      if (k > 0.05) {
        for (const side of [-1, 1]) {
          const bx = s.x + f.x * L * 0.86 * end + o.x * side * B * 0.5;
          const bz = s.z + f.z * L * 0.86 * end + o.z * side * B * 0.5;
          foam(bx, bz, o.x * side * 4.2 * k, o.z * side * 4.2 * k, k, 3.2, 0.8, 2.6);
          const mx = s.x + f.x * L * (r() * 1.6 - 1) + o.x * side * B * 1.02;
          const mz = s.z + f.z * L * (r() * 1.6 - 1) + o.z * side * B * 1.02;
          foam(mx, mz, o.x * side, o.z * side, k * 0.6, 2.2, 0.7, 1.5);
        }
        foam(s.x - f.x * L * end, s.z - f.z * L * end, 0, 0, k, 9, B * 0.5, B * 0.75);
      }
      const steam = s.spec.steam;
      if (steam && s.status === 'fighting') {
        for (const side of [-1, 1] as const) {
          if (!steam.wheelR || s.wheels[side] <= 0 || s.engine < 0.1) continue;
          const q = steam.wheelF - steam.wheelR * 0.8;
          const w = side * (B + 1.6);
          foam(s.x + f.x * q + o.x * w, s.z + f.z * q + o.z * w, -f.x * 3, -f.z * 3, s.engine, 5.5, 1.3, 1.8);
        }
        const g = 0.07 + r() * 0.07;
        if (s.engine > 0.05)
          this.smoke.add({
            x: s.x + f.x * steam.funnelF, y: s.spec.deckHeight + { raft: 2.2, steel: 24, timber: 12 }[s.spec.form], z: s.z + f.z * steam.funnelF,
            vx: f.x * s.speed, vy: 5, vz: f.z * s.speed, drag: 0.5, windage: 0.9, life: 6 + r() * 3, size: s.spec.form === 'steel' ? 3.5 : 1.1, grow: 6,
            alpha: 0.34 * (0.3 + 0.7 * s.engine), color: [g, g, g * 1.05], fadeIn: 0.04,
          });
      }
      // The sea puts the flames out as it comes over the deck.
      const dry = s.death ? clamp((0.78 - s.death.progress) / 0.16, 0, 1) : 1;
      if (s.fire > 0.03 && dry > 0)
        for (let i = 0; i < (1 + s.fire * 7) * dry; i++) {
          const q = (r() * 1.5 - 0.8) * L * Math.min(1, 0.35 + s.fire);
          const w = (r() - 0.5) * B * 1.4;
          const [x, z] = [s.x + f.x * q + o.x * w, s.z + f.z * q + o.z * w];
          this.flash.add({ x, y: s.spec.deckHeight + 0.5, z, vy: 5 + r() * 4, life: 0.6 + r() * 0.6, size: 3.4, grow: -1.6, alpha: 0.6, color: [1, 0.2 + r() * 0.2, 0.02], fadeIn: 0.15 });
          const g = 0.06 + r() * 0.08;
          if (r() < 0.5)
            this.smoke.add({ x, y: s.spec.deckHeight + 3, z, vy: 7, drag: 0.35, windage: 0.85, life: 5 + r() * 3, size: 1.6, grow: 8, alpha: 0.4, color: [g, g * 0.95, g * 0.9], fadeIn: 0.12 });
        }
      // Fallen masts and sinking hulls churn the water.
      if (s.death) {
        const p = s.death.progress;
        const going = clamp((p - PLUNGE) / (1 - PLUNGE), 0, 1);
        for (let i = 0; i < 1 + p * 3 + going * 3; i++) {
          const q = (r() * 2 - 1) * L;
          const w = (r() * 2 - 1) * B * (1.3 + going);
          foam(s.x + f.x * q + o.x * w, s.z + f.z * q + o.z * w, 0, 0, 0.4 + p * 0.3, 5, 1.5, 3 + going * 2);
        }
        // Air forced out of her as she goes, in spouts.
        if (going > 0.02 && r() < 0.16) {
          const q = (r() * 2 - 1) * L * 0.8;
          const w = (r() * 2 - 1) * B;
          const [x, z] = [s.x + f.x * q + o.x * w, s.z + f.z * q + o.z * w];
          this.splash(x, z, 0.6 + r());
        }
        // Water reaching the fires goes up as steam.
        if (s.fire > 0.05 && p > 0.4)
          for (let i = 0; i < 2; i++) {
            const q = (r() * 2 - 1) * L * 0.8;
            this.smoke.add({ x: s.x + f.x * q, y: 2, z: s.z + f.z * q, vy: 9 + r() * 5, drag: 0.5, windage: 0.85, life: 3 + r() * 3, size: 2.5, grow: 7, alpha: 0.4, color: [0.86, 0.88, 0.88], fadeIn: 0.1 });
          }
        // A tall black column over a burning wreck.
        if (s.fire > 0.3 && dry > 0) {
          const q = (r() - 0.5) * L;
          const g = 0.04 + r() * 0.05;
          this.smoke.add({ x: s.x + f.x * q, y: s.spec.deckHeight + 5, z: s.z + f.z * q, vx: (r() - 0.5) * 3, vy: 13 + r() * 6, vz: (r() - 0.5) * 3, drag: 0.22, windage: 0.6, life: 9 + r() * 5, size: 3.5, grow: 15, alpha: 0.55, color: [g, g, g], fadeIn: 0.08 });
        }
      }
      // Wrecked mounts and a shot-up bridge smoulder.
      if (s.spec.secondary.length && r() < 0.5) {
        const wrecks = s.spec.secondary.filter((_, i) => s.secondary[i].hp <= 0).map((m) => ({ f: m.f, s: m.s, y: m.y }));
        if (s.director < 0.7) wrecks.push({ f: 5, s: 0, y: 30 });
        const w = wrecks[(r() * wrecks.length) | 0];
        if (w) {
          const g = 0.14 + r() * 0.1;
          this.smoke.add({ x: s.x + f.x * w.f + o.x * w.s, y: w.y + 1, z: s.z + f.z * w.f + o.z * w.s, vy: 5, drag: 0.35, windage: 0.85, life: 4 + r() * 3, size: 1.6, grow: 5, alpha: 0.35, color: [g, g, g], fadeIn: 0.1 });
        }
      }
      // Badly hurt ships trail smoke.
      if (s.hull < 0.6 && r() < (0.6 - s.hull) * 1.2) {
        const q = (r() - 0.6) * L;
        const g = 0.2 + r() * 0.1;
        this.smoke.add({
          x: s.x + f.x * q, y: s.spec.deckHeight, z: s.z + f.z * q, vy: 4, drag: 0.35, windage: 0.8, life: 6, size: 1.5, grow: 7,
          alpha: 0.26, color: [g, g * 0.95, g * 0.9], fadeIn: 0.1,
        });
      }
    }
  }

  showAim(ship: Ship | null, side: Side, sol: Solution | null, ammo: AmmoId, ready: number) {
    this.aim.update(ship, side, sol, ammo, ready);
  }

  render(world: World, subject: Ship, other: Ship | null, simDt: number, dt: number) {
    // Follow the player, leaning towards the enemy so both stay in view.
    const lean = { x: 0, z: 0 };
    if (other) {
      const dx = other.x - subject.x;
      const dz = other.z - subject.z;
      const d = Math.hypot(dx, dz) || 1;
      const pull = Math.min(d * 0.4, this.zoomNow * (this.vast ? 0.24 : 0.15)) * clamp(2.6 - d / Math.max(260, this.zoomNow * 0.54), 0, 1) * clamp((this.zoomNow - 140) / 220, 0, 1); // close in, stay on our own ship
      // On a portrait phone there's little width to give away.
      const across = this.zoomNow * 0.1 * this.camera.aspect;
      lean.x = clamp((dx / d) * pull, -across, across);
      lean.z = (dz / d) * pull;
    }
    const ease = 1 - Math.exp(-dt * 2.2);
    this.focus.x += (subject.x + lean.x - this.focus.x) * ease;
    // Aim a little south of the ship so the panel along the bottom doesn't cover her.
    // On a portrait phone the target view sits where she would be, so drop her below it.
    const below = this.spot && this.camera.aspect < 1 ? -0.05 : 0.045;
    this.focus.z += (subject.z + lean.z + this.zoomNow * below - this.focus.z) * ease;
    this.zoomNow += (this.zoom * this.standoff - this.zoomNow) * (1 - Math.exp(-dt * 5));
    this.shake *= Math.exp(-dt * 4);
    const jolt = this.calm ? 0 : this.shake * this.shake * 2.2;
    const t = performance.now() / 1000;
    this.camera.position.set(
      this.focus.x + Math.sin(t * 61) * jolt,
      Math.sin(PITCH) * this.zoomNow,
      this.focus.z + Math.cos(PITCH) * this.zoomNow + Math.cos(t * 53) * jolt,
    );
    // Close in, look at the deck and rigging rather than the waterline.
    const up = 9 * clamp(1 - (this.zoomNow - 90) / 250, 0, 1);
    this.camera.position.y += up;
    this.camera.lookAt(this.focus.x, up, this.focus.z);

    const span = clamp(this.zoomNow * 0.62, 75, 1500);
    const cam = this.sun.shadow.camera;
    if (Math.abs(cam.right - span) > 4) {
      cam.left = cam.bottom = -span;
      cam.right = cam.top = span;
      cam.near = -1400;
      cam.far = 3000;
      cam.updateProjectionMatrix();
    }
    // Snap the light to whole shadow texels so edges don't crawl as the camera follows.
    const snap = (span * 2) / this.sun.shadow.mapSize.x;
    const sx = Math.round(this.focus.x / snap) * snap;
    const sz = Math.round(this.focus.z / snap) * snap;
    this.sun.target.position.set(sx, 0, sz);
    this.sun.position.set(sx - 420, 520, sz - 260);

    this.ocean.update(simDt, world.wind, this.focus, Math.max(1, this.zoomNow / 950));
    if (this.spot && other) {
      const k = 1 - Math.exp(-dt * 6);
      this.spotFocus.x += (other.x - this.spotFocus.x) * k;
      this.spotFocus.z += (other.z - this.spotFocus.z) * k;
    }
    // Ships neither camera can see are left alone: a fleet of sixty is a lot of canvas.
    const view = this.zoomNow * (0.55 + 0.4 * Math.max(1, this.camera.aspect)) + 150;
    for (const m of this.models.values()) {
      const s = m.ship;
      const seen =
        Math.hypot(s.x - this.focus.x, s.z - this.focus.z) < view + s.spec.length ||
        (!!this.spot && Math.hypot(s.x - this.spotFocus.x, s.z - this.spotFocus.z) < 520);
      // A wooden ship's small work is lost from far off. The battleship is big enough to show hers.
      m.setFine(s.spec.form === 'steel' ? !this.handheld || this.zoomNow < 1500 : this.zoomNow < (this.handheld && s !== subject ? 750 : 1050));
      m.setPlain(this.handheld && s !== subject && this.zoomNow > 1100 && this.models.size > 16 && s.spec.form === 'timber');
      if (seen) m.update(simDt, world.wind, this.ocean);
      else m.root.visible = false;
    }
    // The marker stays the same size on the screen it is likeliest to be read from.
    this.lead.scale.setScalar(this.spot ? 9 : Math.max(7, this.zoomNow * 0.009));
    for (const o of [this.laid, this.proposal]) o.scale.setScalar(this.spot ? 20 : Math.max(9, this.zoomNow * 0.02));
    if (simDt > 0) this.wakes(world, simDt);
    this.boats.update(simDt, world.ships, (x, z) => this.ocean.height(x, z));
    const wx = -Math.sin(world.wind.from) * 7 * world.wind.strength;
    const wz = Math.cos(world.wind.from) * 7 * world.wind.strength;
    for (const p of [this.smoke, this.foam, this.spray, this.flash]) p.update(simDt, wx, wz);

    this.debris.update(simDt, (x, z) => this.ocean.height(x, z), (x, z) => this.splash(x, z, 0.3));
    const o = new THREE.Object3D();
    const n = Math.min(MAX_SHOTS, world.shots.length);
    for (let i = 0; i < n; i++) {
      const s = world.shots[i];
      o.position.set(s.x, s.y, s.z);
      o.lookAt(s.x + s.vx, s.y + s.vy, s.z + s.vz);
      o.scale.setScalar(AMMO[s.ammo].pellets > 1 ? 0.45 : bulk(s.weight));
      o.updateMatrix();
      this.shots.setMatrixAt(i, o.matrix);
    }
    this.shots.count = n;
    this.shots.instanceMatrix.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
    if (this.spot) this.renderSpot(this.spot);
  }

  private renderSpot(b: DOMRect) {
    const cam = this.spotter;
    const stand = 620;
    cam.aspect = b.width / b.height;
    cam.updateProjectionMatrix();
    cam.position.set(this.spotFocus.x, Math.sin(PITCH) * stand, this.spotFocus.z + Math.cos(PITCH) * stand);
    cam.lookAt(this.spotFocus);
    this.ocean.place(this.spotFocus);
    const y = innerHeight - b.bottom;
    const shadows = this.renderer.shadowMap;
    shadows.autoUpdate = false;
    this.renderer.setScissorTest(true);
    this.renderer.setScissor(b.left, y, b.width, b.height);
    this.renderer.setViewport(b.left, y, b.width, b.height);
    this.renderer.render(this.scene, cam);
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, innerWidth, innerHeight);
    shadows.autoUpdate = true;
  }
}

/** How much bigger than a shell gun's its flash, splash and burst should look. */
const bulk = (weight: number) => clamp(Math.cbrt(weight / 103) * 1.15, 1, 3.6);

/** Four ticks round an open middle. */
function cross(opacity: number) {
  const g = new THREE.BufferGeometry();
  const p: number[] = [];
  for (const [x, z] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
    const [a, b, w] = [0.35, 1, 0.07];
    const at = (r: number, k: number) => [x * r - z * k, 0, z * r + x * k];
    p.push(...at(a, -w), ...at(b, -w), ...at(b, w), ...at(a, -w), ...at(b, w), ...at(a, w));
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  m.renderOrder = 4;
  m.visible = false;
  return m;
}

/** The firing arc, and an ellipse where the broadside would fall if fired now. It slides in and out with the roll. */
class AimOverlay {
  readonly group = new THREE.Group();
  private arc: THREE.Mesh;
  private edge: THREE.LineLoop;
  private fall: THREE.Mesh;
  private ring: THREE.Mesh;
  /** A turret's field of fire: all round, less the blind wedge over the bow. */
  private blind = 0;
  private circle: THREE.Mesh;
  private rim: THREE.Mesh;
  private mats: THREE.MeshBasicMaterial[] = [];

  constructor() {
    const mat = (opacity: number) => {
      const m = new THREE.MeshBasicMaterial({ transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
      this.mats.push(m);
      return m;
    };
    // A unit sector around +x (bearing 90 degrees), scaled to range.
    const T = TUNING.gunnery.traverse;
    const shape = [new THREE.Vector3()];
    for (let i = 0; i <= 32; i++) {
      const a = -T + (2 * T * i) / 32;
      shape.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
    }
    const tri: number[] = [];
    for (let i = 1; i < shape.length - 1; i++) for (const p of [shape[0], shape[i], shape[i + 1]]) tri.push(p.x, p.y, p.z);
    const arcGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(tri, 3));
    this.arc = new THREE.Mesh(arcGeo, mat(0.05));
    this.circle = new THREE.Mesh(new THREE.CircleGeometry(1, 72).rotateX(-Math.PI / 2), mat(0.05));
    this.rim = new THREE.Mesh(new THREE.RingGeometry(0.997, 1, 96).rotateX(-Math.PI / 2), mat(0.28));
    const line = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28, depthTest: false });
    this.edge = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(shape), line);
    this.fall = new THREE.Mesh(new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2), mat(0.16));
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 48).rotateX(-Math.PI / 2), mat(0.9));
    for (const o of [this.arc, this.edge, this.circle, this.rim, this.fall, this.ring]) o.renderOrder = 3;
    this.group.add(this.arc, this.edge, this.circle, this.rim, this.fall, this.ring);
  }

  update(ship: Ship | null, side: Side, sol: Solution | null, ammo: AmmoId, ready: number) {
    this.group.visible = !!ship && !!sol;
    if (!ship || !sol) return;
    const G = TUNING.gunnery;
    const turret = ship.spec.turrets.length > 0;
    this.arc.visible = this.edge.visible = !turret;
    this.circle.visible = this.rim.visible = turret;
    // With turrets fore and aft, something always bears.
    const blind = ship.spec.turrets.length === 1 ? ship.spec.turrets[0].blind : 0;
    if (turret && blind !== this.blind) {
      const b = (this.blind = blind);
      const [from, sweep] = [Math.PI / 2 + b, Math.PI * 2 - b * 2];
      this.circle.geometry.dispose();
      this.rim.geometry.dispose();
      this.circle.geometry = new THREE.CircleGeometry(1, 72, from, sweep).rotateX(-Math.PI / 2);
      this.rim.geometry = new THREE.RingGeometry(0.997, 1, 96, 1, from, sweep).rotateX(-Math.PI / 2);
    }
    for (const o of [this.arc, this.edge, this.circle, this.rim]) {
      o.position.set(ship.x, 1, ship.z);
      o.rotation.y = -ship.heading + (side < 0 && !turret ? Math.PI : 0);
      o.scale.setScalar(maxRange(ammo));
    }
    const range = Math.max(30, sol.landing.range);
    const long = ((2 * AMMO[ammo].speed ** 2) / G.gravity) * G.sigmaElevation * AMMO[ammo].spread * ship.spec.scatter;
    const wide = (turret ? 6 : ship.spec.length * 0.36) * (1 - G.convergence) + range * G.sigmaBearing * AMMO[ammo].spread * ship.spec.scatter;
    for (const o of [this.fall, this.ring]) {
      o.position.set(sol.landing.x, 1, sol.landing.z);
      o.rotation.y = -sol.bearing;
      // Type 3 opens over a whole patch of sea.
      const least = ammo === 'type3' ? TUNING.airburst.radius : turret && longArm(ship.spec) ? 22 : 0;
      o.scale.set(Math.max(least, wide), 1, Math.max(least, Math.min(long, range * 0.7)));
    }
    const color = !sol.bears ? 0xe5533d : ready > 0.02 ? 0xfff3cf : 0x8fa9ad;
    for (const m of this.mats) m.color.set(color);
  }
}
