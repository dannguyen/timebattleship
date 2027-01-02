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

/** Tilts the surface to follow a height in metres, as a bump map would, without needing one. */
export const BUMP = /* glsl */ `
  vec3 bumped(vec3 at, vec3 n, float h, float facing) {
    vec3 sx = dFdx(at), sy = dFdy(at);
    vec3 r1 = cross(sy, n), r2 = cross(n, sx);
    float det = dot(sx, r1) * facing;
    vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
    return normalize(abs(det) * n - grad);
  }`;

/** A deck that has been lived on: silvered by sun and salt, trodden, patched, stained and scratched. `w` is the width of a plank, `age` how hard it has been used. */
const WORN_DECK = /* glsl */ `
  vec3 wornDeck(vec3 c, float along, float across, float w, float age, out float h) {
    float px = max(fwidth(along), fwidth(across));
    float fine = 1.0 - smoothstep(0.15, 0.6, px / w);
    float close = 1.0 - smoothstep(0.004, 0.02, px);
    float row = floor(across / w);
    float run = along / 6.5 + hash(vec2(row, 2.0));
    vec2 id = vec2(row, floor(run));
    float one = hash(id), two = hash(id + 17.3);
    float lum = dot(c, vec3(0.3, 0.59, 0.11));
    // Bare wood goes grey in the weather, in some places and some planks more than others.
    float silver = smoothstep(0.25, 0.8, vnoise(vec2(along * 0.17, across * 0.4)) * 0.6 + one * 0.45);
    c = mix(c, lum * vec3(1.0, 0.95, 0.86), (0.3 + 0.5 * silver) * age);
    // No two planks alike. Now and then the carpenter has let in a new one.
    c *= 1.0 + (two - 0.5) * 0.34 * fine * age;
    if (one > 0.955) c = mix(c, lum * vec3(1.45, 1.1, 0.68), 0.7 * fine * age);
    // Paler where feet have worn it, with dirt between.
    float trod = vnoise(vec2(along * 0.28 + 40.0, across * 0.75));
    c *= 1.0 + (trod - 0.55) * 0.42 * age;
    // Old spills: tar, rust and wet rope.
    vec2 q = vec2(along, across);
    float spill = vnoise(q * 0.9 + 7.0) * 0.65 + vnoise(q * 3.7) * 0.25 + vnoise(q * 11.0) * 0.1;
    c = mix(c, c * vec3(0.5, 0.44, 0.38), smoothstep(0.66, 0.8, spill) * 0.75 * age);
    // Grain, standing proud where the soft wood has gone, and a knot here and there.
    float ripple = vnoise(vec2(along * 0.9, row * 5.0)) * 0.05;
    float grain = vnoise(vec2(along * 1.3 + one * 50.0, (across + ripple) * 62.0)) - 0.5;
    c *= 1.0 + grain * 0.34 * close;
    h = grain * 0.0025 * close;
    vec2 knot = vec2((fract(along / 1.7 + two * 9.0) - 0.5) * 1.7, (fract(across / w) - 0.3 - 0.4 * one) * w);
    if (hash(vec2(row, floor(along / 1.7 + two * 9.0))) > 0.72) c *= 1.0 - 0.5 * close * (1.0 - smoothstep(0.012, 0.03, length(knot * vec2(0.55, 1.0))));
    // Gouges and drag marks, running roughly fore and aft.
    vec2 k = vec2(along + across * 0.35, across - along * 0.11);
    float drag = smoothstep(0.86, 0.93, vnoise(vec2(k.x * 0.8, k.y * 38.0))) * smoothstep(0.45, 0.7, vnoise(k * 0.7 + 3.0));
    c *= 1.0 + 0.35 * drag * close * age;
    h -= 0.004 * drag * close * age;
    // Pitch in the seams, wider where it has crept out in the sun. Planks cup, so they darken towards it.
    float edge = (0.5 - abs(fract(across / w) - 0.5)) * w;
    float pitch = 0.005 + 0.01 * smoothstep(0.5, 0.9, vnoise(vec2(along * 1.9, row * 3.0)));
    c *= 1.0 - 0.16 * fine * (1.0 - smoothstep(0.0, 0.05, edge));
    c *= 1.0 - 0.72 * fine * (1.0 - smoothstep(pitch, pitch + 0.006 + px, edge));
    // Each plank cups a little, and the pitch has sunk in the seam.
    h += fine * (0.004 * (1.0 - smoothstep(0.0, 0.05, edge)) - 0.011 * (1.0 - smoothstep(pitch, pitch + 0.008 + px, edge)));
    // Butts, and the plugs over the fastenings each side of them and at every beam.
    float butt = (0.5 - abs(fract(run) - 0.5)) * 6.5;
    c *= 1.0 - 0.65 * fine * (1.0 - smoothstep(0.006, 0.014 + px, butt));
    h -= 0.008 * fine * (1.0 - smoothstep(0.006, 0.016 + px, butt));
    vec2 plug = vec2((fract(fract(run) * 6.5 / 1.3 + 0.06) - 0.12) * 1.3, abs(fract(across / w) - 0.5) * w - w * 0.24);
    c *= 1.0 - 0.45 * close * (1.0 - smoothstep(0.011, 0.016, length(plug)));
    h -= 0.0025 * close * (1.0 - smoothstep(0.009, 0.016, length(plug)));
    return c;
  }`;

/** Painted vertex colours with a surface on top: planks, grain and grime on timber, plating and rust on metal. */
export function weathered(kind: 'timber' | 'metal', spar?: 'up' | 'athwart') {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: kind === 'metal' ? 0.62 : 0.8, metalness: kind === 'metal' ? 0.15 : 0, side: THREE.DoubleSide });
  mat.defines = { ...mat.defines, [kind === 'metal' ? 'METAL' : 'TIMBER']: 1, ...(spar ? { SPAR: 1 } : {}), ...(spar === 'athwart' ? { ATHWART: 1 } : {}) };
  mat.onBeforeCompile = (sh) => {
    const vary = 'varying vec3 vObj; varying vec3 vObjN; varying float vTall;';
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${vary}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position; vObjN = normal; vTall = (modelMatrix * vec4(position, 1.0)).y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${vary}\n${NOISE}\n${BUMP}\n${WORN_DECK}`)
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
        // How far the surface stands proud, in metres, and how much duller or shinier it is there.
        float relief = 0.0, gloss = 0.0;
        #ifdef TIMBER
          float near = 1.0 - smoothstep(0.3, 1.1, fwidth(across * 13.0));
          float grain = vnoise(vec2(along * 0.6, across * 13.0)) * 0.65 + vnoise(vec2(along * 2.3, across * 31.0)) * 0.35 - 0.5;
          bool laid = flatTop && distance(vColor.rgb, vec3(${deckRgb})) < 0.01;
          #ifdef SPAR
            // A mast or yard is one stick: the grain runs its length, and it has split as it dried.
            #ifdef ATHWART
              vec2 stick = vec2((vObj.y + vObj.z * 0.7) * 38.0, vObj.x);
            #else
              vec2 stick = vec2((vObj.x + vObj.z * 0.7) * 38.0, vObj.y);
            #endif
            float sharp = 1.0 - smoothstep(0.008, 0.05, max(fwidth(stick.x) / 38.0, fwidth(stick.y)));
            float fibre = vnoise(stick * vec2(1.0, 0.5)) * 0.6 + vnoise(stick * vec2(2.4, 1.7) + 9.0) * 0.4 - 0.5;
            float check = smoothstep(0.8, 0.9, vnoise(stick * vec2(1.45, 0.22) + 4.0));
            diffuseColor.rgb *= (1.0 + broad * 0.2 + fibre * 0.42 * sharp) * (1.0 - check * 0.4 * sharp);
            relief = (fibre * 0.004 - check * 0.006) * sharp;
          #else
          if (laid) diffuseColor.rgb = wornDeck(diffuseColor.rgb, along, across, ${metres(DECK_PLANK)}, 1.0, relief);
          else {
            diffuseColor.rgb *= 1.0 + broad * 0.26 + grain * 0.42 * near;
            float row = floor(across / ${metres(SIDE_PLANK)});
            float run = along / 6.5 + hash(vec2(row, 2.0));
            // Planks take paint and weather differently, and it fades towards the top, where the sun gets it.
            diffuseColor.rgb *= 1.0 + (hash(vec2(row, floor(run + 0.5))) - 0.5) * 0.24 * near;
            float dull = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dull) * 1.1 + 0.012, 0.3 * smoothstep(0.35, 0.75, vnoise(vec2(along * 0.35, across * 1.1) + 21.0)));
            // Chipped and rubbed through to bare wood, in streaks along the grain.
            float px = max(fwidth(along), fwidth(across));
            float chip = vnoise(vec2(along * 3.0, across * 30.0)) * 0.55 + vnoise(vec2(along * 13.0, across * 80.0)) * 0.45;
            chip = smoothstep(0.7, 0.8, chip) * smoothstep(0.5, 0.72, vnoise(vec2(along * 0.45, across * 0.8) + 5.0)) * (1.0 - smoothstep(0.02, 0.07, px));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.165, 0.12), chip * 0.5);
            // Where one plank butts against the next.
            float butt = abs(fract(run) - 0.5) * 6.5;
            diffuseColor.rgb *= 1.0 - 0.45 * (1.0 - smoothstep(0.02, 0.05 + fwidth(along), butt)) * near;
            // The seam between one strake and the next, caulked and a little sunk.
            float seam = (0.5 - abs(fract(across / ${metres(SIDE_PLANK)}) - 0.5)) * ${metres(SIDE_PLANK)};
            diffuseColor.rgb *= 1.0 - 0.34 * near * upright * (1.0 - smoothstep(0.003, 0.011 + px, seam));
            relief = grain * 0.004 * near - chip * 0.003
              - 0.012 * near * (1.0 - smoothstep(0.0, 0.024 + px, seam))
              - 0.01 * near * (1.0 - smoothstep(0.02, 0.05 + fwidth(along), butt));
            gloss = grain * 0.12 * near + chip * 0.1;
          }
          #endif
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.52, 0.47), grime * 0.7);
        #else
          float near = 1.0 - smoothstep(0.1, 0.5, fwidth(along));
          float course = floor(across / 2.3);
          float seam = min(abs(fract(across / 2.3) - 0.5) * 2.3, abs(fract(along / 7.0 + course * 0.5) - 0.5) * 7.0);
          diffuseColor.rgb *= 1.0 + broad * 0.16;
          diffuseColor.rgb *= 1.0 - 0.28 * upright * near * (1.0 - smoothstep(0.02, 0.09, seam));
          // Plates lap at the seams and are riveted along them; between the frames they dish a little.
          float pxm = max(fwidth(along), fwidth(across));
          float sharp = 1.0 - smoothstep(0.01, 0.05, pxm);
          float flatways = abs(fract(across / 2.3) - 0.5) * 2.3, upways = abs(fract(along / 7.0 + course * 0.5) - 0.5) * 7.0;
          vec2 head = flatways < upways ? vec2((fract(along / 0.22) - 0.5) * 0.22, flatways - 0.05) : vec2((fract(across / 0.22) - 0.5) * 0.22, upways - 0.05);
          float rivet = (1.0 - smoothstep(0.013, 0.026, length(head))) * sharp * upright;
          diffuseColor.rgb *= 1.0 - 0.16 * rivet;
          relief = upright * (near * 0.009 * (1.0 - smoothstep(0.03, 0.075, seam)) + (vnoise(vec2(along * 0.45, across * 0.55) + 3.0) - 0.5) * 0.03) + 0.008 * rivet;
          relief -= grime * vnoise(vec2(along, across) * 37.0) * 0.005 * sharp;
          gloss = grime * 0.35 - 0.1;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.085, 0.035), grime * 0.42);
          // A battleship's deck is laid with timber over the steel.
          if (flatTop && diffuseColor.r > diffuseColor.b * 1.6) {
            diffuseColor.rgb = wornDeck(diffuseColor.rgb, along, across, 0.24, 0.6, relief);
            gloss = 0.25;
          }
        #endif
        diffuseColor.rgb *= 1.0 - wet * 0.42;
        // Under water she goes green and dim, and is lost a few fathoms down.
        float sunk = max(0.0, 0.25 - vTall);
        float under = smoothstep(0.0, 0.5, sunk);
        // Light scattered in the water between: she shows pale and green near the surface, and darkens going down.
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.45, 0.9, 0.85) + vec3(0.02, 0.2, 0.19), under);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02, 0.13, 0.15), 1.0 - exp(-sunk * 0.4));`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(clamp(roughnessFactor + broad * 0.18 + gloss, 0.2, 1.0), 0.24, wet);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = bumped(-vViewPosition, normal, relief * 1.5, faceDirection);');
  };
  return mat;
}

/** Canvas lets the sun through: a sail glows when it stands between you and the light. */
export function translucent(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE}\n${BUMP}`)
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        #ifdef USE_MAP
          // Cloths sewn edge to edge, bagging a little between the seams, and the weave when you're near.
          vec2 su = vMapUv;
          float spx = max(fwidth(su.x), fwidth(su.y));
          float sewn = abs(fract(su.x * 12.0 + 0.5) - 0.5) / 12.0;
          float canvas = 0.02 * (1.0 - smoothstep(0.0, 0.008 + spx, sewn)) - 0.03 * sin(su.x * 75.398) * sin(su.x * 75.398);
          canvas += (vnoise(su * vec2(7.0, 4.0)) - 0.5) * 0.05 + (vnoise(su * vec2(26.0, 47.0)) - 0.5) * 0.008;
          canvas += sin(su.x * 2400.0) * sin(su.y * 2400.0) * 0.0006 * (1.0 - smoothstep(0.0002, 0.0009, spx));
          normal = bumped(-vViewPosition, normal, canvas, faceDirection);
        #endif`,
      )
      .replace(
      '#include <lights_fragment_end>',
      /* glsl */ `#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
        reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.9, 0.72) * directionalLights[0].color * max(0.0, -dot(normal, directionalLights[0].direction)) * 0.13;
      #endif`,
    );
  };
  return mat;
}
