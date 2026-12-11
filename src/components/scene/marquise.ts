import * as THREE from "three";
import { ConvexHull } from "three/examples/jsm/math/ConvexHull.js";

/**
 * Marquise (navette) geometry, built once per cut and cached.
 *
 * Every faceted stone is the convex hull of a set of cutting points, so the
 * mesh and the facet planes the diamond shader traces against always agree.
 * Ring-local units: the stone's long axis runs along z (north–south on the
 * finger), its girdle centre sits at the stone group's origin.
 */

export type Cut = "brilliant" | "antique" | "step" | "cabochon";

export type StoneDims = {
  /** tip to tip */
  length: number;
  /** across the widest point */
  width: number;
};

export type StoneGeometry = {
  geometry: THREE.BufferGeometry;
  /** xyz = outward facet normal, w = plane offset (n·p = w on the facet) */
  planes: THREE.Vector4[];
  /** lowest point (culet / keel), relative to the girdle centre */
  bottom: number;
};

const TAU = Math.PI * 2;

/* ------------------------------------------------------------------------ */
/* outline                                                                   */
/* ------------------------------------------------------------------------ */

/** anything a brilliant can be cut on: a girdle sampled by fraction of its length */
export interface Girdle {
  readonly perimeter: number;
  at(t: number, s?: number, out?: THREE.Vector2): THREE.Vector2;
}

/** a round girdle — the accent stones' */
export class RoundOutline implements Girdle {
  readonly perimeter: number;
  constructor(readonly radius: number) {
    this.perimeter = TAU * radius;
  }
  at(t: number, s = 1, out = new THREE.Vector2()): THREE.Vector2 {
    const a = t * TAU;
    return out.set(Math.sin(a) * this.radius * s, Math.cos(a) * this.radius * s);
  }
}

/**
 * The girdle outline: two circular arcs meeting in points (a vesica), sampled
 * by arc length so the facets are evenly spread instead of crowding the tips.
 * t ∈ [0,1): 0 = +z tip, 0.25 = +x shoulder, 0.5 = −z tip, 0.75 = −x shoulder.
 */
export class Outline implements Girdle {
  private xs: Float64Array;
  private zs: Float64Array;
  private n: number;
  /** girdle circumference */
  readonly perimeter: number;

  constructor(readonly dims: StoneDims) {
    const hl = dims.length / 2;
    const hw = dims.width / 2;
    const d = (dims.length * dims.length - dims.width * dims.width) / (4 * dims.width);
    const R = d + hw;
    const thetaMax = Math.asin(hl / R);
    // one arc per side; walk +x arc from +z tip to −z tip, then the −x arc back
    const N = 512;
    this.n = N * 2;
    this.xs = new Float64Array(this.n + 1);
    this.zs = new Float64Array(this.n + 1);
    for (let i = 0; i <= N; i++) {
      const th = thetaMax - (i / N) * 2 * thetaMax;
      this.xs[i] = -d + R * Math.cos(th);
      this.zs[i] = R * Math.sin(th);
    }
    for (let i = 1; i <= N; i++) {
      this.xs[N + i] = -this.xs[N - i]!;
      this.zs[N + i] = this.zs[N - i]!;
    }
    // reparameterise by arc length
    const len = new Float64Array(this.n + 1);
    for (let i = 1; i <= this.n; i++) {
      len[i] =
        len[i - 1]! + Math.hypot(this.xs[i]! - this.xs[i - 1]!, this.zs[i]! - this.zs[i - 1]!);
    }
    const total = len[this.n]!;
    this.perimeter = total;
    const xs = new Float64Array(this.n + 1);
    const zs = new Float64Array(this.n + 1);
    let j = 0;
    for (let i = 0; i <= this.n; i++) {
      const target = (i / this.n) * total;
      while (j < this.n - 1 && len[j + 1]! < target) j++;
      const f = (target - len[j]!) / Math.max(1e-12, len[j + 1]! - len[j]!);
      xs[i] = this.xs[j]! + (this.xs[j + 1]! - this.xs[j]!) * f;
      zs[i] = this.zs[j]! + (this.zs[j + 1]! - this.zs[j]!) * f;
    }
    this.xs = xs;
    this.zs = zs;
  }

  /** point on the girdle at fraction t, scaled toward the centre by s */
  at(t: number, s = 1, out = new THREE.Vector2()): THREE.Vector2 {
    const u = (((t % 1) + 1) % 1) * this.n;
    const i = Math.floor(u);
    const f = u - i;
    const x = this.xs[i]! + (this.xs[i + 1]! - this.xs[i]!) * f;
    const z = this.zs[i]! + (this.zs[i + 1]! - this.zs[i]!) * f;
    return out.set(x * s, z * s);
  }
}

/* ------------------------------------------------------------------------ */
/* faceted stones                                                            */
/* ------------------------------------------------------------------------ */

type BrilliantSpec = {
  /** table corners, as a fraction of the girdle outline */
  table: number;
  /** crown height / half-width */
  crown: number;
  /** pavilion depth / half-width */
  pavilion: number;
  /** star facet tips, fraction of the outline */
  star: number;
  /** lower-girdle facet tips, fraction of the outline */
  lowerGirdle: number;
  /** culet: 0 = pointed; otherwise its size as a fraction of the outline */
  culet: number;
  /** girdle half-thickness / half-width */
  girdle: number;
};

const SPECS: Record<"brilliant" | "antique" | "round", BrilliantSpec> = {
  // a modern marquise brilliant: wide table, low crown, pointed culet
  brilliant: {
    table: 0.6,
    crown: 0.3,
    pavilion: 0.86,
    star: 0.8,
    lowerGirdle: 0.24,
    culet: 0,
    girdle: 0.025,
  },
  // old-mine character: small table, tall crown, an open culet
  antique: {
    table: 0.47,
    crown: 0.42,
    pavilion: 0.9,
    star: 0.74,
    lowerGirdle: 0.3,
    culet: 0.07,
    girdle: 0.03,
  },
  // an ideal-cut round, for the melee
  round: {
    table: 0.56,
    crown: 0.32,
    pavilion: 0.86,
    star: 0.78,
    lowerGirdle: 0.22,
    culet: 0,
    girdle: 0.03,
  },
};

function brilliantPoints(o: Girdle, hw: number, spec: BrilliantSpec): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  const v = new THREE.Vector2();
  const g = spec.girdle * hw;
  const crownH = spec.crown * hw;
  const pavH = spec.pavilion * hw;
  const crownY = (s: number) => g + (crownH * (1 - s)) / (1 - spec.table);
  const pavY = (s: number) => -g - pavH * (1 - s);
  const push = (t: number, s: number, y: number) => {
    o.at(t, s, v);
    pts.push(new THREE.Vector3(v.x, y, v.y));
  };

  for (let i = 0; i < 8; i++) {
    const t = i / 8;
    const tm = (i + 0.5) / 8;
    push(t, spec.table, g + crownH); // table corner
    // star tips and lower-girdle tips sit a hair proud of the cone, so the
    // hull folds there into stars/kites rather than flat cone strips
    push(tm, spec.star, crownY(spec.star) + 0.04 * crownH);
    push(tm, spec.lowerGirdle, pavY(spec.lowerGirdle) - 0.03 * pavH);
  }
  // girdle: 32 points top and bottom (mains, halves and their midpoints)
  for (let i = 0; i < 32; i++) {
    push(i / 32, 1, g);
    push(i / 32, 1, -g);
  }
  if (spec.culet > 0) {
    for (let i = 0; i < 8; i++) push((i + 0.5) / 8, spec.culet, pavY(spec.culet));
  } else {
    pts.push(new THREE.Vector3(0, -g - pavH, 0));
  }
  return pts;
}

function stepPoints(o: Outline, hw: number): THREE.Vector3[] {
  // long, quiet facets: a step-cut marquise that ends in a keel, not a culet.
  // Rows are uniform scalings of the outline, so each step facet stays planar.
  const pts: THREE.Vector3[] = [];
  const v = new THREE.Vector2();
  const g = 0.028 * hw;
  const crown: [number, number][] = [
    [0.64, g + 0.3 * hw], // table
    [0.78, g + 0.22 * hw],
    [0.9, g + 0.12 * hw],
  ];
  const pavilion: [number, number][] = [
    [0.8, -g - 0.3 * hw],
    [0.56, -g - 0.58 * hw],
  ];
  const N = 16;
  for (let i = 0; i < N; i++) {
    const t = i / N;
    for (const [s, y] of [
      ...crown,
      [1, g] as [number, number],
      [1, -g] as [number, number],
      ...pavilion,
    ]) {
      o.at(t, s, v);
      pts.push(new THREE.Vector3(v.x, y, v.y));
    }
    o.at(t, 1, v);
    pts.push(new THREE.Vector3(0, -g - 0.84 * hw, v.y * 0.5)); // keel
  }
  return pts;
}

function hullStone(points: THREE.Vector3[]): StoneGeometry {
  const hull = new ConvexHull().setFromPoints(points);
  const pos: number[] = [];
  const nrm: number[] = [];
  const planes: THREE.Vector4[] = [];
  let bottom = 0;

  for (const face of hull.faces) {
    const n = face.normal;
    // fan-triangulate the face loop
    const loop: THREE.Vector3[] = [];
    let e = face.edge;
    do {
      loop.push(e.head().point);
      e = e.next;
    } while (e !== face.edge);
    for (let i = 1; i < loop.length - 1; i++) {
      for (const p of [loop[0]!, loop[i]!, loop[i + 1]!]) {
        pos.push(p.x, p.y, p.z);
        nrm.push(n.x, n.y, n.z);
        bottom = Math.min(bottom, p.y);
      }
    }
    // the girdle band is a sliver no ray meaningfully exits through; leaving
    // it out keeps the shader's plane loop short
    if (Math.abs(n.y) < 0.05) continue;
    const w = n.dot(loop[0]!);
    if (
      !planes.some((q) => q.x * n.x + q.y * n.y + q.z * n.z > 0.99995 && Math.abs(q.w - w) < 5e-4)
    ) {
      planes.push(new THREE.Vector4(n.x, n.y, n.z, w));
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  geometry.computeBoundingSphere();
  return { geometry, planes, bottom };
}

/** smooth, unfaceted dome — polished to show that it does not sparkle */
function cabochon(o: Outline, hw: number): StoneGeometry {
  const rings = 22;
  const seg = 96;
  const domeH = 0.62 * hw;
  const baseH = 0.14 * hw;
  const v = new THREE.Vector2();
  const pos: number[] = [];
  const idx: number[] = [];
  // rows from the crown apex down to the base centre
  const rows: [number, number][] = [];
  for (let r = 0; r <= rings; r++) {
    const a = (r / rings) * (Math.PI / 2);
    rows.push([Math.sin(a), domeH * Math.cos(a)]);
  }
  rows.push([0.97, -baseH * 0.5], [0.7, -baseH * 0.9], [0.0, -baseH]);
  for (const [s, y] of rows) {
    for (let i = 0; i < seg; i++) {
      o.at(i / seg, Math.max(s, 1e-4), v);
      pos.push(v.x, y, v.y);
    }
  }
  for (let r = 0; r < rows.length - 1; r++) {
    for (let i = 0; i < seg; i++) {
      const a = r * seg + i;
      const b = r * seg + ((i + 1) % seg);
      const c = (r + 1) * seg + i;
      const d = (r + 1) * seg + ((i + 1) % seg);
      idx.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geometry.setIndex(idx);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return { geometry, planes: [], bottom: -baseH };
}

const stoneCache = new Map<string, StoneGeometry>();

export function stoneGeometry(cut: Cut, dims: StoneDims): StoneGeometry {
  const key = `${cut}:${dims.length.toFixed(4)}:${dims.width.toFixed(4)}`;
  let hit = stoneCache.get(key);
  if (hit) return hit;
  const o = new Outline(dims);
  const hw = dims.width / 2;
  if (cut === "cabochon") hit = cabochon(o, hw);
  else if (cut === "step") hit = hullStone(stepPoints(o, hw));
  else hit = hullStone(brilliantPoints(o, hw, SPECS[cut]));
  stoneCache.set(key, hit);
  return hit;
}

/* ------------------------------------------------------------------------ */
/* accent stones                                                             */
/* ------------------------------------------------------------------------ */

export type AccentKind = "round" | "marquise";
/** width / length of the small marquises */
export const ACCENT_MARQUISE_RATIO = 0.46;

const accentCache = new Map<AccentKind, StoneGeometry>();

/**
 * One unit stone per kind — a round brilliant 1 across, or a marquise 1 long —
 * placed and sized per instance. Uniform scale keeps the traced planes valid.
 */
export function accentStone(kind: AccentKind): StoneGeometry {
  let hit = accentCache.get(kind);
  if (hit) return hit;
  hit =
    kind === "round"
      ? hullStone(brilliantPoints(new RoundOutline(0.5), 0.5, SPECS.round))
      : hullStone(
          brilliantPoints(
            new Outline({ length: 1, width: ACCENT_MARQUISE_RATIO }),
            ACCENT_MARQUISE_RATIO / 2,
            SPECS.brilliant,
          ),
        );
  accentCache.set(kind, hit);
  return hit;
}
