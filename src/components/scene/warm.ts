import * as THREE from "three";

/**
 * What the warm-up compiles besides the main scene, registered by the parts
 * that own it: the studio's portal scene (drawn only into the env cubes) and
 * the post stack (drawn only by the composer). Both used to compile on the
 * first frame, synchronously — most of what was left of the first-visit stall.
 */
export const warmTargets: {
  studio: THREE.Scene | null;
  composer: { passes: unknown[] } | null;
  /** the floor shadow's offscreen passes (drawn with no lights) */
  shadow: THREE.Object3D | null;
} = { studio: null, composer: null, shadow: null };

const skip = (v: object) =>
  v instanceof THREE.Object3D ||
  v instanceof THREE.Texture ||
  v instanceof THREE.WebGLRenderTarget ||
  v instanceof THREE.WebGLRenderer ||
  v instanceof THREE.BufferGeometry ||
  v instanceof THREE.Material ||
  ArrayBuffer.isView(v);

/**
 * Every ShaderMaterial a post pass will draw with: its fullscreen material and
 * whatever its effects keep inside (bloom's luminance and mip-blur passes, the
 * depth of field's gather), found by walking a few levels of fields.
 */
export function shaderMaterialsIn(root: unknown, out = new Set<THREE.ShaderMaterial>(), depth = 0) {
  if (!root || typeof root !== "object" || depth > 4) return out;
  const fm = (root as { fullscreenMaterial?: unknown }).fullscreenMaterial;
  if (fm instanceof THREE.ShaderMaterial) out.add(fm);
  for (const v of Object.values(root)) {
    if (v instanceof THREE.ShaderMaterial) out.add(v);
    else if (v && typeof v === "object" && !skip(v)) shaderMaterialsIn(v, out, depth + 1);
  }
  return out;
}
