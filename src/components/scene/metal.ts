import * as THREE from "three";

import type { Metal } from "./settings";

/**
 * Jewellery metals.
 *
 * A metal has no diffuse colour, only a tinted mirror: its colour is its
 * reflectance at normal incidence (F0), and everything else is what it
 * reflects. The first gold was #C9A24B — about half the reflectance of real
 * gold and twice as saturated — under a highlight that clipped straight to
 * flat yellow, which is what read as paint. These are measured alloy values,
 * and the highlights roll off the way a photograph's do.
 */
const F0: Record<Metal, [number, number, number]> = {
  // 18k yellow: a shade paler than fine gold (1.00, 0.77, 0.34)
  yellow: [0.96, 0.75, 0.37],
  // 18k rose: gold warmed toward copper (0.95, 0.64, 0.54)
  rose: [0.95, 0.65, 0.53],
  // platinum, freshly polished
  white: [0.74, 0.72, 0.68],
};

/** polish: platinum takes a slightly softer lustre than gold */
const ROUGHNESS: Record<Metal, number> = { yellow: 0.085, rose: 0.085, white: 0.11 };

/**
 * The studio's jewellery reflection cube (prefiltered by three when used).
 * Set by the studio before any ring renders.
 */
export const jewelEnv: { map: THREE.Texture | null } = { map: null };

/**
 * Khronos PBR Neutral, applied to the metal alone: linear below ~0.76, then a
 * soft shoulder that desaturates toward white — so a gold highlight blooms
 * pale, as on film, instead of clipping to a flat yellow shape. The rest of
 * the scene keeps its colours, so the rooms still match the page around them.
 */
const TONE = /* glsl */ `
vec3 jewelTone(vec3 c) {
  const float start = 0.76;
  const float desat = 0.15;
  float x = min(c.r, min(c.g, c.b));
  c -= x < 0.08 ? x - 6.25 * x * x : 0.04;
  float peak = max(c.r, max(c.g, c.b));
  if (peak < start) return c;
  const float d = 1.0 - start;
  float np = 1.0 - d * d / (peak + d - start);
  c *= np / peak;
  float g = 1.0 - 1.0 / (desat * (peak - np) + 1.0);
  return mix(c, vec3(np), g);
}
`;

export function createMetal(metal: Metal) {
  const [r, g, b] = F0[metal];
  const m = new THREE.MeshStandardMaterial({
    name: `Metal:${metal}`,
    color: new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace),
    metalness: 1,
    roughness: ROUGHNESS[metal],
    envMap: jewelEnv.map,
    envMapIntensity: 1,
  });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${TONE}`)
      .replace(
        "#include <tonemapping_fragment>",
        "gl_FragColor.rgb = jewelTone(gl_FragColor.rgb);",
      );
  };
  m.customProgramCacheKey = () => "jewel-metal";
  return m;
}
