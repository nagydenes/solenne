import { useFrame, useThree } from "@react-three/fiber";
import { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useState } from "react";
import * as THREE from "three";

import { warmTargets } from "./warm";

/**
 * The floor shadow under the ring being addressed.
 *
 * The studio is lit from above by a large softbox, so a ring floating over the
 * floor casts a shadow whose softness grows with height: the band's lowest arc
 * leaves a dark, fairly tight mark; its sides, higher up, a wider and fainter
 * one; the head and the stone, highest of all, little more than a stain.
 * drei's ContactShadows blurred everything by one radius at 128 px, so the
 * whole silhouette, stone included, came out as one grey streak.
 *
 * Here the ring is drawn from below into three height bands (R low, G middle,
 * B high), each band is blurred by its own penumbra in one separable pass pair,
 * and the floor multiplies the room by the result: the shadow is the room
 * itself, darkened, not a grey decal laid over it.
 */

/** the floor patch's edge (world units): the ring plus its widest penumbra */
const SIZE = 3.2;
const RES = 256;
/** the highest point that still casts (world units above the floor): the
 *  head, and the stone lifted out of it in its room */
const FAR = 2.4;
/** band edges in world units: the band's bottom arc | its sides | top, head, stone */
const BANDS = new THREE.Vector2(0.3 / FAR, 0.85 / FAR);
/** penumbra σ per band, in texels (one texel = SIZE / RES ≈ 0.0125) */
const SIGMA = new THREE.Vector3(4, 11, 24);
/** how much each band darkens: the low mark most, the high stain least */
const WEIGHT = new THREE.Vector3(1, 0.8, 0.6);
/** darkness at full cover, per unit of the room's `atmosphere.shadow` */
const DARKNESS = 1.7;

/** only the ring being addressed is drawn into the height bands */
export const SHADOW_LAYER = 5;

const heightMaterial = new THREE.ShaderMaterial({
  uniforms: { bands: { value: BANDS }, far: { value: FAR } },
  side: THREE.DoubleSide,
  vertexShader: /* glsl */ `
    #include <common>
    varying float vHeight;
    void main() {
      #include <begin_vertex>
      #include <project_vertex>
      // the camera sits on the floor looking up: view depth is height
      vHeight = -mvPosition.z;
    }`,
  fragmentShader: /* glsl */ `
    uniform vec2 bands;
    uniform float far;
    varying float vHeight;
    void main() {
      float h = vHeight / far;
      float low = step(h, bands.x);
      float high = step(bands.y, h);
      gl_FragColor = vec4(low, 1.0 - low - high, high, 1.0);
    }`,
});

const blurMaterial = new THREE.ShaderMaterial({
  uniforms: {
    map: { value: null },
    dir: { value: new THREE.Vector2() },
    sigma: { value: SIGMA },
  },
  depthTest: false,
  depthWrite: false,
  blending: THREE.NoBlending,
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D map;
    uniform vec2 dir;
    uniform vec3 sigma;
    varying vec2 vUv;
    // one band's gaussian: 25 taps across ±3σ, each read from the mip whose
    // texels are as wide as the step, so a prong thinner than the step
    // between taps is averaged in rather than skipped (and never flickers)
    float gauss(vec3 band, float s) {
      float step = s * 0.25;
      float lod = log2(max(step, 1.0));
      float sum = 0.0;
      float wsum = 0.0;
      for (int i = -12; i <= 12; i++) {
        float w = exp(-float(i * i) / 32.0);
        sum += dot(textureLod(map, vUv + dir * (float(i) * step), lod).rgb, band) * w;
        wsum += w;
      }
      return sum / wsum;
    }
    void main() {
      gl_FragColor = vec4(
        gauss(vec3(1.0, 0.0, 0.0), sigma.x),
        gauss(vec3(0.0, 1.0, 0.0), sigma.y),
        gauss(vec3(0.0, 0.0, 1.0), sigma.z),
        1.0
      );
    }`,
});

const floorMaterial = new THREE.ShaderMaterial({
  uniforms: {
    map: { value: null },
    viewProj: { value: new THREE.Matrix4() },
    weight: { value: WEIGHT },
    darkness: { value: 0 },
    fogNear: { value: 8 },
    fogFar: { value: 34 },
  },
  // the floor multiplies what is already there: the room, darkened
  transparent: true,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.ZeroFactor,
  blendDst: THREE.SrcColorFactor,
  depthWrite: false,
  toneMapped: false,
  vertexShader: /* glsl */ `
    varying vec3 vWorld;
    varying float vDepth;
    void main() {
      vec4 world = modelMatrix * vec4(position, 1.0);
      vWorld = world.xyz;
      vec4 mv = viewMatrix * world;
      vDepth = -mv.z;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D map;
    uniform mat4 viewProj;
    uniform vec3 weight;
    uniform float darkness;
    uniform float fogNear;
    uniform float fogFar;
    varying vec3 vWorld;
    varying float vDepth;
    void main() {
      vec2 st = (viewProj * vec4(vWorld, 1.0)).xy * 0.5 + 0.5;
      float occ = dot(texture2D(map, st).rgb, weight);
      // the patch's own edge never shows, and the fog takes it like the rest
      vec2 edge = smoothstep(0.0, 0.1, st) * (1.0 - smoothstep(0.9, 1.0, st));
      occ *= edge.x * edge.y * (1.0 - smoothstep(fogNear, fogFar, vDepth));
      // a shadow this soft bands in 8 bits: dither it away
      float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float k = clamp(occ * darkness + (n - 0.5) / 255.0, 0.0, 0.95);
      gl_FragColor = vec4(vec3(1.0 - k), 1.0);
    }`,
});

export type FloorShadowApi = {
  /** the floor point under the ring (world) */
  center: THREE.Vector3;
  /** the ring's station group, or null for no shadow */
  caster: THREE.Object3D | null;
  /** the room's `atmosphere.shadow`, eased by the caller */
  strength: number;
};

/** casts unless it is a glow: transparent and not writing depth (the room's halo) */
function joinShadowLayer(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const m = mesh.material as THREE.Material;
    if (m.transparent && !m.depthWrite) return;
    mesh.layers.enable(SHADOW_LAYER);
  });
}

export const FloorShadow = forwardRef<FloorShadowApi>(function FloorShadow(_, ref) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const [api] = useState<FloorShadowApi>(() => ({
    center: new THREE.Vector3(),
    caster: null,
    strength: 0,
  }));
  useImperativeHandle(ref, () => api, [api]);

  const rig = useMemo(() => {
    // 8-bit throughout: renderable and mipmapped on every phone, and the
    // floor's dither covers the last step
    const mipped = { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter } as const;
    const height = new THREE.WebGLRenderTarget(RES, RES, mipped);
    const blurA = new THREE.WebGLRenderTarget(RES, RES, { ...mipped, depthBuffer: false });
    const blurB = new THREE.WebGLRenderTarget(RES, RES, { depthBuffer: false });
    blurB.texture.generateMipmaps = false;

    const camera = new THREE.OrthographicCamera(-SIZE / 2, SIZE / 2, SIZE / 2, -SIZE / 2, 0, FAR);
    camera.up.set(0, 0, -1);
    camera.layers.set(SHADOW_LAYER);

    const tri = new THREE.BufferGeometry()
      .setAttribute(
        "position",
        new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
      )
      .setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    const quad = new THREE.Mesh(tri, blurMaterial);
    quad.frustumCulled = false;
    quad.layers.set(SHADOW_LAYER); // drawn with the shadow camera, which sees nothing else

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(SIZE, SIZE).rotateX(-Math.PI / 2),
      floorMaterial,
    );
    floor.renderOrder = -1;

    // for the warm-up: the passes drawn offscreen, plain and instanced
    const warm = new THREE.Group();
    for (const o of [
      new THREE.Mesh(tri, heightMaterial),
      new THREE.InstancedMesh(tri, heightMaterial, 1),
      new THREE.Mesh(tri, blurMaterial),
    ]) {
      o.frustumCulled = false;
      warm.add(o);
    }
    return { height, blurA, blurB, camera, quad, floor, warm, clear: new THREE.Color() };
  }, []);

  useLayoutEffect(() => {
    // here, not in the memo: the materials are shared, and a memo may run twice
    floorMaterial.uniforms["map"]!.value = rig.blurB.texture;
    warmTargets.shadow = rig.warm;
    return () => {
      if (warmTargets.shadow === rig.warm) warmTargets.shadow = null;
      rig.height.dispose();
      rig.blurA.dispose();
      rig.blurB.dispose();
      rig.quad.geometry.dispose();
      rig.floor.geometry.dispose();
    };
  }, [rig]);

  const seen = useMemo(() => ({ caster: null as THREE.Object3D | null, frame: 0 }), []);

  useFrame(() => {
    const { caster, center } = api;
    const { camera, floor, height, blurA, blurB, quad } = rig;
    floor.position.copy(center);
    // the floor stays in the scene even with nothing to cast (darkness 0
    // multiplies by one), so the warm-up finds and compiles it
    const live = !!caster && api.strength > 0.002;
    floorMaterial.uniforms["darkness"]!.value = live ? api.strength * DARKNESS : 0;
    const fog = scene.fog as THREE.Fog | null;
    if (fog) {
      floorMaterial.uniforms["fogNear"]!.value = fog.near;
      floorMaterial.uniforms["fogFar"]!.value = fog.far;
    }
    if (!caster || !live) return;

    // its meshes join the shadow layer (again now and then: the cast heads
    // and the accent stones arrive after the ring itself)
    if (caster !== seen.caster || ++seen.frame % 30 === 0) {
      joinShadowLayer(caster);
      seen.caster = caster;
    }

    camera.position.copy(center);
    camera.lookAt(center.x, center.y + 1, center.z);
    camera.updateMatrixWorld();
    floorMaterial.uniforms["viewProj"]!.value.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );

    const prevTarget = gl.getRenderTarget();
    const prevOverride = scene.overrideMaterial;
    const prevBackground = scene.background;
    gl.getClearColor(rig.clear);
    const prevAlpha = gl.getClearAlpha();

    // the heights, banded
    floor.visible = false;
    scene.overrideMaterial = heightMaterial;
    scene.background = null;
    gl.setClearColor(0x000000, 0);
    gl.setRenderTarget(height);
    gl.clear(true, true, false);
    gl.render(scene, camera);
    scene.overrideMaterial = prevOverride;
    scene.background = prevBackground;

    // each band's penumbra: across, then down
    const u = blurMaterial.uniforms;
    u["map"]!.value = height.texture;
    u["dir"]!.value.set(1 / RES, 0);
    gl.setRenderTarget(blurA);
    gl.render(quad, camera);
    u["map"]!.value = blurA.texture;
    u["dir"]!.value.set(0, 1 / RES);
    gl.setRenderTarget(blurB);
    gl.render(quad, camera);

    gl.setRenderTarget(prevTarget);
    gl.setClearColor(rig.clear, prevAlpha);
    floor.visible = true;
  });

  return <primitive object={rig.floor} />;
});
