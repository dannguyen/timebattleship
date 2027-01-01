import * as THREE from 'three';

/** Haze at the horizon, shared with the fog so the sea melts into the sky. */
export const HAZE = new THREE.Color().setRGB(0.42, 0.52, 0.56);

/** Only seen from low down: the overhead camera never looks at the horizon. */
export function makeSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uHaze: { value: HAZE }, uSun: { value: new THREE.Vector3(-420, 520, -260).normalize() }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uHaze, uSun; uniform float uTime; varying vec3 vDir;
      float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) { float a = 0.0, k = 0.5; for (int i = 0; i < 5; i++) { a += k * noise(p); p = p * 2.07 + 3.1; k *= 0.5; } return a; }
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 c = mix(uHaze, vec3(0.07, 0.19, 0.33), pow(smoothstep(0.0, 0.75, h), 0.65));
        float s = max(dot(d, uSun), 0.0);
        c += vec3(1.0, 0.78, 0.5) * (pow(s, 7.0) * 0.16 + pow(s, 900.0) * 6.0);
        vec2 q = d.xz / (h + 0.11) * 0.9 + uTime * 0.0025;
        float cloud = smoothstep(0.46, 0.78, fbm(q)) * smoothstep(0.015, 0.16, h);
        c = mix(c, mix(vec3(0.46, 0.52, 0.56), vec3(0.95, 0.9, 0.82), smoothstep(0.35, 0.75, fbm(q + uSun.xz * 0.25))), cloud * 0.75);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(12500, 32, 24), mat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  sky.visible = false;
  return sky;
}
