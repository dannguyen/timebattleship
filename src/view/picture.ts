import * as THREE from 'three';

/*
 * The scene is drawn with its true brightness, then whatever is brighter than a
 * screen can show glows into its surroundings. Adapted from the fireworks lab in
 * github.com/dxu/wobble-fx (MIT; see NOTICE).
 */

const LEVELS = 6;

const triangle = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const flat = new THREE.Camera();

class Pass {
  private mesh: THREE.Mesh;
  constructor(
    private renderer: THREE.WebGLRenderer,
    fragmentShader: string,
    readonly uniforms: Record<string, THREE.IUniform>,
  ) {
    this.mesh = new THREE.Mesh(
      triangle,
      new THREE.ShaderMaterial({
        uniforms, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
        vertexShader: 'varying vec2 at; void main() { at = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      }),
    );
    this.mesh.frustumCulled = false;
  }
  draw(to: THREE.WebGLRenderTarget | null) {
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.mesh, flat);
  }
}

const soft = () => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });

export class Picture {
  private light = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(4, 4) });
  /** How much of the sky's light reaches each point, at half size: corners and crevices get less. */
  private nooks = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
  private shade: Pass;
  private small = Array.from({ length: LEVELS }, soft);
  private wide = Array.from({ length: LEVELS - 1 }, soft);
  private source = { value: null as THREE.Texture | null };
  private texel = { value: new THREE.Vector2() };
  private shrink: Pass;
  private grow: Pass;
  private finish: Pass;

  constructor(private renderer: THREE.WebGLRenderer) {
    const { source, texel } = this;
    this.shrink = new Pass(renderer, SHRINK, { source, texel, first: { value: 0 } });
    this.grow = new Pass(renderer, GROW, { source, texel, here: { value: null } });
    this.shade = new Pass(renderer, SHADE, { depth: { value: this.light.depthTexture }, texel, unproject: { value: new THREE.Matrix4() }, lens: { value: new THREE.Vector2() } });
    this.finish = new Pass(renderer, FINISH, { source: { value: this.light.texture }, glow: { value: this.wide[0].texture }, nooks: { value: this.nooks.texture }, texel: { value: new THREE.Vector2() } });
  }

  resize(w: number, h: number) {
    this.light.setSize(w, h);
    this.nooks.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.finish.uniforms.texel.value.set(2 / w, 2 / h);
    const fit = (t: THREE.WebGLRenderTarget, i: number) => t.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1)));
    this.small.forEach(fit);
    this.wide.forEach(fit);
  }

  draw(scene: THREE.Scene, camera: THREE.PerspectiveCamera | THREE.OrthographicCamera) {
    const { renderer, small, wide } = this;
    renderer.setRenderTarget(this.light);
    renderer.render(scene, camera);
    const from = (t: THREE.WebGLRenderTarget) => {
      this.source.value = t.texture;
      this.texel.value.set(1 / t.width, 1 / t.height);
    };
    small.forEach((next, i) => {
      from(i ? small[i - 1] : this.light);
      this.shrink.uniforms.first.value = i ? 0 : 1;
      this.shrink.draw(next);
    });
    for (let i = wide.length - 1; i >= 0; i--) {
      from(wide[i + 1] ?? small[i + 1]);
      this.grow.uniforms.here.value = small[i].texture;
      this.grow.draw(wide[i]);
    }
    this.texel.value.set(1 / this.nooks.width, 1 / this.nooks.height);
    this.shade.uniforms.unproject.value.copy(camera.projectionMatrixInverse);
    this.shade.uniforms.lens.value.set(camera.projectionMatrix.elements[0], camera.projectionMatrix.elements[5]);
    this.shade.draw(this.nooks);
    this.finish.draw(null);
  }
}

const SHRINK = /* glsl */ `
  varying vec2 at;
  uniform sampler2D source;
  uniform vec2 texel;
  uniform float first;
  // The clamp stops one broken pixel from spreading over the whole picture.
  vec3 near(float x, float y) { return clamp(texture2D(source, at + vec2(x, y) * texel).rgb, 0.0, 24.0); }
  void main() {
    vec3 c = near(0.0, 0.0) * 0.25 + (near(-1.0, -1.0) + near(1.0, -1.0) + near(-1.0, 1.0) + near(1.0, 1.0)) * 0.125
      + (near(-2.0, 0.0) + near(2.0, 0.0) + near(0.0, -2.0) + near(0.0, 2.0)) * 0.0625;
    // Sunlit sails and foam stay below this.
    if (first > 0.5) c *= smoothstep(1.5, 3.6, max(c.r, max(c.g, c.b)));
    gl_FragColor = vec4(c, 1.0);
  }`;

const GROW = /* glsl */ `
  varying vec2 at;
  uniform sampler2D source, here;
  uniform vec2 texel;
  vec3 near(float x, float y) { return texture2D(source, at + vec2(x, y) * texel).rgb; }
  void main() {
    vec3 s = (near(0.0, 0.0) * 4.0 + (near(-1.0, 0.0) + near(1.0, 0.0) + near(0.0, -1.0) + near(0.0, 1.0)) * 2.0
      + near(-1.0, -1.0) + near(1.0, -1.0) + near(-1.0, 1.0) + near(1.0, 1.0)) / 16.0;
    gl_FragColor = vec4(mix(texture2D(here, at).rgb, s, 0.68), 1.0);
  }`;

/** Ambient occlusion from the depth of the picture alone: how much nearby surface stands above each point. */
const SHADE = /* glsl */ `
  varying vec2 at;
  uniform sampler2D depth;
  uniform mat4 unproject;
  uniform vec2 texel, lens;
  const float REACH = 1.5;
  vec3 where(vec2 uv) {
    vec4 p = unproject * vec4(vec3(uv, texture2D(depth, uv).x) * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }
  void main() {
    float d = texture2D(depth, at).x;
    gl_FragColor = vec4(1.0);
    if (d >= 1.0) return;
    vec3 p = where(at);
    // The slope of the surface, from whichever neighbours lie on the same side of an edge.
    vec3 l = p - where(at - vec2(texel.x, 0.0)), r = where(at + vec2(texel.x, 0.0)) - p;
    vec3 b = p - where(at - vec2(0.0, texel.y)), t = where(at + vec2(0.0, texel.y)) - p;
    vec3 n = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(b.z) < abs(t.z) ? b : t));
    // How big a metre and a half looks from here.
    vec2 span = REACH * lens * 0.5 / max(0.5, -p.z);
    float size = span.y / texel.y;
    if (size < 1.5) return;
    span *= min(1.0, 40.0 / size);
    float turn = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float hid = 0.0;
    for (int i = 0; i < 10; i++) {
      float a = turn + float(i) * 2.39996, k = sqrt((float(i) + 0.5) / 10.0);
      vec3 v = where(at + vec2(cos(a), sin(a)) * k * span) - p;
      float far = length(v);
      hid += max(0.0, dot(n, v) / max(far, 0.001) - 0.18) * (1.0 - smoothstep(REACH * 0.7, REACH * 2.0, far));
    }
    gl_FragColor = vec4(vec3(1.0 - clamp(hid / 10.0 * 2.1, 0.0, 0.7) * smoothstep(1.5, 4.0, size)), 1.0);
  }`;

const FINISH = /* glsl */ `
  varying vec2 at;
  uniform sampler2D source, glow, nooks;
  uniform vec2 texel;
  void main() {
    vec3 lit = texture2D(source, at).rgb;
    // Smoothed over its grain. Fire and flashes light their own corners.
    float open = (texture2D(nooks, at + texel * vec2(0.5, 0.5)).r + texture2D(nooks, at + texel * vec2(-0.5, 0.5)).r
      + texture2D(nooks, at + texel * vec2(0.5, -0.5)).r + texture2D(nooks, at + texel * vec2(-0.5, -0.5)).r
      + texture2D(nooks, at + texel * vec2(1.5, 0.0)).r + texture2D(nooks, at + texel * vec2(-1.5, 0.0)).r
      + texture2D(nooks, at + texel * vec2(0.0, 1.5)).r + texture2D(nooks, at + texel * vec2(0.0, -1.5)).r) / 8.0;
    lit *= mix(open, 1.0, smoothstep(1.2, 3.0, max(lit.r, max(lit.g, lit.b))));
    gl_FragColor = vec4(lit + texture2D(glow, at).rgb * 0.38, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // The grade: a little more bite and colour, shadows a touch cool and lights a touch warm, and the corners drawn in.
    vec3 c = gl_FragColor.rgb;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, 1.1);
    c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
    c *= mix(vec3(0.97, 1.0, 1.04), vec3(1.035, 1.0, 0.96), smoothstep(0.1, 0.8, l));
    vec2 out2 = (at - 0.5) * vec2(1.0, 0.82);
    c *= 1.0 - 0.2 * smoothstep(0.4, 1.0, length(out2) * 1.25);
    gl_FragColor.rgb = clamp(c, 0.0, 1.0);
    // Hides the steps between close shades in the sky. Jorge Jimenez's gradient noise.
    gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  }`;

/** For shaders whose colours were picked by eye for the screen: what to draw so that they come out so after the tone mapping. */
export const UNTONE = /* glsl */ `
  vec3 untone(vec3 y) {
    y = clamp(y, 0.0, 0.93);
    vec3 a = 1.0 - 0.983729 * y, b = 0.0245786 - 0.432951 * y, c = -0.000090537 - 0.238081 * y;
    return (-b + sqrt(b * b - 4.0 * a * c)) / (2.0 * a) * 0.52;
  }
`;
