import * as THREE from 'three';

/*
 * Light from guns, explosions and fires, falling on ships, sea and smoke alike. The
 * idea of one short list of lamps that everything reads is from the fireworks lab in
 * github.com/dxu/wobble-fx (MIT; see NOTICE).
 */

const FLASHES = 5;
const FIRES = 2;
const ALL = FLASHES + FIRES;
/** A flash is metres wide, so close to it the light levels off. In square metres. */
const WIDE = 140;

// No other point lights exist in the game, so theirs is the only falloff this changes.
const falloff = 'max( pow( lightDistance, decayExponent ), 0.01 )';
if (!THREE.ShaderChunk.lights_pars_begin.includes(falloff)) console.warn('Three.js has changed how lights fall off; flashes will look harsh.');
THREE.ShaderChunk.lights_pars_begin = THREE.ShaderChunk.lights_pars_begin.replace(falloff, `( pow( lightDistance, decayExponent ) + ${WIDE.toFixed(1)} )`);

/** The same lamps for shaders that do their own lighting. */
export const lampUniforms = {
  uLampAt: { value: Array.from({ length: ALL }, () => new THREE.Vector3()) },
  uLampColor: { value: Array.from({ length: ALL }, () => new THREE.Vector3()) },
};

export const LAMPS = /* glsl */ `
  uniform vec3 uLampAt[${ALL}];
  uniform vec3 uLampColor[${ALL}];
  /** Light reaching something as soft as smoke, which takes it from every side. */
  vec3 lampsAt(vec3 p) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < ${ALL}; i++) {
      vec3 d = uLampAt[i] - p;
      sum += uLampColor[i] / (dot(d, d) + ${WIDE.toFixed(1)});
    }
    return sum;
  }
`;

export class Lamps {
  readonly group = new THREE.Group();
  private lamps = Array.from({ length: ALL }, () => ({ light: new THREE.PointLight(0xffffff, 0, 0, 2), power: 0, fade: 0.1 }));
  private t = 0;

  constructor() {
    for (const l of this.lamps) this.group.add(l.light);
  }

  /** `power` falls to a third in `fade` seconds. Guns fired side by side share a lamp. */
  flash(x: number, y: number, z: number, power: number, fade: number, color: number) {
    const all = this.lamps.slice(0, FLASHES);
    const near = all.find((l) => l.power > 20 && Math.hypot(l.light.position.x - x, l.light.position.z - z) < 14);
    const l = near ?? all.reduce((a, b) => (b.power < a.power ? b : a));
    if (!near && l.power > power) return;
    if (near) {
      l.light.position.lerp(new THREE.Vector3(x, y, z), power / (power + l.power));
      l.power = Math.max(power, Math.min(l.power + power * 0.5, power * 2.2));
      l.fade = Math.max(l.fade, fade);
    } else {
      l.light.position.set(x, y, z);
      [l.power, l.fade] = [power, fade];
    }
    l.light.color.set(color);
  }

  clear() {
    for (const l of this.lamps) l.power = l.light.intensity = 0;
  }

  update(dt: number, fires: { x: number; y: number; z: number; power: number }[]) {
    this.t += dt;
    this.lamps.forEach((l, i) => {
      if (i < FLASHES) l.power *= Math.exp(-dt / l.fade);
      else {
        const f = fires[i - FLASHES];
        const flicker = 0.8 + 0.13 * Math.sin(this.t * 11 + i * 2) + 0.09 * Math.sin(this.t * 23.7 + i);
        l.power = f ? f.power * flicker : 0;
        l.light.color.set(0xff7a2a);
        if (f) l.light.position.set(f.x, f.y, f.z);
      }
      if (l.power < 2) l.power = 0;
      l.light.intensity = l.power;
      lampUniforms.uLampAt.value[i].copy(l.light.position);
      const c = l.light.color;
      lampUniforms.uLampColor.value[i].set(c.r, c.g, c.b).multiplyScalar(l.power);
    });
  }
}
