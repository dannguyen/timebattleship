import * as THREE from 'three';
import { AMMO, TUNING, type AmmoId } from '../sim/config';
import type { Solution } from '../sim/gunnery';
import { bearing, clamp, forward, starboard, wrap } from '../sim/math';
import { longArm, maxRange, type Ship, type Side } from '../sim/ship';
import { type Era } from '../sim/specs';
import type { Musketry } from '../sim/smallarms';
import type { World, WorldEvent } from '../sim/world';
import { PLUNGE } from '../sim/death';
import { Lifeboats } from './lifeboats';
import { Debris } from './debris';
import { Ocean } from './ocean';
import { Particles, SUN } from './particles';
import { HAZE, makeSky } from './sky';
import { CourseOverlay } from './course';
import { Lamps } from './lamps';
import { Mirror } from './mirror';
import { Picture } from './picture';
import { Sheets } from './sheets';
import { Sparks } from './sparks';
import { ShipModel, type Livery } from './shipModel';
import { BODY, Walk, helm } from './walk';
import { worksOf } from './works';
import type { Sound } from './audio';

/** By era, then by team. Ochre, varnish and painted upperworks give way to black with gun-deck stripes. */
const LIVERIES: Record<Era, Livery[]> = {
  // Tarred oak below, and painted, gilded castles above.
  0: [
    { hull: '#8a5a30', stripe: '#9c6a3a', wale: '#211a14', trim: '#24507c', sail: '#e6d8b8', flag: ['#1e4f86', '#f4ead0'] },
    { hull: '#6a4226', stripe: '#7d5230', wale: '#1b1510', trim: '#a8281f', sail: '#d6c5a2', flag: ['#b3271e', '#f0c542'] },
  ],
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
  // Plain grey, darker in the first war than the second.
  5: [
    { hull: '#5d666b', wale: '#5d666b', stripe: '#4d565b', trim: '#737d82', sail: '#f4ecd8', flag: ['#1e4f86', '#f4ead0'] },
    { hull: '#5f5b54', wale: '#5f5b54', stripe: '#4e4a45', trim: '#787167', sail: '#dccdb0', flag: ['#b3271e', '#f0c542'] },
  ],
  6: [
    { hull: '#6f787d', wale: '#6f787d', stripe: '#596166', trim: '#838c90', sail: '#f4ecd8', flag: ['#1e4f86', '#f4ead0'] },
    { hull: '#6b6862', wale: '#6b6862', stripe: '#56534e', trim: '#857f74', sail: '#dccdb0', flag: ['#b3271e', '#f0c542'] },
  ],
};

const PITCH = 50 * (Math.PI / 180);
const MAX_SHOTS = 4000;

/** Overhead, standing on your own deck, or close alongside the ship you're dealing with. */
export type View = 'map' | 'deck' | 'close';

const WIDE = 64;
/** Most ships whose people are drawn in motion. */
const LIVELY = 6;

export class Scene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(30, 1, 10, 9000);
  /** The target view: a second camera over the enemy, drawn into a corner panel. */
  /** The ship you have the spyglass on, and where she last bore, so that the glass follows her. */
  private glass: { on: Ship; yaw: number; pitch: number; settling: number } | null = null;
  private lead: THREE.Mesh;
  /** Where the guns have been ordered to point, and where a finger is about to order them. */
  private laid = cross(0.95);
  private proposal = cross(0.5);
  private scene = new THREE.Scene();
  private sun = new THREE.DirectionalLight(0xffe2b8, 3.1);
  private mirror = new Mirror();
  private ocean = new Ocean(this.mirror.uniforms);
  private picture: Picture;
  private lamps = new Lamps();
  private sparks = new Sparks(4000);
  private sheets = new Sheets(SUN);
  private models = new Map<number, ShipModel>();
  private smoke = new Particles({ capacity: 16000, ragged: 0.8, order: 5 });
  private foam = new Particles({ capacity: 7000, ragged: 1.1, order: 1, flat: true });
  private spray = new Particles({ capacity: 5000, ragged: 0.5, order: 4, clear: true });
  private flash = new Particles({ capacity: 3000, ragged: 0.4, order: 6, additive: true });
  /** Powder smoke from muskets, kept apart because it is close to you, and so as not to crowd out the guns'. */
  private wisps = new Particles({ capacity: 1800, ragged: 0.8, order: 5 });
  private debris = new Debris(matchMedia('(pointer: coarse)').matches ? 700 : 6000);
  private boats = new Lifeboats();
  private shots: THREE.InstancedMesh;
  private trails: THREE.InstancedMesh;
  private aim = new AimOverlay();
  readonly course = new CourseOverlay();
  private focus = new THREE.Vector3();
  view: View = 'map';
  /** Where a low camera is looking: a compass bearing, and up from level. */
  private look = { yaw: 0, pitch: 0 };
  private fov = WIDE;
  /** Where you are on deck, when you've left the helm to walk about. */
  private walk: Walk | null = null;
  /** How far off the close camera stands, in lengths of the ship it is watching. */
  private off = 1;
  private beside = new THREE.Vector3();
  private reachOut = 60;
  private sky = makeSky();
  private fog = new THREE.FogExp2(HAZE, 0);
  private wounds: { ship: Ship; x: number; y: number; z: number; size: number }[] = [];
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
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    // Broken hulls are cut in two with these.
    this.renderer.localClippingEnabled = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.picture = new Picture(this.renderer);
    this.scene.background = new THREE.Color(0x12343d);

    this.scene.add(new THREE.HemisphereLight(0xbcd8e0, 0x24403f, 1.5));
    this.sun.castShadow = true;
    const shadows = matchMedia('(pointer: coarse)').matches ? 2048 : 4096;
    this.sun.shadow.mapSize.set(shadows, shadows);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.5;
    this.scene.add(this.sun, this.sun.target, this.sky);
    this.scene.fog = this.fog;

    const ball = new THREE.SphereGeometry(0.42, 8, 6).scale(1, 1, 1.5);
    this.shots = new THREE.InstancedMesh(ball, new THREE.MeshBasicMaterial(), MAX_SHOTS);
    this.shots.frustumCulled = false;
    // A streak one unit long behind the shot, fading to nothing at the tail.
    const tail = new THREE.CylinderGeometry(0.42, 0.06, 1, 6, 1, true).rotateX(Math.PI / 2).translate(0, 0, -0.5);
    const at = tail.attributes.position;
    tail.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: at.count }, (_, i) => [1, 1, 1, at.getZ(i) > -0.5 ? 0.85 : 0]).flat(), 4));
    this.trails = new THREE.InstancedMesh(tail, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false }), MAX_SHOTS);
    this.trails.frustumCulled = false;
    this.scene.add(this.ocean.mesh, this.ocean.near, this.ocean.bed, this.shots, this.trails, this.debris.mesh, this.boats.group, this.foam.mesh, this.spray.mesh, this.smoke.mesh, this.wisps.mesh, this.flash.mesh, this.aim.group, this.course.group, this.lamps.group, this.sparks.mesh, this.sheets.mesh);
    this.wisps.veil.value.set(1, 2);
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
    const px = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.picture.resize(px.x, px.y);
    this.mirror.resize(px.x, px.y);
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
    for (const p of [this.smoke, this.wisps, this.foam, this.spray, this.flash]) p.clear();
    this.debris.clear();
    this.lamps.clear();
    this.sparks.clear();
    this.sheets.clear();
    this.boats.clear();
    this.wounds = [];
    this.ocean.reset();
    // Whoever shows the view next sets it up afresh for this fight.
    this.view = 'map';
    this.walk = null;
    // A fleet action shares the same smoke budget.
    this.puffs = clamp(13 - world.ships.length, world.ships.length > 25 ? 6 : 8, 11);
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

  /** Changes camera. A low one starts out looking at the enemy. */
  setView(view: View, me: Ship, foe: Ship) {
    if (view === this.view) return;
    this.setWalking(false, me);
    this.glass = null;
    this.view = view;
    const at = bearing(foe.x - me.x, foe.z - me.z);
    if (view === 'deck') this.look = { yaw: at, pitch: -0.03 };
    if (view === 'close') {
      this.look = { yaw: at + 0.55, pitch: -0.2 };
      this.beside.set(foe.x, 0, foe.z);
      this.off = 1;
    }
    this.fov = WIDE;
    const cam = this.camera;
    [cam.near, cam.far, cam.fov] = view === 'map' ? [10, 9000, 30] : [0.5, 14000, this.fov];
    cam.up.set(0, 1, 0);
    cam.updateProjectionMatrix();
    this.focus.set(me.x, 0, me.z);
  }

  get walking() {
    return !!this.walk;
  }

  /** Leaves the helm to walk the deck, or goes back to it. */
  setWalking(on: boolean, me: Ship) {
    if (on === this.walking) return;
    this.walk = on ? new Walk(me.spec) : null;
    if (!on) this.models.get(me.id)?.makeWay(null);
  }

  /** Walks, relative to where you look. Once she starts her last plunge, all you can do is hold on. */
  stride(me: Ship, ahead: number, right: number, run: boolean, dt: number) {
    if (!this.walk || me.status === 'sunk' || (me.death?.progress ?? 0) > PLUNGE) return;
    this.walk.step(ahead, right, this.look.yaw - me.heading, run, dt);
    this.models.get(me.id)?.makeWay(this.walk);
  }

  /** Turns your head, by pixels of mouse movement. */
  turn(dx: number, dy: number) {
    const k = 0.0021 * (this.view === 'deck' ? this.camera.fov / WIDE : 1);
    this.look.yaw = wrap(this.look.yaw + dx * k);
    this.look.pitch = clamp(this.look.pitch - dy * k, this.view === 'deck' ? -1.2 : -1.35, this.view === 'deck' ? 1.2 : 0.15);
  }

  /** Where the eye is and which way it looks, for judging what the crosshair is on. */
  get sight() {
    const { x, z } = this.camera.position;
    return { x, z, yaw: this.look.yaw, slack: this.camera.fov / WIDE };
  }

  zoomBy(k: number) {
    if (this.view === 'deck') {
      // A spyglass, in effect.
      this.fov = this.glass ? clamp(this.fov * k, 1.6, 16) : clamp(this.fov * k, 3.5, 78);
      return;
    }
    if (this.view === 'close') {
      this.off = clamp(this.off * k, 0.3, 3.5);
      return;
    }
    this.zoom = clamp(this.zoom * k, this.vast ? 130 : 90, this.vast ? 4000 : 1400);
  }

  /** How near a ship you have to point to mean her. */
  get reach() {
    return Math.max(70, this.zoomNow * 0.09);
  }

  /** Puts a spyglass to your eye, on this ship, or takes it away. Call from the deck view. */
  raiseGlass(on: Ship | null) {
    if (!on) {
      this.glass = null;
      this.fov = WIDE;
      this.look.pitch = -0.03;
      return;
    }
    const d = Math.hypot(on.x - this.focus.x, on.z - this.focus.z);
    this.glass = { on, yaw: 0, pitch: 0, settling: 4 };
    this.fov = clamp(((on.spec.length / d) * 180) / Math.PI / 0.4, 1.6, 16);
  }

  /** Keeps the glass on her as both ships move. Where you point it from there is up to you. */
  private follow() {
    const g = this.glass;
    if (!g || g.on.status === 'sunk') return;
    const p = this.camera.position;
    const [dx, dz] = [g.on.x - p.x, g.on.z - p.z];
    const yaw = bearing(dx, dz);
    const pitch = Math.atan2(g.on.spec.length * 0.12 - p.y, Math.hypot(dx, dz));
    // Turning your head moves your eye along the rail, so it takes a few frames to find her.
    if (g.settling > 0) {
      g.settling--;
      this.look = { yaw, pitch };
    } else {
      this.look.yaw = wrap(this.look.yaw + wrap(yaw - g.yaw));
      this.look.pitch += pitch - g.pitch;
    }
    [g.yaw, g.pitch] = [yaw, pitch];
  }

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
    const ndc = new THREE.Vector2((px / innerWidth) * 2 - 1, 1 - (py / innerHeight) * 2);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const { origin: o, direction: d } = ray.ray;
    const t = d.y < -0.01 ? -o.y / d.y : 2000;
    return { x: o.x + d.x * t, z: o.z + d.z * t };
  }

  /** Screen position of a point on the sea, in pixels. */
  project(x: number, z: number, y = 0) {
    const p = new THREE.Vector3(x, y, z).applyMatrix4(this.camera.matrixWorldInverse);
    // Behind a low camera: off the near side of the screen.
    if (p.z > -0.5) return { x: innerWidth / 2 + (p.x < 0 ? -1e4 : 1e4), y: innerHeight / 2 };
    p.applyMatrix4(this.camera.projectionMatrix);
    return { x: ((p.x + 1) / 2) * innerWidth, y: ((1 - p.y) / 2) * innerHeight };
  }

  handle(events: WorldEvent[], world: World, playerId: number) {
    for (const e of events) {
      if (e.type === 'gun') {
        this.fireGun(e.x, e.y, e.z, e.bearing, e.gun < 0 ? 0.8 : bulk(e.weight), e.ship.spec.year < 1890);
        if (e.weight > 500) this.sound.explosion(this.earshot(e.x, e.z) + 250);
        this.models.get(e.ship.id)?.kick(e.side, e.gun);
        this.sound.gun(this.earshot(e.x, e.z));
        if (e.ship.id === playerId) this.shake = Math.min(1, this.shake + (e.weight > 500 && this.view === 'deck' ? 0.3 : 0.09));
      } else if (e.type === 'musketry') {
        this.musketry(e);
      } else if (e.type === 'splash') {
        this.splash(e.x, e.z, e.big ? bulk(e.weight) : 0.35);
        if (e.big) this.sound.splash(this.earshot(e.x, e.z));
      } else if (e.type === 'hit') {
        this.splinters(e.x, e.y, e.z, e.result.kind, world);
        this.smash(e);
        if (!['rig', 'deck', 'armour'].includes(e.result.kind) && e.weight > 3 && this.wounds.length < 240)
          this.wounds.push({ ship: e.ship, x: e.x, y: e.y, z: e.z, size: clamp(Math.cbrt(e.weight / 24) * (e.result.exploded ? 1.3 : 0.62), 0.35, 2.6) });
        this.jar(e.x, e.z, 0.45);
        if (e.weight > 3 && e.result.kind !== 'rig') this.models.get(e.ship.id)?.crew.struck(e.x, e.y, e.z, e.weight, e.result.exploded);
        if (e.result.kind !== 'rig' && e.result.kind !== 'deck') {
          const o = starboard(e.ship.heading);
          const side = Math.sign((e.x - e.ship.x) * o.x + (e.z - e.ship.z) * o.z) || 1;
          this.models.get(e.ship.id)?.jolt(side, e.weight * (e.result.exploded ? 2 : 1));
          if (e.weight > 3) {
            // Close to, a whole broadside's worth at full size would be a wall of white.
            const k = bulk(e.weight) * (this.view === 'map' ? 1 : 0.4);
            this.flash.add({ x: e.x, y: e.y, z: e.z, life: 0.08, size: 2.2 * k, grow: 16 * k, alpha: this.view === 'map' ? 0.95 : 0.5, color: [1, 0.86, 0.6] });
          }
          // You feel your own shot go home.
          if (e.by === playerId) this.shake = Math.max(this.shake, Math.min(0.6, this.shake + 0.05));
        }
        if (e.result.kind === 'armour') this.sparks.burst(e.x, e.y, e.z, Math.round(5 + 5 * bulk(e.weight)), 38, 0.55, 0.07, this.outward(e.ship, e.x, e.z));
        if (e.result.exploded) this.blast(e.x, e.y + 1, e.z, bulk(e.weight));
        if (e.result.exploded && e.weight > 500) this.sound.explosion(this.earshot(e.x, e.z));
        if (e.result.kind !== 'rig' && e.result.kind !== 'deck') e.result.kind === 'armour' ? this.sound.clang(this.earshot(e.x, e.z)) : this.sound.hit(this.earshot(e.x, e.z));
        if (e.ship.id === playerId && e.result.kind !== 'deck') this.shake = Math.min(1, this.shake + 0.18);
      } else if (e.type === 'launch') {
        this.sound.splash(this.earshot(e.ship.x, e.ship.z));
      } else if (e.type === 'torpedo') {
        // A column of water higher than her masts.
        for (const k of [3.6, 2.6, 1.6]) this.splash(e.x + (Math.random() - 0.5) * 5, e.z + (Math.random() - 0.5) * 5, k);
        this.blast(e.x, 3, e.z, 2.4);
        this.jar(e.x, e.z, 1);
        this.sound.explosion(this.earshot(e.x, e.z) * 0.6);
        const o = starboard(e.ship.heading);
        this.models.get(e.ship.id)?.jolt((e.x - e.ship.x) * o.x + (e.z - e.ship.z) * o.z > 0 ? 1 : -1, 3000);
      } else if (e.type === 'airburst') {
        this.shower(e.x, e.y, e.z);
        this.sound.hit(this.earshot(e.x, e.z));
      } else if (e.type === 'burst') {
        this.blast(e.x, e.y, e.z, e.size);
        this.models.get(e.ship.id)?.crew.struck(e.x, e.y, e.z, 60 * e.size, true);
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
        this.light(e.ship.x, 16, e.ship.z, 5000, 0.7, 0xffa550);
        this.sparks.burst(e.ship.x, 8, e.ship.z, 320, 95, 4.5, 0.32);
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

  /** A flash that lights up whatever is round it. Gentler for anyone who has asked for less movement. */
  private light(x: number, y: number, z: number, power: number, fade: number, color: number) {
    this.lamps.flash(x, y, z, power * (this.calm ? 0.35 : 1), fade, color);
  }

  /** Away from a ship's side, and a little up. */
  private outward(s: Ship, x: number, z: number) {
    const o = starboard(s.heading);
    const k = Math.sign((x - s.x) * o.x + (z - s.z) * o.z) || 1;
    return { x: o.x * k, y: 0.35, z: o.z * k };
  }

  private puffs = 11;
  private earshot = (x: number, z: number) => Math.hypot(x - this.focus.x, z - this.focus.z);

  /** A Type 3 shell opening: a cone of burning fragments falling on everything below. */
  private shower(x: number, y: number, z: number) {
    const r = Math.random;
    this.light(x, y, z, 5000, 0.35, 0xffc890);
    this.sparks.burst(x, y, z, 160, 60, 2.6, 0.22);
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
  /** `powder`: black powder, which makes far more smoke than flame. Later guns burn cordite: a great ball of fire and thin brown smoke. */
  private fireGun(x: number, y: number, z: number, brg: number, k = 1, powder = true) {
    const dx = Math.sin(brg);
    const dz = -Math.cos(brg);
    const r = Math.random;
    const glare = this.view === 'map' ? 1 : 0.45;
    this.light(x + dx * 5 * k, y + 1, z + dz * 5 * k, 900 * k * k, 0.07 * Math.sqrt(k), 0xffb060);
    // Bits of burning wad.
    const root = Math.sqrt(k);
    const fire = powder ? 1 : 1.7;
    this.sparks.burst(x + dx * 2, y, z + dz * 2, Math.round(7 * k), 60 * root, 0.55 * root, 0.07 * k, { x: dx, y: 0.05, z: dz });
    // A tongue of flame thrown down the line of the bore: white at the muzzle, orange and ragged at its tip.
    for (let i = 0; i < 5; i++) {
      const t = i / 4;
      const out = (1.2 + t * 6.5 * fire) * k;
      const go = (24 + 46 * t) * k * fire;
      this.flash.add({
        x: x + dx * out, y: y + t * 0.3 * k, z: z + dz * out, vx: dx * go, vy: t * 2, vz: dz * go, drag: 7,
        life: (0.07 + 0.08 * t) * root * fire, size: (2.7 - 1.3 * t) * k * glare, grow: (11 - 5 * t) * root * glare * fire, alpha: glare * (k > 2 ? 0.6 : 1),
        color: [1, 0.93 - 0.48 * t, 0.72 - 0.6 * t],
      });
    }
    // Gas spilling sideways round the muzzle as the shot leaves it.
    for (const s of [-1, 1])
      this.flash.add({
        x: x + dx * 1.8 * k - dz * s * 0.9 * k, y, z: z + dz * 1.8 * k + dx * s * 0.9 * k, vx: -dz * s * 16 * k + dx * 8 * k, vy: 3 * k, vz: dx * s * 16 * k + dz * 8 * k, drag: 6,
        life: 0.08 * root * fire, size: 1.5 * k * glare, grow: 7 * k * glare, alpha: glare * 0.8, color: [1, 0.62, 0.24],
      });
    if (powder && k < 1.7) {
      // The vent: a spurt of fire and smoke straight up from the breech.
      const [bx, bz] = [x - dx * 2.6, z - dz * 2.6];
      this.flash.add({ x: bx, y: y + 0.4, z: bz, vy: 10, drag: 5, life: 0.11, size: 0.45 * glare, grow: 4 * glare, alpha: glare, color: [1, 0.82, 0.5] });
      this.smoke.add({ x: bx, y: y + 0.5, z: bz, vy: 5 + r() * 3, drag: 2.5, windage: 0.75, life: 2 + r() * 2, size: 0.3, grow: 1.6, alpha: 0.3, color: [0.86, 0.84, 0.8], fadeIn: 0.05 });
    }
    // Smoke still lit from inside by the flame behind it.
    for (let i = 0; i < 2; i++) {
      const push = (35 + r() * 30) * k;
      this.smoke.add({
        x: x + dx * 2 * k, y, z: z + dz * 2 * k, vx: dx * push, vy: r() * 2, vz: dz * push, drag: 4, windage: 0.5,
        life: 0.22 + r() * 0.12, size: 1.1 * k, grow: 7 * root, alpha: 0.24, color: [1, 0.82, 0.58], fadeIn: 0.1,
      });
    }
    if (k >= 1.6) {
      // A great gun's blast beats the sea flat and white under the muzzle.
      for (let i = 0; i < 4 * k; i++) {
        const a = brg + (r() - 0.5) * 1.5;
        const d = (6 + r() * 22) * k;
        const [wx, wz] = [x + Math.sin(a) * d, z - Math.cos(a) * d];
        this.foam.add({ x: wx, y: this.ocean.height(wx, wz) + 0.35, z: wz, vx: Math.sin(a) * 9, vz: -Math.cos(a) * 9, drag: 1.5, life: 1.8 + r() * 1.6, size: 1.1 * k, grow: 1.4 * k, alpha: 0.26, color: [0.86, 0.93, 0.93], fadeIn: 0.2 });
        if (i % 2 === 0) this.spray.add({ x: wx, y: 0.6, z: wz, vx: Math.sin(a) * 14, vy: 3 + r() * 4, vz: -Math.cos(a) * 14, gravity: 9, life: 0.6 + r() * 0.4, size: 0.5 * k, grow: 2, alpha: 0.18, color: [0.9, 0.95, 0.95] });
      }
    }
    if (!powder) {
      // Cordite: little smoke, brown and thin, soon gone.
      for (let i = 0; i < this.puffs; i++) {
        const push = (20 + r() * 70) * k;
        const g = 0.32 + r() * 0.2;
        this.smoke.add({
          x: x + dx * (2 + r() * 5) * k, y: y + r() * k, z: z + dz * (2 + r() * 5) * k, vx: dx * push + (r() - 0.5) * 10 * k, vy: r() * 4 * k, vz: dz * push + (r() - 0.5) * 10 * k,
          drag: 2.6, windage: 0.75, life: 2.5 + r() * 3.5, size: (1.4 + r() * 1.2) * k, grow: (5 + r() * 5) * root, alpha: 0.22 + r() * 0.12, color: [g * 1.5, g * 1.12, g * 0.78], fadeIn: 0.04,
        });
      }
      return;
    }
    // The slow, rolling heart of the cloud, which hangs about the gunports.
    for (let i = 0; i < Math.ceil(this.puffs / 3); i++) {
      const g = 0.58 + r() * 0.14;
      this.smoke.add({
        x: x + dx * (1 + r() * 2), y: y + r() * 0.6, z: z + dz * (1 + r() * 2), vx: dx * (6 + r() * 10) * k + (r() - 0.5) * 5, vy: 0.6 + r() * 1.6, vz: dz * (6 + r() * 10) * k + (r() - 0.5) * 5,
        drag: 1.6, windage: 0.75, life: 7 + r() * 7, size: (1.5 + r()) * k, grow: (3.5 + r() * 3) * root, alpha: 0.26 + r() * 0.1, color: [g, g * 0.97, g * 0.93], fadeIn: 0.06,
      });
    }
    for (let i = 0; i < this.puffs * (k > 1 ? 2 : 1); i++) {
      const push = (12 + r() * 62) * k;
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

  /** A spark and a wisp of smoke at each musket, too small to matter from far off. */
  private musketry(e: Musketry) {
    const d = this.earshot(e.ship.x, e.ship.z);
    this.sound.musketry(d, e.rounds, e.weapon.name === 'machine gun');
    if (this.view === 'map' ? this.zoomNow > 900 : d * (this.camera.fov / WIDE) > 500) return;
    const r = Math.random;
    const black = e.ship.spec.year < 1890;
    for (const { p, d: q } of this.models.get(e.ship.id)?.crew.volley(e) ?? []) {
      this.flash.add({ x: p.x, y: p.y, z: p.z, life: 0.07, size: black ? 0.3 : 0.2, grow: 0.5, alpha: 1, color: [1, 0.78, 0.4] });
      for (let i = 0; i < (black ? 4 : 1); i++) {
        const [g, push] = [0.86 + r() * 0.1, 1 + r() * 7];
        this.wisps.add({
          x: p.x + q.x * 0.2, y: p.y, z: p.z + q.z * 0.2, vx: q.x * push + (r() - 0.5), vy: 0.2 + r() * 0.5, vz: q.z * push + (r() - 0.5), drag: 2.4, windage: 0.5,
          life: 1.3 + r() * 1.7, size: 0.12, grow: black ? 0.9 + r() * 0.7 : 0.3, alpha: black ? 0.42 : 0.15, color: [g, g * 0.97, g * 0.92], fadeIn: 0.03,
        });
      }
    }
  }

  /** Anything striking close to a low camera shakes it. */
  private jar(x: number, z: number, k: number) {
    if (this.view === 'map') return;
    const d = Math.hypot(x - this.camera.position.x, z - this.camera.position.z);
    this.shake = Math.min(1.3, this.shake + k * clamp(1 - d / 130, 0, 1));
  }

  private blast(x: number, y: number, z: number, k: number) {
    const r = Math.random;
    this.jar(x, z, 0.35 * k);
    this.light(x, y + 3, z, 1500 * k, 0.14 + 0.06 * k, 0xffa04a);
    this.sparks.burst(x, y, z, Math.round(10 + 12 * k), 34 * Math.sqrt(k), 0.9 + 0.35 * k, 0.09 + 0.05 * k);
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
    if (k > 0.32) this.ocean.ring(x, z, k);
    if (k > 0.5) this.sheets.cast(x, y, z, k);
    const wide = Math.max(1, k);
    for (let i = 0; i < 9 * k + 1; i++)
      this.spray.add({
        x: x + (r() - 0.5) * 1.5 * wide,
        y,
        z: z + (r() - 0.5) * 1.5 * wide,
        vx: (r() - 0.5) * 4 * wide,
        vy: (14 + r() * 20) * (k > 1 ? 1 + (k - 1) * 0.32 : 0.5 + k * 0.5),
        vz: (r() - 0.5) * 4 * wide,
        gravity: 27,
        life: (1 + r() * 0.6) * (k > 1 ? 1.7 : 1),
        size: (0.7 + r() * 0.5) * wide,
        grow: 1.9 * k,
        alpha: 0.62,
        color: [0.88, 0.94, 0.94],
      });
    // Mist round the foot of it.
    if (k > 0.5)
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + r();
        this.spray.add({ x: x + Math.cos(a) * wide, y: y + 0.5, z: z + Math.sin(a) * wide, vx: Math.cos(a) * 4 * wide, vy: 2 + r() * 3, vz: Math.sin(a) * 4 * wide, gravity: 5, life: 0.9 + r() * 0.5, size: 1.1 * wide, grow: 2.4 * wide, alpha: 0.4, color: [0.88, 0.94, 0.94], fadeIn: 0.05 });
      }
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
    const n = result.kind === 'glance' ? 5 : result.kind === 'rake' ? 28 : 17;
    this.debris.shatter({ ...out, count: Math.ceil(n * share * heft), long: (result.kind === 'glance' ? 2.2 : 4.4) * Math.sqrt(heft), speed: 21 * Math.sqrt(heft) });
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

  /** Torpedoes show as lines of bubbles. */
  private tracks(world: World) {
    const r = Math.random;
    for (const t of world.torpedoes)
      for (let i = 0; i < 2; i++) {
        const back = r() * 1.5;
        const x = t.x - Math.sin(t.heading) * back + (r() - 0.5) * 0.6;
        const z = t.z + Math.cos(t.heading) * back + (r() - 0.5) * 0.6;
        this.foam.add({ x, y: this.ocean.height(x, z) + 0.35, z, life: 5 + r() * 2, size: 1.1, grow: 0.5, alpha: 0.75, color: [0.86, 0.95, 0.95] });
      }
  }

  private wakes(world: World, dt: number) {
    this.tracks(world);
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
        foam(s.x - f.x * L * end, s.z - f.z * L * end, 0, 0, k * 0.4, 9, B * 0.5, B * 0.75);
        // Driving her bow into a sea throws it aside in sheets.
        const [hx, hz] = [s.x + f.x * L * 0.9 * end, s.z + f.z * L * 0.9 * end];
        const dip = this.ocean.height(hx, hz) - (this.ocean.height(s.x + f.x * L * 0.7, s.z + f.z * L * 0.7) + this.ocean.height(s.x - f.x * L * 0.7, s.z - f.z * L * 0.7)) / 2;
        if (k > 0.3 && dip > 0.35 && r() < dip * 0.7)
          for (let i = 0; i < 8; i++) {
            const side = i % 2 ? 1 : -1;
            const out = (2 + r() * 5) * (0.6 + k * 0.6);
            this.spray.add({
              x: hx + o.x * side * B * 0.4, y: this.ocean.height(hx, hz) + 0.4, z: hz + o.z * side * B * 0.4,
              vx: o.x * side * out + f.x * s.speed * 0.5, vy: (4 + r() * 6) * Math.min(1.5, 0.6 + dip), vz: o.z * side * out + f.z * s.speed * 0.5,
              gravity: 12, life: 0.9 + r() * 0.6, size: 0.7 + r() * 0.6, grow: 2.2, alpha: 0.5, color: [0.88, 0.94, 0.94],
            });
          }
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
        const works = worksOf(s.spec);
        const u = works?.funnels[(r() * works.funnels.length) | 0];
        if (s.engine > 0.05)
          this.smoke.add({
            x: s.x + f.x * (u?.f ?? steam.funnelF), y: s.spec.deckHeight + (u?.top ?? { raft: 2.2, steel: 24, timber: 12 }[s.spec.form]), z: s.z + f.z * (u?.f ?? steam.funnelF),
            vx: f.x * s.speed, vy: 5, vz: f.z * s.speed, drag: 0.5, windage: 0.9, life: 6 + r() * 3, size: u?.r ?? (s.spec.form === 'steel' ? 3.5 : 1.1), grow: 6,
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
        if (s.director < 0.7) wrecks.push(worksOf(s.spec) ? { f: worksOf(s.spec)!.bridge.f, s: 0, y: s.spec.deckHeight + worksOf(s.spec)!.bridge.floor + 2 } : { f: 5, s: 0, y: 30 });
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

  private overhead(subject: Ship, other: Ship | null, dt: number) {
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
    this.focus.z += (subject.z + lean.z + this.zoomNow * 0.045 - this.focus.z) * ease;
    this.zoomNow += (this.zoom * this.standoff - this.zoomNow) * (1 - Math.exp(-dt * 5));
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
  }

  /** Puts the eye on deck, or alongside the other ship. Call once the ships have been moved for this frame. */
  private lowCamera(subject: Ship, other: Ship | null, dt: number) {
    const cam = this.camera;
    this.follow();
    const { yaw, pitch } = this.look;
    const way = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    const up = new THREE.Vector3(0, 1, 0);
    if (this.view === 'deck') {
      const root = this.models.get(subject.id)!.root;
      root.updateWorldMatrix(true, false);
      // Walking stops when her back breaks, as the deck is no longer where it was.
      if (subject.death?.split != null) this.setWalking(false, subject);
      const w = this.walk;
      const stand = helm(subject.spec, yaw - subject.heading);
      const from = w ? new THREE.Vector3(w.s, w.eye + (this.calm ? 0 : w.bob * (cam.fov / WIDE)), -w.f) : new THREE.Vector3(stand.s, stand.y, -stand.f);
      cam.position.copy(from).applyMatrix4(root.matrixWorld);
      // Near enough that the corners of the picture can't cut into what you're standing against.
      const t = Math.tan((cam.fov * Math.PI) / 360);
      cam.near = w ? BODY / Math.hypot(1, t, t * cam.aspect) : 0.5;
      // You'd find a gap in your own rigging to look through.
      const g = this.glass?.on;
      if (g) cam.near = Math.min(subject.spec.length * 0.6, Math.max(1, Math.hypot(g.x - cam.position.x, g.z - cam.position.z) - g.spec.length));
      // The horizon tilts as she rolls, though your head makes up for some of it.
      if (!this.calm) up.lerp(new THREE.Vector3(0, 1, 0).transformDirection(root.matrixWorld), 0.6);
    } else {
      if (other) {
        const k = Math.hypot(other.x - this.beside.x, other.z - this.beside.z) > 1500 ? 1 : 1 - Math.exp(-dt * 6);
        this.beside.x += (other.x - this.beside.x) * k;
        this.beside.z += (other.z - this.beside.z) * k;
        this.beside.y = other.spec.deckHeight * 0.7 + (other.spec.form === 'timber' ? 5 : 3);
        this.reachOut = other.spec.length * 0.8 + 18;
      }
      let d = this.reachOut * this.off;
      // Don't back into our own ship when she's close alongside.
      const gap = Math.hypot(subject.x - this.beside.x, subject.z - this.beside.z);
      const toMe = Math.abs(wrap(bearing(subject.x - this.beside.x, subject.z - this.beside.z) - yaw - Math.PI));
      if (other !== subject && toMe < 0.7) d = Math.min(d, Math.max(22, gap - subject.spec.beam));
      cam.position.copy(this.beside).addScaledVector(way, -d);
    }
    cam.position.y = Math.max(cam.position.y, this.ocean.height(cam.position.x, cam.position.z, true) + 1.4);
    const t = performance.now() / 1000;
    const jolt = this.calm ? 0 : this.shake * this.shake;
    cam.position.x += Math.sin(t * 61) * jolt * 0.35;
    cam.position.y += Math.sin(t * 47) * jolt * 0.35;
    const k = jolt * 0.03 * (cam.fov / WIDE);
    way.x += Math.sin(t * 53) * k;
    way.y += Math.sin(t * 67) * k;
    cam.up.copy(up);
    cam.lookAt(cam.position.clone().add(way));
    cam.fov += ((this.view === 'deck' ? this.fov : 50) - cam.fov) * (1 - Math.exp(-dt * 10));
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.focus.set(cam.position.x, 0, cam.position.z);
    this.ocean.low(cam.position);
    this.sky.position.copy(cam.position);
    (this.sky.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
  }

  render(world: World, subject: Ship, other: Ship | null, simDt: number, dt: number) {
    const low = this.view !== 'map';
    if (!low) this.overhead(subject, other, dt);
    this.shake *= Math.exp(-dt * 4);
    const watched = this.view === 'close' && other ? other.spec.length : 0;
    const span = low ? Math.max(190, watched * 0.9) : clamp(this.zoomNow * 0.62, 75, 1500);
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
    const f = forward(this.look.yaw);
    const lit = this.glass ? this.glass.on : this.view === 'close' ? this.beside : low ? { x: this.focus.x + f.x * 100, z: this.focus.z + f.z * 100 } : this.focus;
    const sx = Math.round(lit.x / snap) * snap;
    const sz = Math.round(lit.z / snap) * snap;
    this.sun.target.position.set(sx, 0, sz);
    this.sun.position.set(sx - 420, 520, sz - 260);

    const far = (s: Ship) => {
      const d = Math.hypot(s.x - this.focus.x, s.z - this.focus.z);
      return this.glass || this.view === 'close' ? Math.min(d, Math.hypot(s.x - (other?.x ?? 0), s.z - (other?.z ?? 0))) : d;
    };
    this.ocean.ships(world.ships.filter((s) => s.status !== 'sunk').map((s) => ({ s, d: far(s) })).sort((a, b) => a.d - b.d).map((q) => q.s));
    this.ocean.update(simDt, world.wind, this.focus, Math.max(1, this.zoomNow / 950));
    this.ocean.simulate(this.renderer, simDt);
    // Ships the camera can't see are left alone: a fleet of sixty is a lot of canvas.
    const view = this.zoomNow * (0.55 + 0.4 * Math.max(1, this.camera.aspect)) + 150;
    // People only move about on the few ships near enough to see them do it.
    const close = (s: Ship) => (low ? far(s) * (this.camera.fov / WIDE) : Math.max(this.zoomNow, far(s)) - 120);
    const lively = new Set([...this.models.values()].filter((m) => m.ship === subject ? low || this.zoomNow < 280 : close(m.ship) < 160).sort((a, b) => close(a.ship) - close(b.ship)).slice(0, LIVELY));
    for (const m of this.models.values()) {
      const s = m.ship;
      const away = Math.hypot(s.x - this.focus.x, s.z - this.focus.z);
      const seen =
        (low && away < 7000) ||
        Math.hypot(s.x - this.focus.x, s.z - this.focus.z) < view + s.spec.length;
      // A wooden ship's small work is lost from far off. The battleship is big enough to show hers.
      m.setFine(low ? s === subject || away * (this.camera.fov / WIDE) < 450 : s.spec.form === 'steel' ? !this.handheld || this.zoomNow < 1500 : this.zoomNow < (this.handheld && s !== subject ? 750 : 1050));
      m.setPlain(this.handheld && s !== subject && this.zoomNow > 1100 && this.models.size > 16 && s.spec.form === 'timber');
      const marks = world.smallArms.marksOf(s);
      m.crew.watch(seen && lively.has(m), marks);
      if (seen) m.update(simDt, world.wind, this.ocean, marks);
      else m.root.visible = false;
    }
    // A few holes a frame: each means feeling for the planking.
    for (const w of this.wounds.splice(0, 8)) this.models.get(w.ship.id)?.scar(w.x, w.y, w.z, w.size);
    this.sky.visible = low;
    this.fog.density = low ? 0.00015 : 0;
    if (low) this.lowCamera(subject, other, dt);
    else this.ocean.low(null);
    // The marker stays the same size on the screen it is likeliest to be read from.
    this.lead.scale.setScalar(Math.max(7, this.zoomNow * 0.009));
    for (const o of [this.laid, this.proposal]) o.scale.setScalar(Math.max(9, this.zoomNow * 0.02));
    for (const o of [this.lead, this.laid, this.proposal]) {
      o.quaternion.identity();
      if (!low) continue;
      // Lying on the sea they'd be edge on, so stand them up to face you.
      o.quaternion.copy(this.camera.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
      o.position.y = 5;
      o.scale.setScalar(o.position.distanceTo(this.camera.position) * (this.camera.fov / WIDE) * (o === this.lead ? 0.018 : 0.035));
    }
    this.aim.plain(low);
    // A chart is for looking down on.
    if (low) this.course.group.visible = false;
    else this.course.update(this.zoomNow, subject);
    if (this.view === 'close') this.aim.group.visible = false;
    // True to life, your own smoke would hide everything you came to see.
    this.smoke.veil.value.set(this.view === 'deck' ? 0.5 : low ? 0.75 : 1, this.view === 'deck' ? 70 : low ? 25 : 8);
    if (simDt > 0) this.wakes(world, simDt);
    this.boats.update(simDt, world.ships, (x, z) => this.ocean.height(x, z, true));
    const wx = -Math.sin(world.wind.from) * 7 * world.wind.strength;
    const wz = Math.cos(world.wind.from) * 7 * world.wind.strength;
    for (const p of [this.smoke, this.wisps, this.foam, this.spray, this.flash]) p.update(simDt, wx, wz);

    this.debris.update(simDt, (x, z) => this.ocean.height(x, z, true), (x, z) => this.splash(x, z, 0.3), low ? 0.5 : 1); // oversized, to be seen from above
    const o = new THREE.Object3D();
    const n = Math.min(MAX_SHOTS, world.shots.length);
    for (let i = 0; i < n; i++) {
      const s = world.shots[i];
      o.position.set(s.x, s.y, s.z);
      o.lookAt(s.x + s.vx, s.y + s.vy, s.z + s.vz);
      // Drawn oversized to be seen from above; nearer true size close to.
      o.scale.setScalar((AMMO[s.ammo].pellets > 1 ? 0.45 : bulk(s.weight)) * (low ? 0.5 : 1));
      o.updateMatrix();
      this.shots.setMatrixAt(i, o.matrix);
      const hot = s.shell;
      this.shots.setColorAt(i, hot ? HOT : BLACK);
      // About a twentieth of a second of flight, like a camera's blur.
      o.scale.z = Math.min(s.travelled, AMMO[s.ammo].speed * (hot ? 0.06 : 0.05));
      o.updateMatrix();
      this.trails.setMatrixAt(i, o.matrix);
      this.trails.setColorAt(i, hot ? HOT : PALE);
    }
    for (const m of [this.shots, this.trails]) {
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    this.sparks.update(simDt);
    this.sheets.update(simDt);
    // The two worst fires near you light up their surroundings.
    const burning = world.ships
      .filter((s) => s.fire > 0.08 && s.status !== 'sunk' && (s.death?.progress ?? 0) < 0.75)
      .map((s) => ({ x: s.x, y: s.spec.deckHeight + 5, z: s.z, power: 260 + 900 * s.fire, d: far(s) / (0.3 + s.fire) }))
      .sort((a, b) => a.d - b.d);
    this.lamps.update(simDt, burning);
    if (low) {
      const distant = [...this.models.values()].filter((m) => far(m.ship) * (this.camera.fov / WIDE) > 900).map((m) => m.root);
      this.mirror.draw(this.renderer, this.scene, this.camera, [
        this.ocean.mesh, this.ocean.near, this.sky, this.foam.mesh, this.wisps.mesh, this.debris.mesh, this.aim.group, this.lead, this.laid, this.proposal, ...distant,
      ]);
    }
    this.picture.draw(this.scene, this.camera);
  }

}

/** How much bigger than a shell gun's its flash, splash and burst should look. */
const BLACK = new THREE.Color(0x0b0b0d);
const PALE = new THREE.Color(0xf3ead2);
const HOT = new THREE.Color(0xffa23c).multiplyScalar(4);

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

  /** From deck level, only the fall of shot is worth drawing. */
  plain(on: boolean) {
    if (on) this.arc.visible = this.edge.visible = this.circle.visible = this.rim.visible = false;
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
      o.scale.setScalar(maxRange(ammo, ship.spec));
    }
    const range = Math.max(30, sol.landing.range);
    const long = ((2 * AMMO[ammo].speed ** 2) / AMMO[ammo].gravity) * G.sigmaElevation * AMMO[ammo].spread * ship.spec.scatter;
    const wide = (turret ? 6 : ship.spec.length * 0.36) * (1 - G.convergence) + range * G.sigmaBearing * AMMO[ammo].spread * ship.spec.scatter;
    for (const o of [this.fall, this.ring]) {
      o.position.set(sol.landing.x, 1, sol.landing.z);
      o.rotation.y = -sol.bearing;
      // Type 3 opens over a whole patch of sea.
      const least = ammo === 'type3' ? TUNING.airburst.radius : turret && longArm(ship.spec) ? (ship.spec.beam > 20 ? 22 : 14) : 0;
      o.scale.set(Math.max(least, wide), 1, Math.max(least, Math.min(long, range * 0.7)));
    }
    const color = !sol.bears ? 0xe5533d : ready > 0.02 ? 0xfff3cf : 0x8fa9ad;
    for (const m of this.mats) m.color.set(color);
  }
}
