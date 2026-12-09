import { Effect, EffectAttribute, ShaderPass } from "postprocessing";
import * as THREE from "three";

/**
 * A light depth-of-field: one gather pass at half resolution, composited inside
 * the shared EffectPass (so it costs no extra full-screen pass of its own).
 *
 * The stock DepthOfFieldEffect runs a full-res CoC pass, a mask pass, a Kawase
 * blur and four bokeh passes of 64+16 taps — on an integrated GPU at 1080p that
 * alone held the scene near 38 fps. This keeps the look (subject sharp, the
 * rest of the gallery soft) for a fraction of the fill-rate.
 *
 * Focus is in WORLD units — distance along the view axis — which is what
 * postprocessing 6.x expects too.
 */

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`;

const gatherShader = /* glsl */ `
#include <packing>
uniform sampler2D inputBuffer;
uniform highp sampler2D depthBuffer;
uniform vec2 texel;
uniform float maxRadius;
uniform float focusDist;
uniform float focusRange;
uniform float cameraNear;
uniform float cameraFar;
varying vec2 vUv;

float coc(const in vec2 uv) {
  float z = -perspectiveDepthToViewZ(texture2D(depthBuffer, uv).r, cameraNear, cameraFar);
  return smoothstep(focusRange * 0.2, focusRange, abs(z - focusDist));
}

void main() {
  float c0 = coc(vUv);
  float r0 = c0 * maxRadius;
  float w0 = c0 + 0.02;
  vec3 acc = texture2D(inputBuffer, vUv).rgb * w0;
  float ws = w0;
  // Vogel disc: even coverage with few taps. A tap only counts as much as it
  // is itself out of focus, so the sharp subject never bleeds into the haze.
  for (int i = 0; i < TAPS; i++) {
    float fi = float(i) + 0.5;
    float a = fi * 2.39996323;
    vec2 uv = vUv + vec2(cos(a), sin(a)) * sqrt(fi / float(TAPS)) * r0 * texel;
    float w = coc(uv);
    acc += texture2D(inputBuffer, uv).rgb * w;
    ws += w;
  }
  gl_FragColor = vec4(acc / ws, 1.0);
}`;

const compositeShader = /* glsl */ `
uniform sampler2D blurBuffer;
uniform float focusDist;
uniform float focusRange;
void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  float z = -perspectiveDepthToViewZ(depth, cameraNear, cameraFar);
  float c = smoothstep(focusRange * 0.2, focusRange, abs(z - focusDist));
  outputColor = vec4(mix(inputColor.rgb, texture2D(blurBuffer, uv).rgb, c), inputColor.a);
}`;

export class SoftDofEffect extends Effect {
  private target: THREE.WebGLRenderTarget;
  private gather: THREE.ShaderMaterial;
  private pass: ShaderPass;
  private cam: THREE.PerspectiveCamera;
  /** fraction of the canvas resolution the gather runs at */
  resolutionScale: number;
  /** widest blur, as a fraction of the canvas height (so it reads the same at any DPR) */
  radius: number;

  constructor(
    camera: THREE.PerspectiveCamera,
    { focusDist = 3, focusRange = 2.5, radius = 0.016, taps = 24, resolutionScale = 0.5 } = {},
  ) {
    super("SoftDofEffect", compositeShader, {
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, THREE.Uniform>([
        ["blurBuffer", new THREE.Uniform(null)],
        ["focusDist", new THREE.Uniform(focusDist)],
        ["focusRange", new THREE.Uniform(focusRange)],
      ]),
    });
    this.cam = camera;
    this.resolutionScale = resolutionScale;
    this.radius = radius;
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      depthBuffer: false,
      type: THREE.HalfFloatType,
    });
    this.target.texture.name = "SoftDof.Blur";
    this.gather = new THREE.ShaderMaterial({
      name: "SoftDofGather",
      defines: { TAPS: String(taps) },
      uniforms: {
        inputBuffer: { value: null },
        depthBuffer: { value: null },
        texel: { value: new THREE.Vector2() },
        maxRadius: { value: 1 },
        focusDist: { value: focusDist },
        focusRange: { value: focusRange },
        cameraNear: { value: camera.near },
        cameraFar: { value: camera.far },
      },
      vertexShader,
      fragmentShader: gatherShader,
      depthWrite: false,
      depthTest: false,
      blending: THREE.NoBlending,
      toneMapped: false,
    });
    this.pass = new ShaderPass(this.gather);
    this.uniforms.get("blurBuffer")!.value = this.target.texture;
  }

  get focusDist() {
    return this.uniforms.get("focusDist")!.value as number;
  }
  set focusDist(v: number) {
    this.uniforms.get("focusDist")!.value = v;
    this.gather.uniforms["focusDist"]!.value = v;
  }
  set focusRange(v: number) {
    this.uniforms.get("focusRange")!.value = v;
    this.gather.uniforms["focusRange"]!.value = v;
  }

  override setDepthTexture(depthTexture: THREE.Texture) {
    this.gather.uniforms["depthBuffer"]!.value = depthTexture;
  }

  override update(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget) {
    const u = this.gather.uniforms;
    u["cameraNear"]!.value = this.cam.near;
    u["cameraFar"]!.value = this.cam.far;
    this.pass.render(renderer, inputBuffer, this.target);
  }

  override setSize(width: number, height: number) {
    const s = this.resolutionScale;
    this.target.setSize(Math.max(1, Math.round(width * s)), Math.max(1, Math.round(height * s)));
    (this.gather.uniforms["texel"]!.value as THREE.Vector2).set(1 / width, 1 / height);
    this.gather.uniforms["maxRadius"]!.value = height * this.radius;
  }

  override initialize(renderer: THREE.WebGLRenderer, alpha: boolean, frameBufferType: number) {
    if (frameBufferType !== undefined) this.target.texture.type = frameBufferType as THREE.TextureDataType;
  }

  override dispose() {
    this.target.dispose();
    this.gather.dispose();
    this.pass.dispose();
    super.dispose();
  }
}
