import * as THREE from 'three';
import { TUNING } from '../sim/config';
import type { Point } from '../sim/pilot';

const DOTS = 700;
const INK = 0xa9e6cf;

const flat = (opacity: number) => new THREE.MeshBasicMaterial({ color: INK, transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });

/** Where she has been told to go, drawn on the sea: a dotted track, a ring at each mark, an arrow for the heading to finish on. */
export class CourseOverlay {
  readonly group = new THREE.Group();
  private dots = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2), flat(0.75), DOTS);
  private rings = Array.from({ length: 12 }, () => new THREE.Mesh(new THREE.RingGeometry(0.72, 1, 28).rotateX(-Math.PI / 2), flat(0.95)));
  private arrow: THREE.Mesh;
  /** The field of fire on the side to be engaged. */
  private fan: THREE.Mesh;
  private track: Point[] = [];
  private marks: Point[] = [];

  constructor() {
    const s = new THREE.Shape();
    s.moveTo(-0.13, 1.3).lineTo(-0.13, 3.1).lineTo(-0.5, 3.1).lineTo(0, 4.1).lineTo(0.5, 3.1).lineTo(0.13, 3.1).lineTo(0.13, 1.3).closePath();
    // Drawn pointing north, which is -z.
    this.arrow = new THREE.Mesh(new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2), flat(0.95));
    this.dots.frustumCulled = false;
    // Centred on east: her starboard side when the arrow points north.
    this.fan = new THREE.Mesh(new THREE.RingGeometry(1.5, 6, 24, 1, -TUNING.gunnery.traverse, TUNING.gunnery.traverse * 2).rotateX(-Math.PI / 2), flat(0.3));
    (this.fan.material as THREE.MeshBasicMaterial).color.set(0xe3a53c);
    this.group.add(this.fan, this.dots, ...this.rings, this.arrow);
    this.group.position.y = 1;
    for (const o of this.group.children) o.renderOrder = 3;
    this.set(null);
  }

  set(c: { track: Point[]; marks: Point[]; heading: number | null; side?: number } | null) {
    this.track = c?.track ?? [];
    this.marks = c?.marks ?? [];
    this.group.visible = !!c && this.marks.length > 0;
    const end = this.marks[this.marks.length - 1];
    this.arrow.visible = !!end && c!.heading !== null;
    this.fan.visible = this.arrow.visible && !!c!.side;
    if (!this.arrow.visible) return;
    this.fan.position.set(end.x, 0, end.z);
    this.fan.rotation.y = -c!.heading! + (c!.side === -1 ? Math.PI : 0);
    this.arrow.position.set(end.x, 0, end.z);
    this.arrow.rotation.y = -c!.heading!;
  }

  /** Keeps everything the same size on the screen. `from` is where she is now: the track behind her is done with. */
  update(zoom: number, from: Point) {
    if (!this.group.visible) return;
    const size = Math.max(5, zoom * 0.014);
    this.rings.forEach((r, i) => {
      const m = this.marks[i];
      r.visible = !!m;
      if (m) r.position.set(m.x, 0, m.z);
      r.scale.setScalar(size);
    });
    this.arrow.scale.setScalar(size);
    this.fan.scale.setScalar(size);
    let start = 0;
    let least = Infinity;
    // She's near the start of a track redrawn every second, even if it crosses itself later on.
    this.track.slice(0, 8).forEach((p, i) => {
      const d = Math.hypot(p.x - from.x, p.z - from.z);
      if (d < least) [least, start] = [d, i];
    });
    const gap = size * 1.5;
    const m = new THREE.Matrix4();
    const dot = size * 0.17;
    let n = 0;
    let owed = gap;
    for (let i = start + 1; i < this.track.length && n < DOTS; i++) {
      const [a, b] = [this.track[i - 1], this.track[i]];
      const long = Math.hypot(b.x - a.x, b.z - a.z);
      for (; owed <= long && n < DOTS; owed += gap) {
        const k = owed / long;
        this.dots.setMatrixAt(n++, m.makeScale(dot, 1, dot).setPosition(a.x + (b.x - a.x) * k, 0, a.z + (b.z - a.z) * k));
      }
      owed -= long;
    }
    this.dots.count = n;
    this.dots.instanceMatrix.needsUpdate = true;
  }
}
