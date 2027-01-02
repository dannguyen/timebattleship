import * as THREE from 'three';
import { toLocal } from '../sim/damage';
import { clamp } from '../sim/math';
import type { Ship, Side } from '../sim/ship';
import type { Marks, Musketry } from '../sim/smallarms';
import { Hands, type Man } from './crew';
import { figure } from './details';
import { deckAt } from './walk';

/*
 * People, drawn as a handful of separate boxes and a ball each, with nothing
 * joining them up. A pose only says where each shape goes. Ships far off keep
 * one standing shape per man, which costs next to nothing.
 */

/** Where a shape goes, in a man's own axes: y up from the deck, facing -z. Turned about x, then z. */
interface Shape {
  x: number;
  y: number;
  z: number;
  rx: number;
  rz: number;
}
const PARTS = ['legL', 'legR', 'body', 'armL', 'armR', 'hat', 'tool', 'head'] as const;
type Part = (typeof PARTS)[number];
type Pose = Record<Part, Shape>;

/** Width, height and depth. The head is a ball. */
const SIZE: Record<Part, [number, number, number]> = {
  legL: [0.14, 0.7, 0.18], legR: [0.14, 0.7, 0.18], body: [0.4, 0.58, 0.25], armL: [0.1, 0.54, 0.12], armR: [0.1, 0.54, 0.12], hat: [0.3, 0.1, 0.3], tool: [0.05, 1.4, 0.06], head: [0.15, 0.15, 0.15],
};

const at = (x: number, y: number, z: number, rx = 0, rz = 0): Shape => ({ x, y, z, rx, rz });
const FORWARD = -Math.PI / 2;

const standing = (): Pose => ({
  legL: at(-0.1, 0.36, 0), legR: at(0.1, 0.36, 0), body: at(0, 1.04, 0), armL: at(-0.28, 1.05, 0), armR: at(0.28, 1.05, 0), hat: at(0, 1.69, 0), head: at(0, 1.51, 0),
  // Nothing in his hands.
  tool: at(0, 0, 0, NaN),
});

/** One knee on the deck. */
function kneel(p: Pose) {
  for (const k of ['body', 'armL', 'armR', 'hat', 'head'] as const) p[k].y -= 0.45;
  p.legL = at(-0.1, 0.1, 0.25, FORWARD);
  p.legR = at(0.12, 0.3, -0.22);
  return p;
}

/** Takes up a musket: at the shoulder, kicked back by this much. */
function shoulderArms(p: Pose, kick: number) {
  const y = p.head.y - 0.02;
  p.tool = at(0.1, y + kick * 0.06, -0.5 + kick * 0.12, FORWARD + kick * 0.12);
  p.armR = at(0.2, y - 0.09, -0.2, FORWARD);
  p.armL = at(-0.06, y - 0.12, -0.42, FORWARD + 0.1, -0.2);
  p.body.rx = -0.06;
  return p;
}

/** How a man is holding himself. `beat` is his own clock, so they aren't all in step. */
export function pose(m: Man, kneels: boolean): Pose {
  const p = standing();
  const { act, t } = m;
  const beat = t * (0.9 + m.quick * 0.2) + m.paced;
  if (act === 'walk') {
    const k = Math.sin(m.paced * 3.6);
    p.legL = at(-0.1, 0.37, -0.2 * k, 0.5 * k);
    p.legR = at(0.1, 0.37, 0.2 * k, -0.5 * k);
    p.armL = at(-0.28, 1.05, 0.14 * k, -0.5 * k);
    p.armR = at(0.28, 1.05, -0.14 * k, 0.5 * k);
    p.body.rx = -0.12;
    if (m.armed) {
      // Carried across him.
      p.tool = at(0.02, 1.05, -0.24, 0, 0.75);
      p.armR = at(0.24, 1.02, -0.14, FORWARD * 0.6);
      p.armL = at(-0.24, 1.08, -0.14, FORWARD * 0.6);
    }
  } else if (act === 'ready') {
    if (kneels) kneel(p);
    shoulderArms(p, 0);
  } else if (act === 'fire') {
    if (kneels) kneel(p);
    shoulderArms(p, clamp(1 - t * 3, 0, 1));
  } else if (act === 'load') {
    // Down behind the bulwark, butt on the deck, and ram it home.
    const ram = Math.sin(beat * 4.2);
    kneel(p);
    p.tool = at(0.06, 0.72, -0.42, 0.1);
    p.armR = at(0.2, 1.02 + 0.13 * ram, -0.24, FORWARD * 0.75);
    p.armL = at(-0.16, 0.68, -0.24, FORWARD * 0.9);
  } else if (act === 'ram') {
    const k = Math.sin(beat * 3.4);
    p.tool = at(0.12, 1.12, -0.5 - 0.22 * k, FORWARD);
    p.armL = at(-0.14, 1.16, -0.32 - 0.16 * k, FORWARD);
    p.armR = at(0.24, 1.16, -0.2 - 0.16 * k, FORWARD);
    p.body = at(0, 1.02, -0.07 * k, -0.12 - 0.14 * k);
    p.head.z = p.hat.z = -0.12 - 0.13 * k;
    p.legL = at(-0.1, 0.36, -0.16, 0.22);
    p.legR = at(0.1, 0.36, 0.14, -0.22);
  } else if (act === 'haul') {
    // Leaning back on a tackle, a heave at a time.
    const k = 0.5 + 0.5 * Math.sin(beat * 3);
    const lean = 0.2 + 0.32 * k;
    p.body = at(0, 0.99, 0.1 + 0.16 * k, lean);
    p.head = at(0, 1.43 - 0.05 * k, 0.24 + 0.26 * k);
    p.hat = at(0, 1.6 - 0.05 * k, 0.28 + 0.28 * k, lean);
    p.armL = at(-0.2, 1.1, -0.16 + 0.1 * k, FORWARD);
    p.armR = at(0.2, 1.1, -0.24 + 0.1 * k, FORWARD);
    p.legL = at(-0.12, 0.35, -0.16, -0.35);
    p.legR = at(0.12, 0.35, -0.04, -0.3);
  } else if (act === 'clear') {
    // Hands over his ears.
    p.armL = at(-0.28, 1.36, 0, 0, -0.45);
    p.armR = at(0.28, 1.36, 0, 0, 0.45);
    p.body.rx = 0.1;
    p.head.z = p.hat.z = 0.05;
  } else if (act === 'stand-by') {
    p.armL = at(-0.26, 1.03, -0.07, FORWARD * 0.25);
    p.armR = at(0.26, 1.03, -0.07, FORWARD * 0.25);
    p.body.rx = -0.08;
    p.head.z = p.hat.z = -0.05;
  } else if (act === 'boats') {
    const k = Math.sin(beat * 2.6);
    p.armL = at(-0.24, 1.3 + 0.12 * k, -0.26, FORWARD * 1.2);
    p.armR = at(0.24, 1.3 - 0.12 * k, -0.26, FORWARD * 1.2);
    p.body.rx = -0.16;
  } else if (act === 'leap') {
    p.armL = at(-0.3, 1.5, -0.06, 0, 0.5);
    p.armR = at(0.3, 1.5, -0.06, 0, -0.5);
    p.legL = at(-0.1, 0.4, -0.16, 0.6);
    p.legR = at(0.1, 0.4, 0.14, -0.5);
  } else if (act === 'down' || act === 'dead') {
    const limp = clamp(t * 2, 0, 1);
    p.armL = at(-0.28 - 0.12 * limp, 1.05 + 0.24 * limp, 0, 0, 1.9 * limp);
    p.armR = at(0.28 + 0.1 * limp, 1.05 - 0.02 * limp, 0, 0, 0.5 * limp);
    p.legL.x -= 0.06 * limp;
    p.legL.rz = -0.14 * limp;
    p.legR.rz = 0.2 * limp;
    p.legR.x += 0.07 * limp;
    // His hat comes off.
    p.hat = at(0.28 * limp, 1.69 + 0.2 * limp, 0.06 * limp, 0.3 * limp);
  }
  return p;
}

/** How far over he is, from upright to flat on the deck, in radians. */
export function laid(m: Man): number {
  const flat = Math.PI / 2;
  if (m.act === 'dead') return flat * clamp(m.t / 0.55, 0, 1) ** 2;
  if (m.act === 'down') return flat * Math.min(clamp(m.t / 0.4, 0, 1) ** 2, clamp((m.last - m.t) / 0.9, 0, 1));
  return 0;
}

const TIMBER_DRESS = ['#ffffff', '#8ea2d6', '#e39a86', '#d8c79a', '#6f82b5'];
const STEEL_DRESS = ['#ffffff', '#e9ecef', '#5f6f92'];

export class CrewModel {
  readonly group = new THREE.Group();
  readonly hands: Hands;
  private far: THREE.InstancedMesh;
  private near: { boxes: THREE.InstancedMesh; balls: THREE.InstancedMesh } | null = null;
  private coats: THREE.Color[];
  private lively = false;
  private stale = true;

  constructor(
    private ship: Ship,
    spots: [number, number, number, number][],
    /** What her marines wear. */
    coat: string,
  ) {
    const { spec } = ship;
    this.hands = new Hands(ship, spots);
    const dress = (spec.form === 'timber' ? TIMBER_DRESS : STEEL_DRESS).map((c) => new THREE.Color(c));
    const marine = new THREE.Color(coat);
    this.coats = this.hands.men.map((m, i) => (spec.form === 'timber' && spec.year >= 1690 && m.role === 'arms' && i % 3 ? marine : dress[(i * 7) % dress.length]));
    this.far = new THREE.InstancedMesh(figure(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), spots.length);
    this.coats.forEach((c, i) => this.far.setColorAt(i, c));
    this.far.frustumCulled = false;
    this.group.add(this.far);
  }

  /** Whether anybody is near enough to see what they are doing. */
  watch(on: boolean, marks: Marks | null) {
    if (on === this.lively) return;
    this.lively = on;
    this.stale = true;
    // Whatever happened while nobody was looking is over.
    if (on) this.hands.settle(marks);
    if (on && !this.near) this.build();
    this.far.visible = !on;
    if (this.near) this.near.boxes.visible = this.near.balls.visible = on;
  }

  private build() {
    const n = this.hands.men.length;
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85 });
    const boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, n * (PARTS.length - 1));
    const balls = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), mat, n);
    const [skin, legs, hat, wood] = ['#d8a47c', '#d8d2c2', '#2c2825', '#5b3d26'].map((c) => new THREE.Color(c));
    this.coats.forEach((c, i) => {
      for (const [k, part] of PARTS.entries()) if (part !== 'head') boxes.setColorAt(i * (PARTS.length - 1) + k, { legL: legs, legR: legs, body: c, armL: c, armR: c, hat, tool: wood }[part]);
      balls.setColorAt(i, skin);
    });
    for (const m of [boxes, balls]) {
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
    }
    this.near = { boxes, balls };
  }

  /** Something has hit her, at this point on the sea and this height above it. */
  struck(x: number, y: number, z: number, weight: number, exploded: boolean) {
    if (!this.lively) return;
    const p = toLocal(this.ship, x, y, z);
    const f = clamp(p.f, -this.ship.spec.length / 2, this.ship.spec.length / 2);
    this.hands.blow(f, p.s, y - deckAt(this.ship.spec, f) - 0.5, (0.7 + 0.5 * Math.cbrt(weight)) * (exploded ? 1.7 : 1));
  }

  /** Her men fire. Gives the muzzles, where they are and which way they point, in the world. */
  volley(e: Musketry) {
    const at = toLocal(this.ship, e.foe.x, 0, e.foe.z);
    return this.hands.volley(e.side, e.rounds, e.weapon.name, at, this.lively).map((m) => {
      const p = new THREE.Vector3(m.s, m.y, -m.f).applyMatrix4(this.group.matrixWorld);
      const d = new THREE.Vector3(Math.sin(m.face), 0, -Math.cos(m.face)).transformDirection(this.group.matrixWorld);
      return { p, d };
    });
  }

  update(dt: number, marks: Marks | null) {
    if (!this.lively) {
      if (this.hands.settle(marks) || this.stale) this.drawFar();
      this.stale = false;
      return;
    }
    const foe = (side: Side) => {
      const on = marks?.[side]?.foe;
      return on ? toLocal(this.ship, on.x, 0, on.z) : null;
    };
    this.hands.update(dt, marks, { [-1]: foe(-1), [1]: foe(1) } as Record<Side, { f: number; s: number } | null>);
    if (dt > 0 || this.stale) this.drawNear();
    this.stale = false;
  }

  /** His feet, his turn, and how far he has toppled. */
  private stand(m: Man, out: THREE.Matrix4) {
    const { spec } = this.ship;
    const over = laid(m);
    // Lying, he rests on his back or chest and not on the deck's centreline through him.
    out.makeRotationY(-m.face).setPosition(m.s, deckAt(spec, m.f) + m.up + 0.14 * Math.sin(over), -m.f);
    if (over) out.multiply(TILT.makeRotationX(m.supine ? over : -over));
    return out;
  }

  private drawFar() {
    const mat = new THREE.Matrix4();
    this.hands.men.forEach((m, i) => this.far.setMatrixAt(i, m.act === 'gone' || m.act === 'below' ? NOWHERE : this.stand(m, mat)));
    this.far.instanceMatrix.needsUpdate = true;
  }

  private drawNear() {
    const { boxes, balls } = this.near!;
    const [man, part, size] = [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Vector3()];
    const stride = PARTS.length - 1;
    this.hands.men.forEach((m, i) => {
      if (m.act === 'gone' || m.act === 'below') {
        for (let k = 0; k < stride; k++) boxes.setMatrixAt(i * stride + k, NOWHERE);
        balls.setMatrixAt(i, NOWHERE);
        return;
      }
      this.stand(m, man);
      const p = pose(m, this.hands.kneels(m));
      for (let k = 0; k < PARTS.length; k++) {
        const name = PARTS[k];
        const s = p[name];
        const mesh = name === 'head' ? balls : boxes;
        const at = name === 'head' ? i : i * stride + k;
        if (Number.isNaN(s.rx)) {
          mesh.setMatrixAt(at, NOWHERE);
          continue;
        }
        part.makeRotationFromEuler(EULER.set(s.rx, 0, s.rz)).scale(size.set(...SIZE[name])).setPosition(s.x, s.y, s.z).premultiply(man);
        mesh.setMatrixAt(at, part);
      }
    });
    boxes.instanceMatrix.needsUpdate = balls.instanceMatrix.needsUpdate = true;
  }
}

const NOWHERE = new THREE.Matrix4().makeScale(0, 0, 0);
const TILT = new THREE.Matrix4();
const EULER = new THREE.Euler();
