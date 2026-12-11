import * as THREE from "three";

/**
 * A diamond that is traced rather than faked.
 *
 * A cut stone is convex: the intersection of its facet planes. So a ray that
 * has entered it can find its way out exactly — the nearest plane it is
 * heading toward — with no BVH and no second render of the scene. Each bounce
 * either escapes (refracted, split into R/G/B for fire) or reflects back in,
 * which is where a diamond's brilliance comes from. Everything it "sees" is
 * the studio environment cube.
 *
 * One program serves every stone; plane count, bounces and colour are uniforms.
 */

export const MAX_PLANES = 128;

const vertexShader = /* glsl */ `
varying vec3 vPos;
varying vec3 vNrm;
flat varying vec3 vCam;
flat varying mat3 vRot;
#include <fog_pars_vertex>
void main() {
  // accent stones are instanced: each instance is the same unit stone, placed
  // and sized by its instance matrix — trace in that stone's own space
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
    m = modelMatrix * instanceMatrix;
  #endif
  vPos = position;
  vNrm = normal;
  vCam = (inverse(m) * vec4(cameraPosition, 1.0)).xyz;
  vRot = mat3(normalize(m[0].xyz), normalize(m[1].xyz), normalize(m[2].xyz));
  vec4 mvPosition = viewMatrix * m * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const fragmentShader = /* glsl */ `
uniform vec4 planes[${MAX_PLANES}];
uniform int planeCount;
uniform int bounces;
uniform samplerCube envMap;
uniform float envIntensity;
uniform float ior;
uniform float dispersion;
uniform vec3 tint;
uniform float absorb;
varying vec3 vPos;
varying vec3 vNrm;
flat varying vec3 vCam;
flat varying mat3 vRot;
#include <common>
#include <fog_pars_fragment>

vec3 env(const in vec3 d) {
  return textureCube(envMap, vRot * d).rgb * envIntensity;
}

float schlick(const in float c, const in float f0) {
  return f0 + (1.0 - f0) * pow(1.0 - clamp(c, 0.0, 1.0), 5.0);
}

void main() {
  vec3 n = normalize(vNrm);
  vec3 rd = normalize(vPos - vCam);
  float f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
  float F = schlick(dot(-rd, n), f0);

  vec3 col = env(reflect(rd, n)) * F;
  vec3 thr = vec3(1.0 - F);
  vec3 dir = refract(rd, n, 1.0 / ior);
  vec3 p = vPos;
  vec3 iors = vec3(ior - dispersion, ior, ior + dispersion);
  vec3 logTint = log(max(tint, vec3(1e-3))) * absorb;

  for (int b = 0; b < 8; b++) {
    if (b >= bounces) break;
    // nearest facet the ray is heading out through
    float t = 1e4;
    vec3 ne = vec3(0.0, 1.0, 0.0);
    for (int k = 0; k < ${MAX_PLANES}; k++) {
      if (k >= planeCount) break;
      vec4 pl = planes[k];
      float dn = dot(pl.xyz, dir);
      if (dn > 1e-4) {
        float tk = (pl.w - dot(pl.xyz, p)) / dn;
        if (tk < t) { t = tk; ne = pl.xyz; }
      }
    }
    t = max(t, 0.0);
    p += dir * t;
    thr *= exp(logTint * t);

    vec3 eG = refract(dir, -ne, iors.g);
    if (dot(eG, eG) > 0.0) {
      vec3 eR = refract(dir, -ne, iors.r);
      vec3 eB = refract(dir, -ne, iors.b);
      vec3 c;
      c.g = env(eG).g;
      c.r = dot(eR, eR) > 0.0 ? env(eR).r : 0.0;
      c.b = dot(eB, eB) > 0.0 ? env(eB).b : c.g;
      float Fe = schlick(dot(dir, ne), f0);
      col += thr * (1.0 - Fe) * c;
      thr *= Fe;
    }
    dir = reflect(dir, ne);
  }
  // whatever light is still trapped leaves softly the way it was going
  col += thr * env(dir) * 0.5;

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export type DiamondUniforms = {
  planes: { value: THREE.Vector4[] };
  planeCount: { value: number };
  bounces: { value: number };
  envMap: { value: THREE.Texture | null };
  envIntensity: { value: number };
  ior: { value: number };
  dispersion: { value: number };
  tint: { value: THREE.Color };
  absorb: { value: number };
};

export function createDiamondMaterial(planes: THREE.Vector4[]) {
  const padded = planes.slice(0, MAX_PLANES);
  while (padded.length < MAX_PLANES) padded.push(new THREE.Vector4(0, 1, 0, 1e3));
  const material = new THREE.ShaderMaterial({
    name: "DiamondMaterial",
    vertexShader,
    fragmentShader,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        planeCount: { value: Math.min(planes.length, MAX_PLANES) },
        bounces: { value: 4 },
        envMap: { value: null },
        envIntensity: { value: 1 },
        ior: { value: 2.42 },
        dispersion: { value: 0.04 },
        tint: { value: new THREE.Color(1, 1, 1) },
        absorb: { value: 1 },
      },
    ]),
    fog: true,
  });
  // UniformsUtils.merge clones values; the plane array is shared and read-only
  material.uniforms["planes"] = { value: padded };
  return material as THREE.ShaderMaterial & { uniforms: DiamondUniforms };
}
