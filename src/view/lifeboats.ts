import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { forward, starboard } from '../sim/math';
import type { Ship } from '../sim/ship';
import { figure, shipsBoat } from './details';

interface Boat {
  mesh: THREE.Mesh;
  oars: THREE.LineSegments;
  vx: number;
  vz: number;
  age: number;
}

const LIFE = 150;

/** People getting away from lost ships, rowing clear in whatever boats will float. */
export class Lifeboats {
  readonly group = new THREE.Group();
  private boats: Boat[] = [];
  private sent = new Map<number, number>();
  private geo: THREE.BufferGeometry | null = null;
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  private oarGeo = new THREE.BufferGeometry().setFromPoints([-1.6, 0, 1.6].flatMap((z) => [-1, 1].flatMap((s) => [new THREE.Vector3(s * 0.7, 1.2, z), new THREE.Vector3(s * 3.4, 0.1, z + 0.5)])));
  private oarMat = new THREE.LineBasicMaterial({ color: 0xd8c094 });

  clear() {
    for (const b of this.boats) this.group.remove(b.mesh);
    this.boats = [];
    this.sent.clear();
  }

  private shape() {
    return (this.geo ??= mergeGeometries([
      shipsBoat(8.5, 2.5, '#e0d6bd'),
      ...[-2.4, -1.3, -0.2, 0.9, 2, 3].flatMap((z, i) => (i % 2 ? [-0.5, 0.5] : [0.1]).map((x) => figure().scale(0.9, 0.72, 0.9).translate(x, 0.5, z))),
    ]));
  }

  private launch(s: Ship, n: number) {
    const f = forward(s.heading);
    const o = starboard(s.heading);
    const side = n % 2 ? 1 : -1;
    const along = ((n * 0.37) % 1 - 0.5) * s.spec.length * 0.6;
    const out = s.spec.beam / 2 + 3;
    const mesh = new THREE.Mesh(this.shape(), this.mat);
    mesh.castShadow = true;
    mesh.position.set(s.x + f.x * along + o.x * side * out, 0, s.z + f.z * along + o.z * side * out);
    const pull = 1.5 + Math.random() * 0.8;
    const slant = (Math.random() - 0.5) * 1.2;
    const vx = (o.x * side + f.x * slant) * pull;
    const vz = (o.z * side + f.z * slant) * pull;
    mesh.rotation.y = Math.atan2(-vx, -vz);
    const oars = new THREE.LineSegments(this.oarGeo, this.oarMat);
    mesh.add(oars);
    this.group.add(mesh);
    this.boats.push({ mesh, oars, vx, vz, age: 0 });
  }

  update(dt: number, ships: Ship[], height: (x: number, z: number) => number) {
    for (const s of ships) {
      const d = s.death;
      // Nobody gets a boat away from a ship that has blown up.
      if (!d || s.blownUp || s.status !== 'sinking') continue;
      const sent = this.sent.get(s.id) ?? 0;
      const all = Math.min(6, Math.ceil(s.crew / 90));
      if (sent < all && d.age > 4 + sent * 5 && d.progress < 0.6) {
        this.launch(s, sent);
        this.sent.set(s.id, sent + 1);
      }
    }
    this.boats = this.boats.filter((b) => {
      b.age += dt;
      if (b.age > LIFE) {
        this.group.remove(b.mesh);
        return false;
      }
      const p = b.mesh.position;
      // Pull hard to get clear, then lie on the oars.
      const k = Math.max(0.15, 1 - b.age / 60) * (0.75 + 0.25 * Math.sin(b.age * 2.6));
      p.x += b.vx * k * dt;
      p.z += b.vz * k * dt;
      p.y = height(p.x, p.z) - 0.35;
      b.mesh.rotation.z = 0.05 * Math.sin(b.age * 1.3);
      b.oars.rotation.y = 0.28 * Math.sin(b.age * 2.6);
      b.mesh.scale.setScalar(Math.min(1, (LIFE - b.age) / 4));
      return true;
    });
  }
}
