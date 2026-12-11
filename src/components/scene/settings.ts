import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { type BandContext, type Cast, type Wire } from "./cast";
import { ACCENT_MARQUISE_RATIO, Outline, type StoneDims } from "./marquise";

/**
 * The metalwork: one merged mesh per ring, plus where its accent stones sit.
 *
 * Ring space: the band circles the z axis (the finger) in the xy plane, its top
 * at +y; the centre stone's long axis runs along z. 1 unit ≈ 10.4 mm (the
 * band's inside radius is a size-7 finger, 8.5 mm).
 *
 * Everything is swept from smooth curves with rounded, tapering ends — real
 * claws are drawn wire, filed round — and nothing is a primitive sphere or
 * cylinder, which is what made the first pass read as a drawing.
 */

export type Design = "engraved" | "leaf" | "stations" | "cluster" | "vine";
export type Metal = "yellow" | "rose" | "white";

/** inner radius of the band — the finger */
export const BAND_INNER = 0.82;
/** radial half-thickness and axial half-width, at the base and under the head */
const TH_BASE = 0.064;
const TH_TOP = 0.078;
/** outer radius of the band's crown, under the head */
export const BAND_TOP = BAND_INNER + 2 * TH_TOP;

const TAU = Math.PI * 2;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/* ------------------------------------------------------------------------ */
/* sweeps                                                                    */
/* ------------------------------------------------------------------------ */

type SweepOpts = {
  closed?: boolean;
  radial?: number;
  /** rounded ends, as filed wire */
  capStart?: boolean;
  capEnd?: boolean;
  /** samples per unit length */
  density?: number;
};

/**
 * A tube along a smooth curve through the points, radius varying along it,
 * with optional hemispherical caps. Indexed and wrapped without a seam, so the
 * normals are smooth all the way round.
 */
export function sweep(
  points: THREE.Vector3[],
  radius: number | ((u: number) => number),
  o: SweepOpts = {},
): THREE.BufferGeometry {
  const closed = !!o.closed;
  const R = typeof radius === "number" ? () => radius : radius;
  const curve = new THREE.CatmullRomCurve3(points, closed, "centripetal");
  const len = curve.getLength();
  const segs = Math.max(6, Math.round(len * (o.density ?? 160)));
  const frames = curve.computeFrenetFrames(segs, closed);
  const radial = o.radial ?? 12;

  // each ring of the tube: centre, frame, radius, and the slope its normals
  // lean by along `t` (a taper, or the curve of a rounded end)
  type Ring = {
    c: THREE.Vector3;
    n: THREE.Vector3;
    b: THREE.Vector3;
    r: number;
    t: THREE.Vector3;
    k: number;
  };
  const rings: Ring[] = [];
  const count = closed ? segs : segs + 1;
  const du = 1 / segs;
  for (let i = 0; i < count; i++) {
    const u = i / segs;
    const slope =
      (R(Math.min(1, u + du)) - R(Math.max(0, u - du))) /
      ((Math.min(1, u + du) - Math.max(0, u - du)) * len);
    rings.push({
      c: curve.getPointAt(u),
      n: frames.normals[i]!,
      b: frames.binormals[i]!,
      r: R(u),
      t: frames.tangents[i]!,
      k: -slope,
    });
  }

  const CAP = 5;
  const cap = (end: Ring, dir: THREE.Vector3) => {
    const out: Ring[] = [];
    for (let k = 1; k <= CAP; k++) {
      const a = (k / CAP) * (Math.PI / 2) * 0.96;
      out.push({
        c: end.c.clone().addScaledVector(dir, end.r * Math.sin(a)),
        n: end.n,
        b: end.b,
        r: end.r * Math.cos(a),
        t: dir,
        k: Math.tan(a),
      });
    }
    return out;
  };
  let poleStart: [THREE.Vector3, THREE.Vector3] | null = null;
  let poleEnd: [THREE.Vector3, THREE.Vector3] | null = null;
  if (!closed && o.capStart) {
    const first = rings[0]!;
    const t = frames.tangents[0]!.clone().negate();
    const c = cap(first, t);
    rings.unshift(...c.reverse());
    poleStart = [first.c.clone().addScaledVector(t, first.r), t];
  }
  if (!closed && o.capEnd) {
    const last = rings[rings.length - 1]!;
    const t = frames.tangents[segs]!.clone();
    rings.push(...cap(last, t));
    poleEnd = [last.c.clone().addScaledVector(t, last.r), t];
  }

  // normals are written analytically — three's computeVertexNormals was most
  // of the cost of building a ring
  const n = rings.length;
  const verts = n * radial + (poleStart ? 1 : 0) + (poleEnd ? 1 : 0);
  const pos = new Float32Array(verts * 3);
  const nrm = new Float32Array(verts * 3);
  let w = 0;
  for (const g of rings) {
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * TAU;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const rx = g.n.x * ca + g.b.x * sa;
      const ry = g.n.y * ca + g.b.y * sa;
      const rz = g.n.z * ca + g.b.z * sa;
      pos[w] = g.c.x + rx * g.r;
      pos[w + 1] = g.c.y + ry * g.r;
      pos[w + 2] = g.c.z + rz * g.r;
      const nx = rx + g.t.x * g.k;
      const ny = ry + g.t.y * g.k;
      const nz = rz + g.t.z * g.k;
      const l = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nrm[w] = nx * l;
      nrm[w + 1] = ny * l;
      nrm[w + 2] = nz * l;
      w += 3;
    }
  }
  const spans = closed ? n : n - 1;
  const idx = new Uint32Array(
    spans * radial * 6 + ((poleStart ? 1 : 0) + (poleEnd ? 1 : 0)) * radial * 3,
  );
  let q = 0;
  for (let i = 0; i < spans; i++) {
    const i2 = (i + 1) % n;
    for (let j = 0; j < radial; j++) {
      const j2 = (j + 1) % radial;
      const a = i * radial + j;
      const b = i2 * radial + j;
      const c = i * radial + j2;
      const d = i2 * radial + j2;
      // counter-clockwise seen from outside: three culls the other side
      idx[q++] = a;
      idx[q++] = c;
      idx[q++] = b;
      idx[q++] = c;
      idx[q++] = d;
      idx[q++] = b;
    }
  }
  const pole = ([p, d]: [THREE.Vector3, THREE.Vector3]) => {
    pos[w] = p.x;
    pos[w + 1] = p.y;
    pos[w + 2] = p.z;
    nrm[w] = d.x;
    nrm[w + 1] = d.y;
    nrm[w + 2] = d.z;
    w += 3;
    return w / 3 - 1;
  };
  if (poleStart) {
    const p = pole(poleStart);
    for (let j = 0; j < radial; j++) {
      idx[q++] = p;
      idx[q++] = (j + 1) % radial;
      idx[q++] = j;
    }
  }
  if (poleEnd) {
    const p = pole(poleEnd);
    const base = (n - 1) * radial;
    for (let j = 0; j < radial; j++) {
      idx[q++] = p;
      idx[q++] = base + j;
      idx[q++] = base + ((j + 1) % radial);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return geo;
}

/** one unit bead, built once: a small sphere is a sphere at any size */
let beadUnit: { pos: Float32Array; nrm: Float32Array; idx: Uint32Array } | null = null;

/** a small polished bead — a melee claw tip, a grain of milgrain */
function bead(p: THREE.Vector3, r: number) {
  if (!beadUnit) {
    const g = new THREE.SphereGeometry(1, 10, 7);
    beadUnit = {
      pos: g.getAttribute("position").array as Float32Array,
      nrm: g.getAttribute("normal").array as Float32Array,
      idx: Uint32Array.from(g.index!.array),
    };
  }
  const { pos, nrm, idx } = beadUnit;
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    out[i] = p.x + pos[i]! * r;
    out[i + 1] = p.y + pos[i + 1]! * r;
    out[i + 2] = p.z + pos[i + 2]! * r;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(out, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

/* ------------------------------------------------------------------------ */
/* the band                                                                  */
/* ------------------------------------------------------------------------ */

type BandShape = { thBase: number; thTop: number; hwBase: number; hwTop: number };
const PLAIN: BandShape = { thBase: TH_BASE, thTop: TH_TOP, hwBase: 0.092, hwTop: 0.112 };
const SLIM: BandShape = { thBase: 0.058, thTop: TH_TOP, hwBase: 0.072, hwTop: 0.092 };

/** 0 at the palm, 1 under the head */
const swell = (phi: number) => Math.pow((1 + Math.cos(phi)) / 2, 2.2);
const thAt = (b: BandShape, phi: number) => b.thBase + (b.thTop - b.thBase) * swell(phi);
const hwAt = (b: BandShape, phi: number) => b.hwBase + (b.hwTop - b.hwBase) * swell(phi);
/** superellipse exponent of the profile: a soft comfort-fit D, never boxy */
const PROFILE_N = 2.4;

/** where the band's outer surface is, at angle phi and axial offset w */
function bandPoint(b: BandShape, phi: number, w = 0) {
  const th = thAt(b, phi);
  const hw = hwAt(b, phi);
  const f = Math.min(1, Math.abs(w) / hw);
  const u = th * Math.pow(Math.max(0, 1 - Math.pow(f, PROFILE_N)), 1 / PROFILE_N);
  const r = BAND_INNER + th + u;
  return V(Math.sin(phi) * r, Math.cos(phi) * r, w);
}

function band(b: BandShape): THREE.BufferGeometry {
  const segU = 220;
  const segV = 28;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < segU; i++) {
    const phi = (i / segU) * TAU;
    const th = thAt(b, phi);
    const hw = hwAt(b, phi);
    const rc = BAND_INNER + th;
    const rx = Math.sin(phi);
    const ry = Math.cos(phi);
    for (let j = 0; j < segV; j++) {
      const a = (j / segV) * TAU;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const u = Math.sign(c) * Math.pow(Math.abs(c), 2 / PROFILE_N) * th;
      const w = Math.sign(s) * Math.pow(Math.abs(s), 2 / PROFILE_N) * hw;
      pos.push(rx * (rc + u), ry * (rc + u), w);
    }
  }
  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segV; j++) {
      const a = i * segV + j;
      const bb = ((i + 1) % segU) * segV + j;
      const c = i * segV + ((j + 1) % segV);
      const d = ((i + 1) % segU) * segV + ((j + 1) % segV);
      // counter-clockwise seen from outside
      idx.push(a, c, bb, c, d, bb);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** two strands twisted round each other — a rope of gold */
const VINE_E = 0.04;
const VINE_RS = 0.045;
const VINE = { rc: BAND_INNER + VINE_E + VINE_RS, e: VINE_E, rs: VINE_RS, turns: 9, phase: 0.6 };
/** the top of the rope's two strands, as context for the head's casting */
function strandsNearTop(): Wire[] {
  return [0, Math.PI].map((ph) => {
    const pts: number[] = [];
    const radii: number[] = [];
    const step = 0.015 / VINE.rc;
    for (let phi = -0.8; phi <= 0.8 + 1e-9; phi += step) {
      const k = VINE.turns * phi + VINE.phase + ph;
      const e = VINE.e * (1 + 0.15 * swell(phi));
      const r = VINE.rc + Math.cos(k) * e;
      pts.push(Math.sin(phi) * r, Math.cos(phi) * r, Math.sin(k) * e);
      radii.push(VINE.rs);
    }
    return { pts, radii, closed: false, context: true };
  });
}

function twistedBand(): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const N = 900;
  for (const ph of [0, Math.PI]) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < N; i++) {
      const phi = (i / N) * TAU;
      const k = VINE.turns * phi + VINE.phase + ph;
      // a touch fuller under the head
      const e = VINE.e * (1 + 0.15 * swell(phi));
      const r = VINE.rc + Math.cos(k) * e;
      pts.push(V(Math.sin(phi) * r, Math.cos(phi) * r, Math.sin(k) * e));
    }
    out.push(sweep(pts, VINE.rs, { closed: true, radial: 10, density: 140 }));
  }
  return out;
}

/* ------------------------------------------------------------------------ */
/* accents                                                                   */
/* ------------------------------------------------------------------------ */

const tmpM = new THREE.Matrix4();
/**
 * A stone placed with its crown along `up` and its long axis along `along`,
 * `size` across (round) or long (marquise).
 */
function place(pos: THREE.Vector3, up: THREE.Vector3, along: THREE.Vector3, size: number) {
  const y = up.clone().normalize();
  const z = along.clone().addScaledVector(y, -along.dot(y)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  return tmpM
    .clone()
    .makeBasis(x, y, z)
    .scale(V(size, size, size))
    .setPosition(pos);
}

/** local → ring space through a placement matrix, without its scale */
function frameOf(m: THREE.Matrix4) {
  const x = V(0, 0, 0);
  const y = V(0, 0, 0);
  const z = V(0, 0, 0);
  m.extractBasis(x, y, z);
  const p = V(0, 0, 0).setFromMatrixPosition(m);
  return { p, x: x.normalize(), y: y.normalize(), z: z.normalize() };
}

/** four claw beads on a round melee's girdle */
function meleeClaws(m: THREE.Matrix4, d: number, parts: THREE.BufferGeometry[], n = 4) {
  const f = frameOf(m);
  const r = Math.max(0.011, d * 0.11);
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU + Math.PI / n;
    const q = f.p
      .clone()
      .addScaledVector(f.x, Math.cos(a) * d * 0.5)
      .addScaledVector(f.z, Math.sin(a) * d * 0.5)
      .addScaledVector(f.y, d * 0.06);
    parts.push(bead(q, r));
  }
}

/** a claw at each point and each shoulder of a small marquise */
function leafClaws(m: THREE.Matrix4, len: number, parts: THREE.BufferGeometry[]) {
  const f = frameOf(m);
  const r = Math.max(0.012, len * 0.055);
  const w = len * ACCENT_MARQUISE_RATIO;
  for (const [dx, dz] of [
    [0, 0.5],
    [0, -0.5],
    [0.5, 0],
    [-0.5, 0],
  ] as const) {
    const q = f.p
      .clone()
      .addScaledVector(f.x, dx * w * 1.02)
      .addScaledVector(f.z, dz * len * 1.01)
      .addScaledVector(f.y, len * 0.03);
    parts.push(bead(q, r));
  }
}

/** a gold post from under a raised stone down into the band */
function post(from: THREE.Vector3, b: BandShape, r: number, parts: THREE.BufferGeometry[]) {
  const phi = Math.atan2(from.x, from.y);
  const w = THREE.MathUtils.clamp(from.z, -hwAt(b, phi) * 0.6, hwAt(b, phi) * 0.6);
  const foot = bandPoint(b, phi, w).multiplyScalar(0.985);
  const mid = from.clone().lerp(foot, 0.5);
  parts.push(sweep([from, mid, foot], (u) => r * (0.8 + 0.4 * u), { radial: 10 }));
}

/* ------------------------------------------------------------------------ */
/* the head                                                                  */
/* ------------------------------------------------------------------------ */

export type SettingSpec = {
  design: Design;
  dims: StoneDims;
  /** y of the girdle centre in ring space */
  girdleY: number;
  /** girdle half-thickness in ring units */
  girdle: number;
  /** lowest point of the stone below the girdle centre (negative) */
  stoneBottom: number;
  /** a dome, not a faceted crown */
  cabochon: boolean;
  /** the stone's facet planes (empty for a cabochon) — the claws follow its crown */
  planes: THREE.Vector4[];
  /** names the cut, for the cache */
  cut: string;
};

export type Setting = {
  /** the band and everything on it but the head: one draw call */
  metal: THREE.BufferGeometry;
  /**
   * The head: drawn as plain tubes while its casting is made in a worker,
   * then the casting (see castHead).
   */
  head: THREE.BufferGeometry;
  /** instance matrices for unit accent stones */
  round: THREE.Matrix4[];
  marquise: THREE.Matrix4[];
  /** what the head is cast from, and the band it is filleted onto */
  wires: Wire[];
  blend: number;
  band?: BandContext | undefined;
};

type HeadCast = { wires: Wire[]; blend: number; band?: BandContext | undefined };
/** what a design builds into: its metal, and what its head is cast from */
type Parts = THREE.BufferGeometry[] & { head?: HeadCast };

/** how close metal may come to the stone it holds (~0.03 mm) */
const SEAT_GAP = 0.003;

/**
 * Distance from the stone (≥ 0 outside, a lower bound, in the stone's own
 * frame: girdle centre at the origin). Faceted stones: the farthest facet
 * plane; a cabochon: its dome over the outline.
 */
function stoneField(spec: SettingSpec): (x: number, y: number, z: number) => number {
  if (!spec.cabochon) {
    const planes = spec.planes;
    return (x, y, z) => {
      let d = -Infinity;
      for (const p of planes) {
        const e = p.x * x + p.y * y + p.z * z - p.w;
        if (e > d) d = e;
      }
      return d;
    };
  }
  // the outline is the meeting of two circles: ρ = 1 on it, scaling inward
  const hl = spec.dims.length / 2;
  const hw = spec.dims.width / 2;
  const d0 = (hl * hl - hw * hw) / (2 * hw);
  const domeH = 0.62 * hw;
  const baseH = 0.14 * hw;
  const g = (x: number, y: number, z: number) => {
    const ax = Math.abs(x);
    const rho = (ax * d0 + Math.sqrt(ax * ax * d0 * d0 + hl * hl * (x * x + z * z))) / (hl * hl);
    if (y >= 0) return Math.hypot(rho, y / domeH) - 1;
    return Math.max(rho - 1, -y / baseH - 1);
  };
  const e = 1e-3;
  // scaled by the gradient's length into (roughly) a distance
  return (x, y, z) => {
    const gx = g(x + e, y, z) - g(x - e, y, z);
    const gy = g(x, y + e, z) - g(x, y - e, z);
    const gz = g(x, y, z + e) - g(x, y, z - e);
    const k = Math.sqrt(gx * gx + gy * gy + gz * gz) / (2 * e);
    const v = g(x, y, z);
    return k > 1e-6 ? v / k : v;
  };
}

/**
 * Keeps wire off the stone: pushes a centre-line point out, along the field's
 * gradient, until the wire's surface just meets the stone. Metal inside the
 * stone would be hidden by it and read as a claw gone transparent.
 */
function seatClear(spec: SettingSpec, field: ReturnType<typeof stoneField>) {
  const e = 1e-3;
  return (p: THREE.Vector3, r: number) => {
    for (let it = 0; it < 10; it++) {
      const x = p.x,
        y = p.y - spec.girdleY,
        z = p.z;
      const need = r + SEAT_GAP - field(x, y, z);
      if (need <= 1e-5) return;
      const gx = field(x + e, y, z) - field(x - e, y, z);
      const gy = field(x, y + e, z) - field(x, y - e, z);
      const gz = field(x, y, z + e) - field(x, y, z - e);
      const l = Math.sqrt(gx * gx + gy * gy + gz * gz);
      if (l < 1e-9) return;
      p.x += (gx / l) * need;
      p.y += (gy / l) * need;
      p.z += (gz / l) * need;
    }
  };
}

/**
 * A wire's centre line for casting: a smooth curve through the points, every
 * sample kept clear of the stone, the corner that leaves where the wire comes
 * to rest on it eased, then thinned to the spline's control points.
 */
function centreLine(
  points: THREE.Vector3[],
  R: (u: number) => number,
  o: { closed?: boolean; clear?: (p: THREE.Vector3, r: number) => void; spacing?: number } = {},
): Wire {
  const closed = !!o.closed;
  const curve = new THREE.CatmullRomCurve3(points, closed, "centripetal");
  const len = curve.getLength();
  const m = Math.max(12, Math.round(len * 90));
  const count = closed ? m : m + 1;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < count; i++) {
    const p = curve.getPointAt(i / m);
    o.clear?.(p, R(i / m));
    pts.push(p);
  }
  if (o.clear) {
    const mid = new THREE.Vector3();
    for (let pass = 0; pass < 3; pass++) {
      const prev = pts.map((p) => p.clone());
      for (let i = closed ? 0 : 1; i < (closed ? count : count - 1); i++) {
        mid.addVectors(prev[(i - 1 + count) % count]!, prev[(i + 1) % count]!).multiplyScalar(0.5);
        pts[i]!.lerp(mid, 0.5);
        o.clear(pts[i]!, R(i / m));
      }
    }
  }
  const step = Math.max(1, Math.round(((o.spacing ?? 0.03) * m) / len));
  const out: number[] = [];
  const radii: number[] = [];
  for (let i = 0; i < count; i += step) {
    out.push(pts[i]!.x, pts[i]!.y, pts[i]!.z);
    radii.push(R(i / m));
  }
  if (!closed && (count - 1) % step !== 0) {
    out.push(pts[count - 1]!.x, pts[count - 1]!.y, pts[count - 1]!.z);
    radii.push(R(1));
  }
  return { pts: out, radii, closed };
}

/** grid spacing of the cast head: ~0.1 mm, finer than any wire */
const CAST_CELL = 0.01;

/**
 * The basket and six claws: a V-prong over each point of the marquise and two
 * claws along each side, on two gallery rails, every claw rising from the
 * band, thickest at its root and filed to a rounded tip over the crown — cast
 * as one piece, so wherever wires meet the metal runs together.
 */
function head(spec: SettingSpec, b: BandShape, parts: Parts, strands?: Wire[]) {
  const o = new Outline(spec.dims);
  const hl = spec.dims.length / 2;
  const hw = spec.dims.width / 2;
  const yG = spec.girdleY;
  const depth = -spec.stoneBottom;
  // claw wire ≈ 1.1 mm across, a little heavier for a bigger stone
  const pr = 0.052 * THREE.MathUtils.clamp(hw / 0.34, 0.9, 1.12);
  const v = new THREE.Vector2();
  const wires: Wire[] = [];

  // the crown's height above the girdle centre over a point of the outline
  const upper = spec.planes.filter((p) => p.y > 0.05);
  const crownOver = (q: THREE.Vector2, s: number) => {
    if (spec.cabochon) return 0.62 * hw * Math.sqrt(Math.max(0, 1 - s * s));
    let y = Infinity;
    for (const p of upper) y = Math.min(y, (p.w - p.x * q.x - p.z * q.y) / p.y);
    return Number.isFinite(y) ? y : spec.girdle;
  };

  // gallery rails follow the pavilion, a little clear of it; a cabochon's
  // shallow base sits on a raised basket instead
  const deep = Math.max(depth, 0.24);
  const railScale = (drop: number, clear: number) =>
    spec.cabochon
      ? 0.9 - drop * 0.9
      : Math.min(0.95, 1 - (drop - spec.girdle) / Math.max(1e-3, deep - spec.girdle) + clear);
  const drop1 = Math.min(0.11, deep * 0.36);
  const drop2 = Math.min(0.22, deep * 0.7);
  const y1 = yG - drop1;
  const y2 = yG - drop2;
  const field = stoneField(spec);
  const clear = seatClear(spec, field);
  // a rail keeps the outline's shape, opened out until it clears the stone
  // (only while opening it out helps: under a cabochon's flat base it can't)
  const deficit = (s: number, y: number, r: number) => {
    let worst = 0;
    for (let i = 0; i < 96; i++) {
      o.at(i / 96, s, v);
      worst = Math.max(worst, r + SEAT_GAP - field(v.x, y - yG, v.y));
    }
    return worst;
  };
  const railFit = (s0: number, y: number, r: number) => {
    let s = s0;
    let d = deficit(s, y, r);
    while (d > 0 && s < s0 + 0.6) {
      const next = deficit(s + 0.01, y, r);
      if (next >= d - 1e-5) break;
      s += 0.01;
      d = next;
    }
    return s;
  };
  // the height at which a wire of radius r rests on the stone above (x, z)
  const rest = (x: number, z: number, r: number) => {
    let lo = -spec.girdle;
    let hi = lo + 0.6;
    for (let i = 0; i < 30; i++) {
      const m = (lo + hi) / 2;
      if (field(x, m, z) < r + SEAT_GAP) lo = m;
      else hi = m;
    }
    return yG + hi;
  };
  const s1 = railFit(railScale(drop1, 0.08), y1, pr * 0.62);
  const s2 = railFit(railScale(drop2, 0.1), y2, pr * 0.55);
  const rail = (s: number, y: number, r: number) => {
    const pts: number[] = [];
    for (let i = 0; i < 64; i++) {
      o.at(i / 64, s, v);
      pts.push(v.x, y, v.y);
    }
    wires.push({ pts, radii: pts.filter((_, j) => j % 3 === 0).map(() => r), closed: true });
  };
  rail(s1, y1, pr * 0.62);
  rail(s2, y2, pr * 0.55);

  // where a claw meets the band: in toward the finger's line, sunk in a little
  const root = (x: number, z: number) => {
    const phi = Math.asin(THREE.MathUtils.clamp(x / BAND_TOP, -1, 1));
    const w = THREE.MathUtils.clamp(z, -hwAt(b, phi) * 0.55, hwAt(b, phi) * 0.55);
    return bandPoint(b, phi, w).multiplyScalar(0.985);
  };
  // four side claws
  const dt = 0.085;
  for (const t of [0.25 - dt, 0.25 + dt, 0.75 - dt, 0.75 + dt]) {
    const g = o.at(t, 1, new THREE.Vector2());
    const out = 1 + (pr * 0.85) / hw;
    const inn = 1 - (pr * 0.9) / hw;
    const r2 = o.at(t, s2 + 0.02, new THREE.Vector2());
    const r1 = o.at(t, s1 + 0.03, new THREE.Vector2());
    const pts = [
      root(g.x * 0.62, g.y * 0.5),
      V(r2.x, y2, r2.y),
      V(r1.x, y1, r1.y),
      V(g.x * out, yG, g.y * out),
      V(g.x * (out + inn) * 0.5, 0, g.y * (out + inn) * 0.5),
      V(g.x * inn, 0, g.y * inn),
    ];
    pts[4]!.y = rest(pts[4]!.x, pts[4]!.z, pr * 0.92);
    pts[5]!.y = rest(pts[5]!.x, pts[5]!.z, pr * 0.88);
    wires.push(centreLine(pts, (u) => pr * (1.18 - 0.3 * u), { clear }));
  }

  // V-prongs over the points
  for (const end of [1, -1]) {
    const tTip = end > 0 ? 0 : 0.5;
    const r1 = o.at(tTip, s1, new THREE.Vector2());
    const r2 = o.at(tTip, s2, new THREE.Vector2());
    const apex = V(0, yG + spec.girdle * 0.4 + pr * 0.35, end * (hl + pr * 0.6));
    wires.push(
      centreLine(
        [
          root(0, end * 0.07),
          V(0, y2, r2.y),
          V(0, y1, r1.y),
          V(0, yG - spec.girdle - pr * 0.2, end * (hl + pr * 0.45)),
          apex,
        ],
        (u) => pr * (1.2 - 0.2 * u),
        { clear },
      ),
    );
    // the chevron folds back along both edges of the point
    const arm = 0.1 * (hl / 0.68);
    for (const side of [1, -1]) {
      const t = tTip + (side * end * arm) / o.perimeter;
      const q = o.at(t, 1, new THREE.Vector2());
      const qi = o.at(t, 1 - (pr * 0.6) / hw, new THREE.Vector2());
      const mid = o.at(
        tTip + (side * end * arm * 0.5) / o.perimeter,
        1 + (pr * 0.2) / hw,
        new THREE.Vector2(),
      );
      wires.push(
        centreLine(
          [
            apex,
            V(mid.x, rest(mid.x, mid.y, pr * 0.89), mid.y),
            V(
              (q.x + qi.x) / 2,
              rest((q.x + qi.x) / 2, (q.y + qi.y) / 2, pr * 0.78),
              (q.y + qi.y) / 2,
            ),
          ],
          (u) => pr * (1.0 - 0.22 * u),
          { clear, spacing: 0.02 },
        ),
      );
    }
  }
  // soldered to the band (or to the rope's strands), filleted where it meets it
  parts.head = strands
    ? { wires: [...wires, ...strands], blend: pr * 0.45 }
    : {
        wires,
        blend: pr * 0.45,
        band: {
          inner: BAND_INNER,
          thBase: b.thBase,
          thTop: b.thTop,
          hwBase: b.hwBase,
          hwTop: b.hwTop,
          n: PROFILE_N,
          reach: 0.9,
        },
      };
  return { hw, hl, pr };
}

/* ------------------------------------------------------------------------ */
/* designs                                                                   */
/* ------------------------------------------------------------------------ */

/** Vespérine — a heritage band: a row of milgrain along each edge */
function engraved(spec: SettingSpec, parts: Parts) {
  const b = PLAIN;
  parts.push(band(b));
  head(spec, b, parts);
  const reach = Math.PI * 0.64;
  const step = 0.031;
  for (const side of [1, -1]) {
    let phi = -reach;
    while (phi < reach) {
      const hw = hwAt(b, phi);
      const p = bandPoint(b, phi, side * hw * 0.84);
      parts.push(bead(p, 0.0135));
      // advance by arc length at this radius
      phi += step / p.length();
    }
  }
  return { round: [] as THREE.Matrix4[], marquise: [] as THREE.Matrix4[] };
}

/** Amaranthe — a spray of three marquise leaves at each shoulder */
function leaf(spec: SettingSpec, parts: Parts) {
  const b = SLIM;
  parts.push(band(b));
  const { hw } = head(spec, b, parts);
  const marquise: THREE.Matrix4[] = [];
  const len = 0.25;
  const base = Math.asin(Math.min(0.95, (hw + 0.07) / BAND_TOP));
  for (const s of [1, -1]) {
    const leaves: [number, number, number][] = [
      // [phi offset from base, axial offset, angle off the band line]
      [0.1, 0.07, 0.62],
      [0.1, -0.07, -0.62],
      [0.24, 0, 0],
    ];
    for (const [dphi, w, ang] of leaves) {
      const phi = s * (base + dphi);
      const surf = bandPoint(b, phi, 0);
      const up = V(Math.sin(phi), Math.cos(phi), 0);
      const t = V(Math.cos(phi), -Math.sin(phi), 0).multiplyScalar(s);
      const along = t
        .clone()
        .multiplyScalar(Math.cos(ang))
        .add(V(0, 0, Math.sin(ang)));
      const pos = surf
        .clone()
        .addScaledVector(up, 0.035)
        .add(V(0, 0, w))
        .addScaledVector(along, 0.02);
      const m = place(pos, up.clone().addScaledVector(t, 0.15), along, len);
      marquise.push(m);
      leafClaws(m, len, parts);
      post(pos.clone().addScaledVector(up, -0.03), b, 0.022, parts);
    }
  }
  return { round: [] as THREE.Matrix4[], marquise };
}

/** Ondine — small marquises laid along the band, each in a fine bezel */
function stations(spec: SettingSpec, parts: Parts) {
  const b = SLIM;
  parts.push(band(b));
  head(spec, b, parts);
  const marquise: THREE.Matrix4[] = [];
  const len = 0.2;
  const small = new Outline({ length: len, width: len * ACCENT_MARQUISE_RATIO });
  const v = new THREE.Vector2();
  for (const s of [1, -1]) {
    for (const a of [0.62, 0.9, 1.18]) {
      const phi = s * a;
      const up = V(Math.sin(phi), Math.cos(phi), 0);
      const t = V(Math.cos(phi), -Math.sin(phi), 0);
      const pos = bandPoint(b, phi, 0).addScaledVector(up, 0.012);
      const m = place(pos, up, t, len);
      marquise.push(m);
      const f = frameOf(m);
      for (const [sc, dy, r] of [
        [1.14, 0.006, 0.014],
        [0.92, -0.024, 0.012],
      ] as const) {
        const pts: THREE.Vector3[] = [];
        for (let k = 0; k < 28; k++) {
          small.at(k / 28, sc, v);
          pts.push(
            f.p
              .clone()
              .addScaledVector(f.x, v.x)
              .addScaledVector(f.z, v.y)
              .addScaledVector(f.y, dy),
          );
        }
        parts.push(sweep(pts, r, { closed: true, radial: 8, density: 260 }));
      }
    }
  }
  return { round: [] as THREE.Matrix4[], marquise };
}

/** Nocturne — a cluster of white melee at each shoulder of the black stone */
function cluster(spec: SettingSpec, parts: Parts) {
  const b = PLAIN;
  parts.push(band(b));
  const { hw } = head(spec, b, parts);
  const round: THREE.Matrix4[] = [];
  // the cluster begins where the head's gallery ends, and lies on the band
  const base = Math.asin(Math.min(0.95, (hw * 0.9) / BAND_TOP));
  // [angle past the head, axial offset, diameter]
  const stones: [number, number, number][] = [
    [0.09, 0.085, 0.15],
    [0.1, -0.08, 0.13],
    [0.22, 0.0, 0.12],
    [0.32, 0.065, 0.085],
    [0.33, -0.06, 0.075],
  ];
  for (const s of [1, -1]) {
    for (const [dphi, w, d] of stones) {
      const phi = s * (base + dphi);
      const radial = V(Math.sin(phi), Math.cos(phi), 0);
      // splayed a little outward, as a spray is
      const up = radial
        .clone()
        .add(V(0, 0, w * 2.2))
        .normalize();
      const seat = bandPoint(
        b,
        phi,
        THREE.MathUtils.clamp(w, -hwAt(b, phi) * 0.8, hwAt(b, phi) * 0.8),
      );
      const pos = seat.clone().addScaledVector(up, d * 0.42 + 0.012);
      const m = place(pos, up, V(Math.cos(phi), -Math.sin(phi), 0), d);
      round.push(m);
      meleeClaws(m, d, parts, d > 0.1 ? 4 : 3);
      // a short cup of gold under each stone, down into the band
      post(pos.clone().addScaledVector(up, -d * 0.3), b, d * 0.24, parts);
    }
  }
  return { round, marquise: [] as THREE.Matrix4[] };
}

/** L'Inconstante — a twisted vine, its strands set with melee where they crest */
function vine(spec: SettingSpec, parts: Parts) {
  parts.push(...twistedBand());
  // the head's claws root into the rope's crown, soldered to its strands
  const b: BandShape = { thBase: 0.066, thTop: 0.066, hwBase: 0.066, hwTop: 0.066 };
  const { hw } = head(spec, b, parts, strandsNearTop());
  const round: THREE.Matrix4[] = [];
  const d = 0.062;
  const clear = Math.asin(Math.min(0.95, (hw * 0.95) / BAND_TOP)) + 0.04;
  for (const strand of [0, Math.PI]) {
    let phi = clear;
    while (phi < 1.55) {
      for (const s of [1, -1]) {
        const f = s * phi;
        const k = VINE.turns * f + VINE.phase + strand;
        // only where this strand is the outer one
        if (Math.cos(k) < 0.25) continue;
        const r = VINE.rc + Math.cos(k) * VINE.e;
        const radial = V(Math.sin(f), Math.cos(f), 0);
        const c = radial
          .clone()
          .multiplyScalar(r)
          .add(V(0, 0, Math.sin(k) * VINE.e));
        const pos = c.addScaledVector(radial, VINE.rs * 0.62);
        round.push(place(pos, radial, V(Math.cos(f), -Math.sin(f), 0), d));
      }
      phi += (d * 1.25) / (VINE.rc + VINE.e);
    }
  }
  return { round, marquise: [] as THREE.Matrix4[] };
}

const DESIGNS: Record<Design, (s: SettingSpec, p: Parts) => Pick<Setting, "round" | "marquise">> = {
  engraved,
  leaf,
  stations,
  cluster,
  vine,
};

const cache = new Map<string, Setting>();

/** the head as plain tubes, one per wire: what shows until its casting arrives */
function tubes(wires: Wire[]) {
  const geos = wires
    .filter((w) => !w.context)
    .map((w) => {
      const n = w.radii.length;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < n; i++) pts.push(V(w.pts[i * 3]!, w.pts[i * 3 + 1]!, w.pts[i * 3 + 2]!));
      const R = (u: number) => {
        const f = u * (n - 1);
        const i = Math.min(n - 2, Math.floor(f));
        return w.radii[i]! + (w.radii[i + 1]! - w.radii[i]!) * (f - i);
      };
      return sweep(pts, R, {
        closed: w.closed,
        capStart: !w.closed,
        capEnd: !w.closed,
        radial: 12,
        density: 100,
      });
    });
  const g = mergeGeometries(geos, false);
  for (const p of geos) p.dispose();
  g.computeBoundingSphere();
  return g;
}

/** the ring's metalwork — band and head — plus its accents */
export function buildSetting(spec: SettingSpec): Setting {
  const key = [spec.design, spec.cut, spec.dims.length, spec.dims.width, spec.girdleY]
    .map((x) => (typeof x === "number" ? x.toFixed(4) : String(x)))
    .join(":");
  const hit = cache.get(key);
  if (hit) return hit;
  const parts: Parts = [];
  const accents = DESIGNS[spec.design](spec, parts);
  for (const p of parts) {
    for (const name of Object.keys(p.attributes)) {
      if (name !== "position" && name !== "normal") p.deleteAttribute(name);
    }
  }
  const metal = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  metal.computeBoundingSphere();
  const { wires, blend, band } = parts.head!;
  const setting: Setting = { metal, head: tubes(wires), wires, blend, band, ...accents };
  cache.set(key, setting);
  return setting;
}

/* ------------------------------------------------------------------------ */
/* casting the head, off the main thread                                     */
/* ------------------------------------------------------------------------ */

let pool: Worker[] | null = null;
let turn = 0;
let seq = 0;
const waiting = new Map<number, (c: Cast | null) => void>();
const jobsOf = new Map<Worker, Set<number>>();
const casts = new WeakMap<Setting, Promise<boolean>>();

function workers(): Worker[] {
  if (pool) return pool;
  pool = [];
  if (typeof Worker === "undefined") return pool;
  const n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1));
  for (let i = 0; i < n; i++) {
    try {
      const w = new Worker(new URL("./castWorker.ts", import.meta.url), { type: "module" });
      const jobs = new Set<number>();
      jobsOf.set(w, jobs);
      w.onmessage = (e: MessageEvent<Cast & { id: number }>) => {
        jobs.delete(e.data.id);
        const done = waiting.get(e.data.id);
        waiting.delete(e.data.id);
        done?.(e.data);
      };
      // a worker that fails leaves its rings with their tubes
      w.onerror = () => {
        for (const id of jobs) {
          waiting.get(id)?.(null);
          waiting.delete(id);
        }
        jobs.clear();
      };
      pool.push(w);
    } catch {
      // no module workers here: the tubes stay
    }
  }
  return pool;
}

/**
 * Casts the setting's head in a worker and, when it arrives, puts it in
 * `setting.head` in place of the tubes. Resolves true once it has.
 */
export function castHead(setting: Setting): Promise<boolean> {
  let p = casts.get(setting);
  if (p) return p;
  p = new Promise<boolean>((resolve) => {
    const ws = workers();
    if (!ws.length) return resolve(false);
    const w = ws[turn++ % ws.length]!;
    const id = ++seq;
    jobsOf.get(w)!.add(id);
    waiting.set(id, (c) => {
      if (!c) return resolve(false);
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(c.pos, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(c.nrm, 3));
      g.setIndex(new THREE.BufferAttribute(c.idx, 1));
      g.computeBoundingSphere();
      const old = setting.head;
      setting.head = g;
      // the tubes may still be bound for a frame or two
      setTimeout(() => old.dispose(), 2000);
      resolve(true);
    });
    w.postMessage({
      id,
      wires: setting.wires,
      cell: CAST_CELL,
      blend: setting.blend,
      band: setting.band,
    });
  });
  casts.set(setting, p);
  return p;
}
