import * as THREE from 'three';
import { DECK_PLANK, SIDE_PLANK } from './scale';

/** Wooden decks are this colour, which is how the surface knows to lay planks on them. */
export const DECK = '#b59768';
const deckRgb = new THREE.Color(DECK).toArray().map((n) => n.toFixed(4)).join(', ');
const metres = (n: number) => n.toFixed(3);

export const NOISE = /* glsl */ `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }`;

/** Painted vertex colours with a surface on top: planks, grain and grime on timber, plating and rust on metal. */
export function weathered(kind: 'timber' | 'metal') {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: kind === 'metal' ? 0.62 : 0.8, metalness: kind === 'metal' ? 0.15 : 0, side: THREE.DoubleSide });
  mat.defines = { ...mat.defines, [kind === 'metal' ? 'METAL' : 'TIMBER']: 1 };
  mat.onBeforeCompile = (sh) => {
    const vary = 'varying vec3 vObj; varying vec3 vObjN; varying float vTall;';
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${vary}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position; vObjN = normal; vTall = (modelMatrix * vec4(position, 1.0)).y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${vary}\n${NOISE}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        vec3 face = abs(normalize(vObjN));
        bool flatTop = face.y > 0.7;
        float along = face.z > 0.7 ? vObj.x : vObj.z;
        float across = flatTop ? (face.z > 0.7 ? vObj.z : vObj.x) : vObj.y;
        float upright = 1.0 - smoothstep(0.3, 0.7, face.y);
        // Wet to just above the waterline, unevenly.
        float wet = upright * (1.0 - smoothstep(0.5, 1.9, vTall + (vnoise(vec2(along * 0.5, 3.0)) - 0.5) * 1.2));
        float grime = upright * smoothstep(0.52, 0.9, vnoise(vec2(along * 1.7, vObj.y * 0.14))) * vnoise(vec2(along * 0.15, 9.0));
        float broad = vnoise(vec2(along * 0.22, across * 0.9)) - 0.5;
        #ifdef TIMBER
          float near = 1.0 - smoothstep(0.3, 1.1, fwidth(across * 13.0));
          float grain = vnoise(vec2(along * 0.6, across * 13.0)) * 0.65 + vnoise(vec2(along * 2.3, across * 31.0)) * 0.35 - 0.5;
          diffuseColor.rgb *= 1.0 + broad * 0.26 + grain * 0.42 * near;
          // Where one plank butts against the next.
          bool laid = flatTop && distance(vColor.rgb, vec3(${deckRgb})) < 0.01;
          float plank = laid ? ${metres(DECK_PLANK)} : ${metres(SIDE_PLANK)};
          float row = floor(across / plank);
          float butt = abs(fract(along / 6.5 + hash(vec2(row, 2.0))) - 0.5) * 6.5;
          diffuseColor.rgb *= 1.0 - 0.45 * (1.0 - smoothstep(0.02, 0.05 + fwidth(along), butt)) * near;
          if (laid) {
            float fine = 1.0 - smoothstep(0.15, 0.6, fwidth(across / plank));
            diffuseColor.rgb *= 1.0 + (hash(vec2(row, floor(along / 6.5 + hash(vec2(row, 2.0))))) - 0.5) * 0.2 * fine;
            diffuseColor.rgb *= 1.0 - 0.45 * fine * smoothstep(0.86, 0.96, abs(fract(across / plank) - 0.5) * 2.0);
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.52, 0.47), grime * 0.7);
        #else
          float near = 1.0 - smoothstep(0.1, 0.5, fwidth(along));
          float course = floor(across / 2.3);
          float seam = min(abs(fract(across / 2.3) - 0.5) * 2.3, abs(fract(along / 7.0 + course * 0.5) - 0.5) * 7.0);
          diffuseColor.rgb *= 1.0 + broad * 0.16;
          diffuseColor.rgb *= 1.0 - 0.28 * upright * near * (1.0 - smoothstep(0.02, 0.09, seam));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.085, 0.035), grime * 0.42);
          // A battleship's deck is laid with timber over the steel.
          if (flatTop && diffuseColor.r > diffuseColor.b * 1.6) {
            float fine = 1.0 - smoothstep(0.15, 0.6, fwidth(across / 0.24));
            float gap = abs(fract(across / 0.24) - 0.5) * 2.0;
            diffuseColor.rgb *= 1.0 + (hash(vec2(floor(across / 0.24), floor(along / 7.0))) - 0.5) * 0.22 * fine;
            diffuseColor.rgb *= 1.0 - 0.4 * fine * smoothstep(0.8, 0.95, gap);
          }
        #endif
        diffuseColor.rgb *= 1.0 - wet * 0.42;`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor + broad * 0.18, 0.24, wet);');
  };
  return mat;
}

/** Canvas lets the sun through: a sail glows when it stands between you and the light. */
export function translucent(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <lights_fragment_end>',
      /* glsl */ `#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
        reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.9, 0.72) * directionalLights[0].color * max(0.0, -dot(normal, directionalLights[0].direction)) * 0.13;
      #endif`,
    );
  };
  return mat;
}
