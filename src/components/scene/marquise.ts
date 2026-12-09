import * as THREE from "three";
import { ConvexHull } from "three/examples/jsm/math/ConvexHull.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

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

/**
 * The girdle outline: two circular arcs meeting in points (a vesica), sampled
 * by arc length so the facets are evenly spread instead of crowding the tips.
 * t ∈ [0,1): 0 = +z tip, 0.25 = +x shoulder, 0.5 = −z tip, 0.75 = −x shoulder.
 */
export class Outline {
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
      len[i] = len[i - 1]! + Math.hypot(this.xs[i]! - this.xs[i - 1]!, this.zs[i]! - this.zs[i - 1]!);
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

const SPECS: Record<"brilliant" | "antique", BrilliantSpec> = {
  // a modern marquise brilliant: wide table, low crown, pointed culet
  brilliant: { table: 0.6, crown: 0.3, pavilion: 0.86, star: 0.8, lowerGirdle: 0.24, culet: 0, girdle: 0.025 },
  // old-mine character: small table, tall crown, an open culet
  antique: { table: 0.47, crown: 0.42, pavilion: 0.9, star: 0.74, lowerGirdle: 0.3, culet: 0.07, girdle: 0.03 },
};

function brilliantPoints(o: Outline, hw: number, spec: BrilliantSpec): THREE.Vector3[] {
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
    for (const [s, y] of [...crown, [1, g] as [number, number], [1, -g] as [number, number], ...pavilion]) {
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
    if (!planes.some((q) => q.x * n.x + q.y * n.y + q.z * n.z > 0.99995 && Math.abs(q.w - w) < 5e-4)) {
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
/* the setting                                                               */
/* ------------------------------------------------------------------------ */

export type SettingSpec = {
  dims: StoneDims;
  /** y of the girdle centre in ring space */
  girdleY: number;
  /** girdle half-thickness in ring units */
  girdle: number;
  /** lowest point of the stone below the girdle centre (negative) */
  stoneBottom: number;
};

/** inner radius of the band — the finger */
export const BAND_INNER = 0.82;

/** A comfort-fit shank that swells from a slender base to strong shoulders. */
function band(): THREE.BufferGeometry {
  const segU = 144;
  const segV = 20;
  const n = 2.6; // superellipse: softly squared, never boxy
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < segU; i++) {
    const phi = (i / segU) * TAU; // 0 at the top (+y)
    const s = Math.pow((1 + Math.cos(phi)) / 2, 2.2);
    const th = 0.034 + 0.036 * s; // radial half-thickness
    const hw = 0.052 + 0.05 * s; // half-width along the finger
    const rc = BAND_INNER + th;
    const rx = Math.sin(phi);
    const ry = Math.cos(phi);
    for (let j = 0; j < segV; j++) {
      const a = (j / segV) * TAU;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      const u = Math.sign(c) * Math.pow(Math.abs(c), 2 / n) * th;
      const w = Math.sign(sn) * Math.pow(Math.abs(sn), 2 / n) * hw;
      pos.push(rx * (rc + u), ry * (rc + u), w);
    }
  }
  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segV; j++) {
      const a = i * segV + j;
      const b = ((i + 1) % segU) * segV + j;
      const c = i * segV + ((j + 1) % segV);
      const d = ((i + 1) % segU) * segV + ((j + 1) % segV);
      idx.push(a, b, c, c, b, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function tube(points: THREE.Vector3[], radius: number, closed = false, tension = 0.5) {
  const curve = new THREE.CatmullRomCurve3(points, closed, "catmullrom", tension);
  const segs = Math.max(12, Math.round(curve.getLength() * 48));
  return new THREE.TubeGeometry(curve, segs, radius, 8, closed);
}

function line(a: THREE.Vector3, b: THREE.Vector3, radius: number) {
  return new THREE.TubeGeometry(new THREE.LineCurve3(a, b), 2, radius, 8, false);
}

function bead(p: THREE.Vector3, radius: number) {
  const g = new THREE.SphereGeometry(radius, 12, 8);
  g.translate(p.x, p.y, p.z);
  return g;
}

const settingCache = new Map<string, THREE.BufferGeometry>();

/**
 * Hand-raised gold, four prongs: a V-tip guarding each point of the marquise
 * and a claw at either shoulder, on a two-rail basket that falls away to the
 * shank like a cathedral. Merged into ONE geometry — one draw call per ring.
 */
export function settingGeometry(spec: SettingSpec): THREE.BufferGeometry {
  const key = `${spec.dims.length.toFixed(4)}:${spec.dims.width.toFixed(4)}:${spec.girdleY.toFixed(4)}`;
  const hit = settingCache.get(key);
  if (hit) return hit;

  const o = new Outline(spec.dims);
  const hl = spec.dims.length / 2;
  const hw = spec.dims.width / 2;
  const yG = spec.girdleY;
  const depth = -spec.stoneBottom; // girdle centre → culet
  const pr = 0.022 * Math.max(0.85, hw / 0.34); // prong radius
  const bandTop = BAND_INNER + 0.14 - 0.012; // just inside the shank's crown
  const v = new THREE.Vector2();
  const P = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  // pavilion outline scale at a given drop below the girdle, plus clearance
  const railScale = (drop: number, clear: number) =>
    Math.min(0.95, 1 - (drop - spec.girdle) / Math.max(1e-3, depth - spec.girdle) + clear);
  const drop1 = Math.min(0.11, depth * 0.38);
  const drop2 = Math.min(0.21, depth * 0.72);
  const s1 = railScale(drop1, 0.1);
  const s2 = railScale(drop2, 0.12);
  const y1 = yG - drop1;
  const y2 = yG - drop2;

  const ring = (s: number, y: number) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < 40; i++) {
      o.at(i / 40, s, v);
      pts.push(P(v.x, y, v.y));
    }
    return pts;
  };

  const parts: THREE.BufferGeometry[] = [band()];
  parts.push(tube(ring(s1, y1), pr * 0.72, true));
  parts.push(tube(ring(s2, y2), pr * 0.62, true));

  // shoulder claws (±x)
  for (const side of [1, -1]) {
    const t = side > 0 ? 0.25 : 0.75;
    const r1 = o.at(t, s1, new THREE.Vector2());
    const r2 = o.at(t, s2, new THREE.Vector2());
    const tip = P(side * (hw - 0.03), yG + spec.girdle + 0.032, 0);
    parts.push(
      tube(
        [
          P(side * 0.14, bandTop - 0.02, 0),
          P(r2.x, y2, 0),
          P(r1.x, y1, 0),
          P(side * (hw + pr * 0.55), yG, 0),
          tip,
        ],
        pr,
      ),
    );
    parts.push(bead(tip, pr * 1.18));
  }

  // V-tips at both points (±z): a post up the pavilion line, then a chevron
  // folded over the point so the tip is never exposed
  for (const end of [1, -1]) {
    const tTip = end > 0 ? 0 : 0.5;
    const r1 = o.at(tTip, s1, new THREE.Vector2());
    const r2 = o.at(tTip, s2, new THREE.Vector2());
    const apex = P(0, yG + spec.girdle * 0.6, end * (hl + pr * 0.55));
    parts.push(
      tube(
        [P(0, bandTop - 0.02, end * 0.07), P(0, y2, r2.y), P(0, y1, r1.y), P(0, yG - spec.girdle, end * (hl + pr * 0.3)), apex],
        pr * 0.9,
      ),
    );
    const arm = 0.09 * (hl / 0.68);
    for (const side of [1, -1]) {
      // follow the girdle back from the point a short way
      const t = tTip + side * end * (arm / o.perimeter);
      const q = o.at(t, 1, new THREE.Vector2());
      const out = new THREE.Vector2(q.x, q.y).normalize().multiplyScalar(pr * 0.35);
      const end2 = P(q.x + out.x, yG + spec.girdle + pr * 0.45, q.y + out.y);
      parts.push(line(apex, end2, pr * 0.78));
      parts.push(bead(end2, pr * 0.8));
    }
    parts.push(bead(apex, pr * 0.95));
  }

  // all parts are indexed and share position + normal only
  for (const p of parts) p.deleteAttribute("uv");
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  merged.computeBoundingSphere();
  settingCache.set(key, merged);
  return merged;
}
