import * as THREE from 'three';

interface Chip {
  p: THREE.Vector3;
  v: THREE.Vector3;
  q: THREE.Quaternion;
  axis: THREE.Vector3;
  spin: number;
  size: THREE.Vector3;
  age: number;
  life: number;
  afloat: boolean;
}

export interface Shatter {
  x: number;
  y: number;
  z: number;
  /** Which way most of it flies. Need not be a unit vector. */
  dx: number;
  dz: number;
  count: number;
  /** Length of the longest pieces, in metres. */
  long: number;
  speed: number;
  /** How much longer than usual it floats. */
  last?: number;
  /** Paint on the outside face. The rest is bare timber. */
  paint: string;
}

const TIMBER = ['#e0bd84', '#cfa568', '#b98d55', '#e9cd9c', '#8d6238'].map((c) => new THREE.Color(c));
const r = Math.random;

/** Broken planks and slivers: real tumbling pieces that fall in the sea and float a while. Drawn in one call. */
export class Debris {
  readonly mesh: THREE.InstancedMesh;
  private chips: (Chip | null)[];
  private next = 0;
  private live = 0;

  constructor(private capacity: number) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.9 }), capacity);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.setColorAt(0, TIMBER[0]);
    this.chips = Array.from({ length: capacity }, () => null);
    this.clear();
  }

  clear() {
    this.chips.fill(null);
    this.live = 0;
    const none = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.capacity; i++) this.mesh.setMatrixAt(i, none);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  shatter(s: Shatter) {
    const d = Math.hypot(s.dx, s.dz) || 1;
    const paint = new THREE.Color(s.paint);
    for (let n = 0; n < s.count; n++) {
      // Mostly slivers, with a few lengths of plank among them.
      const plank = r() < 0.22;
      const length = s.long * (plank ? 0.55 + r() * 0.45 : 0.15 + r() * r() * 0.6);
      const go = s.speed * (plank ? 0.55 : 1) * (0.3 + r() * 0.9);
      const aside = (r() - 0.5) * 1.5;
      const i = this.next;
      this.next = (i + 1) % this.capacity;
      if (!this.chips[i]) this.live++;
      this.chips[i] = {
        p: new THREE.Vector3(s.x + (r() - 0.5) * 1.5, s.y + (r() - 0.5), s.z + (r() - 0.5) * 1.5),
        v: new THREE.Vector3((s.dx / d - (s.dz / d) * aside) * go, (0.35 + r() * 0.95) * (4 + s.speed * 0.8), (s.dz / d + (s.dx / d) * aside) * go),
        q: new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6.3, r() * 6.3, r() * 6.3)),
        axis: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
        spin: (4 + r() * 12) / Math.sqrt(1 + length * 0.4),
        size: new THREE.Vector3(length, plank ? 0.28 : 0.2 + r() * 0.14, plank ? 0.6 + r() * 0.5 : 0.2 + r() * 0.24),
        age: 0,
        life: (7 + r() * 9) * (s.last ?? 1),
        afloat: false,
      };
      this.mesh.setColorAt(i, plank && r() < 0.6 ? paint : TIMBER[(r() * TIMBER.length) | 0]);
    }
    this.mesh.instanceColor!.needsUpdate = true;
  }

  update(dt: number, height: (x: number, z: number) => number, splash: (x: number, z: number) => void, scale = 1) {
    if (!this.live || dt <= 0) return;
    const m = new THREE.Matrix4();
    const turn = new THREE.Quaternion();
    const size = new THREE.Vector3();
    const flat = new THREE.Quaternion();
    const level = new THREE.Euler(0, 0, 0, 'YXZ');
    this.chips.forEach((c, i) => {
      if (!c) return;
      c.age += dt;
      if (c.age > c.life) {
        this.chips[i] = null;
        this.live--;
        this.mesh.setMatrixAt(i, m.makeScale(0, 0, 0));
        return;
      }
      if (!c.afloat) {
        c.v.y -= 14 * dt;
        c.v.multiplyScalar(1 - 0.35 * dt);
        c.p.addScaledVector(c.v, dt);
        c.q.premultiply(turn.setFromAxisAngle(c.axis, c.spin * dt));
        if (c.p.y < height(c.p.x, c.p.z)) {
          c.afloat = true;
          if (c.size.x > 1.6) splash(c.p.x, c.p.z);
        }
      } else {
        // Settle flat on the swell and drift to a stop.
        c.v.multiplyScalar(Math.exp(-2.5 * dt));
        c.p.x += c.v.x * dt;
        c.p.z += c.v.z * dt;
        c.p.y = height(c.p.x, c.p.z) + 0.12;
        level.setFromQuaternion(c.q);
        c.q.slerp(flat.setFromEuler(level.set(0, level.y, 0)), Math.min(1, dt * 3));
      }
      // Waterlogged pieces dwindle away at the end.
      size.copy(c.size).multiplyScalar(scale * Math.min(1, (c.life - c.age) / 1.5));
      this.mesh.setMatrixAt(i, m.compose(c.p, c.q, size));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
