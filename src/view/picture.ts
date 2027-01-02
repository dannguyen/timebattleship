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
  private light = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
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
    this.finish = new Pass(renderer, FINISH, { source: { value: this.light.texture }, glow: { value: this.wide[0].texture } });
  }

  resize(w: number, h: number) {
    this.light.setSize(w, h);
    const fit = (t: THREE.WebGLRenderTarget, i: number) => t.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1)));
    this.small.forEach(fit);
    this.wide.forEach(fit);
  }

  draw(scene: THREE.Scene, camera: THREE.Camera) {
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

const FINISH = /* glsl */ `
  varying vec2 at;
  uniform sampler2D source, glow;
  void main() {
    gl_FragColor = vec4(texture2D(source, at).rgb + texture2D(glow, at).rgb * 0.38, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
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
