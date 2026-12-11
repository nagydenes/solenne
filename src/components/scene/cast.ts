/**
 * Casting: many wires become one surface.
 *
 * A head built from separate tubes shows every place two of them cross as a
 * hard seam — the look of plastic tubing, not of metal. A jeweller's head is
 * cast or soldered: where a claw meets a rail the metal runs together in a
 * small fillet. So the head is made the way a casting is: as one solid — the
 * distance to the nearest wire, with a smooth union where wires meet — and
 * its surface is then meshed (surface nets), every vertex projected back
 * onto the exact surface and lit by the field's own gradient, so polished
 * metal reflects it without facets.
 *
 * A wire is a quadratic B-spline through its points (tangent-continuous, so a
 * bend has no creases) with a radius that varies along it.
 *
 * Plain data in, plain arrays out, no three.js: this runs in a worker.
 */

/**
 * Points as x, y, z, x, y, z, …; one radius per point. A `context` wire is
 * not part of the casting: metal is filleted onto it, but its own surface is
 * left out (it is drawn already, as part of the band).
 */
export type Wire = { pts: number[]; radii: number[]; closed: boolean; context?: boolean };

/**
 * The band as context: the head's claws are filleted onto it. Ring space,
 * band around the z axis, top at +y; a superellipse profile of half-thickness
 * th and half-width hw, both swelling toward the top.
 */
export type BandContext = {
  inner: number;
  thBase: number;
  thTop: number;
  hwBase: number;
  hwTop: number;
  /** superellipse exponent */
  n: number;
  /** how far either side of the top (radians) the claws may meet it */
  reach: number;
};

export type Cast = { pos: Float32Array; nrm: Float32Array; idx: Uint32Array };

/** per piece: A, B, C (control points), rA, rB, rC, wire index */
const STRIDE = 13;
/** a block of the grid is BS³ cells and owns one list of nearby pieces */
const BS = 4;

function piecesOf(wires: Wire[]) {
  const out: number[] = [];
  wires.forEach((w, e) => {
    const p = w.pts;
    const r = w.radii;
    const n = r.length;
    // point i, or the midpoint of i and j
    const P = (i: number) => [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
    const M = (i: number, j: number) => [
      (p[i * 3]! + p[j * 3]!) / 2,
      (p[i * 3 + 1]! + p[j * 3 + 1]!) / 2,
      (p[i * 3 + 2]! + p[j * 3 + 2]!) / 2,
    ];
    const push = (a: number[], b: number[], c: number[], ra: number, rb: number, rc: number) =>
      out.push(...a, ...b, ...c, ra, rb, rc, e);
    if (w.closed) {
      for (let i = 0; i < n; i++) {
        const a = (i - 1 + n) % n;
        const c = (i + 1) % n;
        push(M(a, i), P(i), M(i, c), (r[a]! + r[i]!) / 2, r[i]!, (r[i]! + r[c]!) / 2);
      }
      return;
    }
    // open: straight halves at the ends, so the spline starts and ends on its points
    const m0 = M(0, 1);
    const r0 = (r[0]! + r[1]!) / 2;
    const s0 = P(0).map((v, j) => (v + m0[j]!) / 2);
    push(P(0), s0, m0, r[0]!, (r[0]! + r0) / 2, r0);
    for (let i = 1; i < n - 1; i++) {
      push(M(i - 1, i), P(i), M(i, i + 1), (r[i - 1]! + r[i]!) / 2, r[i]!, (r[i]! + r[i + 1]!) / 2);
    }
    const m1 = M(n - 2, n - 1);
    const r1 = (r[n - 2]! + r[n - 1]!) / 2;
    const s1 = P(n - 1).map((v, j) => (v + m1[j]!) / 2);
    push(m1, s1, P(n - 1), r1, (r1 + r[n - 1]!) / 2, r[n - 1]!);
  });
  return Float64Array.from(out);
}

/** parameter of the closest point, left by `bez` */
let bt = 0;

/**
 * Distance from p to the quadratic Bézier A-B-C: the closest point is a root
 * of a cubic, solved in closed form (Cardano / trigonometric).
 */
function bez(P: Float64Array, o: number, px: number, py: number, pz: number) {
  const ax = P[o]!,
    ay = P[o + 1]!,
    az = P[o + 2]!;
  const a0 = P[o + 3]! - ax,
    a1 = P[o + 4]! - ay,
    a2 = P[o + 5]! - az;
  const b0 = ax - 2 * P[o + 3]! + P[o + 6]!;
  const b1 = ay - 2 * P[o + 4]! + P[o + 7]!;
  const b2 = az - 2 * P[o + 5]! + P[o + 8]!;
  const d0 = ax - px,
    d1 = ay - py,
    d2 = az - pz;
  const bb = b0 * b0 + b1 * b1 + b2 * b2;
  if (bb < 1e-14) {
    // a straight piece: A→C
    const s0 = 2 * a0,
      s1 = 2 * a1,
      s2 = 2 * a2;
    const ss = s0 * s0 + s1 * s1 + s2 * s2;
    let t = ss > 0 ? -(d0 * s0 + d1 * s1 + d2 * s2) / ss : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    bt = t;
    const x = d0 + s0 * t,
      y = d1 + s1 * t,
      z = d2 + s2 * t;
    return Math.sqrt(x * x + y * y + z * z);
  }
  const kk = 1 / bb;
  const kx = kk * (a0 * b0 + a1 * b1 + a2 * b2);
  const ky = (kk * (2 * (a0 * a0 + a1 * a1 + a2 * a2) + (d0 * b0 + d1 * b1 + d2 * b2))) / 3;
  const kz = kk * (d0 * a0 + d1 * a1 + d2 * a2);
  const p = ky - kx * kx;
  const q = kx * (2 * kx * kx - 3 * ky) + kz;
  const h = q * q + 4 * p * p * p;
  const c0 = 2 * a0,
    c1 = 2 * a1,
    c2 = 2 * a2;
  const dist2 = (t: number) => {
    const x = d0 + (c0 + b0 * t) * t;
    const y = d1 + (c1 + b1 * t) * t;
    const z = d2 + (c2 + b2 * t) * t;
    return x * x + y * y + z * z;
  };
  if (h >= 0) {
    const s = Math.sqrt(h);
    let t = Math.cbrt((s - q) / 2) + Math.cbrt((-s - q) / 2) - kx;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    bt = t;
    return Math.sqrt(dist2(t));
  }
  const z = Math.sqrt(-p);
  let c = q / (p * z * 2);
  c = c < -1 ? -1 : c > 1 ? 1 : c;
  const v = Math.acos(c) / 3;
  const m = Math.cos(v);
  const n = Math.sin(v) * 1.732050808;
  let t1 = (m + m) * z - kx;
  let t2 = (-n - m) * z - kx;
  t1 = t1 < 0 ? 0 : t1 > 1 ? 1 : t1;
  t2 = t2 < 0 ? 0 : t2 > 1 ? 1 : t2;
  const e1 = dist2(t1);
  const e2 = dist2(t2);
  if (e1 <= e2) {
    bt = t1;
    return Math.sqrt(e1);
  }
  bt = t2;
  return Math.sqrt(e2);
}

/**
 * One surface from the wires. `cell` is the grid spacing; `blend` the size of
 * the fillet where two wires meet.
 */
export function cast(wires: Wire[], o: { cell: number; blend: number; band?: BandContext | undefined }): Cast {
  const P = piecesOf(wires);
  const ctxWire = wires.map((w) => !!w.context);
  const band = o.band;
  const np = P.length / STRIDE;
  const h = o.cell;
  const k = o.blend;
  // a block's voxels lie within `half` of its centre
  const half = (Math.sqrt(3) * (BS - 1) * h) / 2;
  const halfSub = (Math.sqrt(3) * h) / 2;
  // only values this close to the surface matter; beyond, "outside" will do
  const CLAMP = Math.max(k + 3 * h, half + 3 * h);
  const margin = CLAMP + h;

  // bounding spheres of the pieces, for a cheap reject
  const sph = new Float64Array(np * 4);
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (let i = 0; i < np; i++) {
    const b = i * STRIDE;
    const cx = (P[b]! + P[b + 3]! + P[b + 6]!) / 3;
    const cy = (P[b + 1]! + P[b + 4]! + P[b + 7]!) / 3;
    const cz = (P[b + 2]! + P[b + 5]! + P[b + 8]!) / 3;
    let rr = 0;
    for (let j = 0; j < 9; j += 3) {
      rr = Math.max(rr, Math.hypot(P[b + j]! - cx, P[b + j + 1]! - cy, P[b + j + 2]! - cz));
    }
    const rmax = Math.max(P[b + 9]!, P[b + 10]!, P[b + 11]!);
    sph[i * 4] = cx;
    sph[i * 4 + 1] = cy;
    sph[i * 4 + 2] = cz;
    sph[i * 4 + 3] = rr + rmax;
    minX = Math.min(minX, cx - rr - rmax);
    minY = Math.min(minY, cy - rr - rmax);
    minZ = Math.min(minZ, cz - rr - rmax);
    maxX = Math.max(maxX, cx + rr + rmax);
    maxY = Math.max(maxY, cy + rr + rmax);
    maxZ = Math.max(maxZ, cz + rr + rmax);
  }
  const pad = margin + 2 * h;
  const ox = minX - pad,
    oy = minY - pad,
    oz = minZ - pad;
  const bx = Math.ceil((maxX + pad - ox) / h / BS) + 1;
  const by = Math.ceil((maxY + pad - oy) / h / BS) + 1;
  const bz = Math.ceil((maxZ + pad - oz) / h / BS) + 1;
  const nx = bx * BS,
    ny = by * BS,
    nz = bz * BS;
  const bsz = BS * h;

  // which pieces each block must consider (pushed in wire order)
  const lists: (number[] | undefined)[] = new Array(bx * by * bz);
  // and how near the nearest of them can come to the block's centre
  const nearest = new Float32Array(bx * by * bz).fill(Infinity);
  for (let i = 0; i < np; i++) {
    const R = sph[i * 4 + 3]! + margin;
    const cx = sph[i * 4]!,
      cy = sph[i * 4 + 1]!,
      cz = sph[i * 4 + 2]!;
    const x0 = Math.max(0, Math.floor((cx - R - ox) / bsz));
    const x1 = Math.min(bx - 1, Math.floor((cx + R - ox) / bsz));
    const y0 = Math.max(0, Math.floor((cy - R - oy) / bsz));
    const y1 = Math.min(by - 1, Math.floor((cy + R - oy) / bsz));
    const z0 = Math.max(0, Math.floor((cz - R - oz) / bsz));
    const z1 = Math.min(bz - 1, Math.floor((cz + R - oz) / bsz));
    const R2 = R * R;
    for (let z = z0; z <= z1; z++) {
      const lo = oz + z * bsz;
      const dz = cz < lo ? lo - cz : cz > lo + bsz ? cz - lo - bsz : 0;
      for (let y = y0; y <= y1; y++) {
        const lo = oy + y * bsz;
        const dy = cy < lo ? lo - cy : cy > lo + bsz ? cy - lo - bsz : 0;
        for (let x = x0; x <= x1; x++) {
          const lo = ox + x * bsz;
          const dx = cx < lo ? lo - cx : cx > lo + bsz ? cx - lo - bsz : 0;
          if (dx * dx + dy * dy + dz * dz > R2) continue;
          const id = (z * by + y) * bx + x;
          (lists[id] ??= []).push(i);
          const lb =
            Math.hypot(lo + bsz / 2 - cx, oy + (y + 0.5) * bsz - cy, oz + (z + 0.5) * bsz - cz) -
            sph[i * 4 + 3]!;
          if (lb < nearest[id]!) nearest[id] = lb;
        }
      }
    }
  }

  // the band, as context: distance (first order) to its superellipse
  // profile, gradient left in bgx, bgy, bgz
  let bgx = 0,
    bgy = 0,
    bgz = 0;
  const bandAt = (x: number, y: number, z: number) => {
    if (!band) return CLAMP;
    const phi = Math.atan2(x, y);
    if (Math.abs(phi) > band.reach) return CLAMP;
    const rho = Math.hypot(x, y);
    const sw = Math.pow((1 + Math.cos(phi)) / 2, 2.2);
    const th = band.thBase + (band.thTop - band.thBase) * sw;
    const hw = band.hwBase + (band.hwTop - band.hwBase) * sw;
    const u = rho - (band.inner + th);
    const au = Math.abs(u) / th,
      aw = Math.abs(z) / hw;
    const n = band.n;
    const S = Math.pow(au, n) + Math.pow(aw, n);
    if (S < 1e-9) {
      bgx = x / rho;
      bgy = y / rho;
      bgz = 0;
      return -Math.min(th, hw);
    }
    const Sn = Math.pow(S, 1 / n);
    const c = Sn / S;
    const du = (c * Math.pow(au, n - 1) * Math.sign(u)) / th;
    const dw = (c * Math.pow(aw, n - 1) * Math.sign(z)) / hw;
    const g = Math.hypot(du, dw);
    bgx = ((du / g) * x) / rho;
    bgy = ((du / g) * y) / rho;
    bgz = dw / g;
    return Math.min(CLAMP, (Sn - 1) / g);
  };

  // the field: per wire the nearest piece, wires joined by a smooth union;
  // with `grad`, its gradient too (left in gx, gy, gz). Also left: the
  // nearest cast wire (km) and the nearest context (cm), to tell the
  // casting's own surface from the context's.
  let gx = 0,
    gy = 0,
    gz = 0,
    km = CLAMP,
    cm = CLAMP;
  const evalList = (list: number[], x: number, y: number, z: number, grad = false) => {
    let res = CLAMP;
    let rx = 0,
      ry = 0,
      rz = 0;
    let cur = -1;
    let emin = CLAMP;
    let best = -1;
    let bestT = 0;
    km = CLAMP;
    cm = CLAMP;
    // fold one element's value into the result (polynomial smooth min)
    const foldValue = (v: number, ex: number, ey: number, ez: number) => {
      const d = Math.abs(res - v);
      if (d >= k) {
        if (v < res) {
          res = v;
          rx = ex;
          ry = ey;
          rz = ez;
        }
        return;
      }
      const w = (k - d) / k;
      // weights of the smaller and the larger: 1 − w/2 and w/2
      const ws = 1 - w / 2,
        wl = w / 2;
      if (v < res) {
        rx = ws * ex + wl * rx;
        ry = ws * ey + wl * ry;
        rz = ws * ez + wl * rz;
        res = v - w * w * k * 0.25;
      } else {
        rx = ws * rx + wl * ex;
        ry = ws * ry + wl * ey;
        rz = ws * rz + wl * ez;
        res = res - w * w * k * 0.25;
      }
    };
    const fold = () => {
      if (best < 0) return;
      if (ctxWire[cur]) cm = Math.min(cm, emin);
      else km = Math.min(km, emin);
      let ex = 0,
        ey = 0,
        ez = 0;
      if (grad) {
        // ∇(|p − c(t)| − r(t)): away from the curve, less the taper's lean
        const o = best * STRIDE;
        const t = bestT;
        const a0 = P[o + 3]! - P[o]!,
          a1 = P[o + 4]! - P[o + 1]!,
          a2 = P[o + 5]! - P[o + 2]!;
        const b0 = P[o]! - 2 * P[o + 3]! + P[o + 6]!;
        const b1 = P[o + 1]! - 2 * P[o + 4]! + P[o + 7]!;
        const b2 = P[o + 2]! - 2 * P[o + 5]! + P[o + 8]!;
        const dx = x - (P[o]! + (2 * a0 + b0 * t) * t);
        const dy = y - (P[o + 1]! + (2 * a1 + b1 * t) * t);
        const dz = z - (P[o + 2]! + (2 * a2 + b2 * t) * t);
        const dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        const t0 = 2 * a0 + 2 * b0 * t,
          t1 = 2 * a1 + 2 * b1 * t,
          t2 = 2 * a2 + 2 * b2 * t;
        const tt = t0 * t0 + t1 * t1 + t2 * t2;
        const drdt = 2 * ((1 - t) * (P[o + 10]! - P[o + 9]!) + t * (P[o + 11]! - P[o + 10]!));
        const lean = tt > 1e-12 ? drdt / tt : 0;
        ex = dx / dl - lean * t0;
        ey = dy / dl - lean * t1;
        ez = dz / dl - lean * t2;
      }
      foldValue(emin, ex, ey, ez);
    };
    if (band) {
      const v = bandAt(x, y, z);
      if (v < CLAMP) {
        cm = v;
        foldValue(v, bgx, bgy, bgz);
      }
    }
    for (let j = 0; j < list.length; j++) {
      const i = list[j]!;
      const b = i * STRIDE;
      const e = P[b + 12]!;
      if (e !== cur) {
        fold();
        cur = e;
        emin = CLAMP;
        best = -1;
      }
      // reject on the bounding sphere: can't beat what we have
      const B = Math.min(emin, res + k) + sph[i * 4 + 3]!;
      if (B <= 0) continue;
      const sx = x - sph[i * 4]!,
        sy = y - sph[i * 4 + 1]!,
        sz = z - sph[i * 4 + 2]!;
      if (sx * sx + sy * sy + sz * sz >= B * B) continue;
      const dist = bez(P, b, x, y, z);
      const t = bt;
      const u = 1 - t;
      const d = dist - (u * u * P[b + 9]! + 2 * u * t * P[b + 10]! + t * t * P[b + 11]!);
      if (d < emin) {
        emin = d;
        best = i;
        bestT = t;
      }
    }
    fold();
    gx = rx;
    gy = ry;
    gz = rz;
    return res;
  };
  const evalAt = (x: number, y: number, z: number) => {
    const ix = Math.floor((x - ox) / bsz),
      iy = Math.floor((y - oy) / bsz),
      iz = Math.floor((z - oz) / bsz);
    gx = gy = gz = 0;
    km = cm = CLAMP;
    if (ix < 0 || iy < 0 || iz < 0 || ix >= bx || iy >= by || iz >= bz) return CLAMP;
    const list = lists[(iz * by + iy) * bx + ix];
    return list ? evalList(list, x, y, z, true) : CLAMP;
  };

  // The field is 1-Lipschitz, so a block whose centre is far enough outside
  // (or inside) is all outside (or inside): only the blocks the surface may
  // pass through are evaluated voxel by voxel.
  const N = nx * ny * nz;
  const F = new Float32Array(N).fill(CLAMP);
  const near: number[] = [];
  const c0 = ((BS - 1) / 2) * h;
  for (let zb = 0; zb < bz; zb++)
    for (let yb = 0; yb < by; yb++)
      for (let xb = 0; xb < bx; xb++) {
        const bid = (zb * by + yb) * bx + xb;
        const list = lists[bid];
        if (!list) continue;
        // nothing can come near enough: all outside, without looking closer
        // (a smooth union is at most k/4 below the plain minimum)
        if (nearest[bid]! - k / 4 - half > 2 * h) continue;
        const x0 = ox + xb * BS * h,
          y0 = oy + yb * BS * h,
          z0 = oz + zb * BS * h;
        const fc = evalList(list, x0 + c0, y0 + c0, z0 + c0);
        if (fc - half > 2 * h) continue;
        const solid = fc + half < -2 * h;
        if (!solid) near.push(xb, yb, zb);
        // the same again for each 2×2×2 corner of the block: away from the
        // surface only the sign matters (vertices are projected later), so
        // a sub-block well clear of it takes its centre's value
        for (let qz = 0; qz < BS; qz += 2)
          for (let qy = 0; qy < BS; qy += 2)
            for (let qx = 0; qx < BS; qx += 2) {
              const fs = solid
                ? -CLAMP
                : evalList(list, x0 + (qx + 0.5) * h, y0 + (qy + 0.5) * h, z0 + (qz + 0.5) * h);
              const exact = !solid && Math.abs(fs) <= halfSub + 1.5 * h;
              for (let lz = qz; lz < qz + 2; lz++) {
                const z = z0 + lz * h;
                for (let ly = qy; ly < qy + 2; ly++) {
                  const y = y0 + ly * h;
                  let id = ((zb * BS + lz) * ny + yb * BS + ly) * nx + xb * BS + qx;
                  for (let lx = qx; lx < qx + 2; lx++, id++) {
                    F[id] = exact ? evalList(list, x0 + lx * h, y, z) : fs;
                  }
                }
              }
            }
      }

  // surface nets: one vertex per cell the surface passes through
  const vid = new Int32Array(N).fill(-1);
  const pos: number[] = [];
  const sx = 1,
    sy = nx,
    sz = nx * ny;
  const corner = [0, sx, sy, sx + sy, sz, sz + sx, sz + sy, sz + sx + sy];
  const cx = [0, 1, 0, 1, 0, 1, 0, 1];
  const cy = [0, 0, 1, 1, 0, 0, 1, 1];
  const cz = [0, 0, 0, 0, 1, 1, 1, 1];
  const edges = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
  const v = new Float32Array(8);
  const quads: number[] = [];
  // every cell (and grid edge) that meets the surface starts in a near block
  const eachNear = (fn: (ix: number, iy: number, iz: number, id: number) => void) => {
    for (let j = 0; j < near.length; j += 3) {
      const ix0 = near[j]! * BS,
        iy0 = near[j + 1]! * BS,
        iz0 = near[j + 2]! * BS;
      for (let iz = iz0; iz < iz0 + BS; iz++)
        for (let iy = iy0; iy < iy0 + BS; iy++)
          for (let ix = ix0; ix < ix0 + BS; ix++) fn(ix, iy, iz, (iz * ny + iy) * nx + ix);
    }
  };
  eachNear((ix, iy, iz, id) => {
    if (ix >= nx - 1 || iy >= ny - 1 || iz >= nz - 1) return;
    let inside = 0;
    for (let c = 0; c < 8; c++) {
      v[c] = F[id + corner[c]!]!;
      if (v[c]! < 0) inside++;
    }
    if (inside === 0 || inside === 8) return;
    let px = 0,
      py = 0,
      pz = 0,
      cnt = 0;
    for (let j = 0; j < 24; j += 2) {
      const a = edges[j]!,
        b = edges[j + 1]!;
      const va = v[a]!,
        vb = v[b]!;
      if (va < 0 === vb < 0) continue;
      const t = va / (va - vb);
      px += cx[a]! + (cx[b]! - cx[a]!) * t;
      py += cy[a]! + (cy[b]! - cy[a]!) * t;
      pz += cz[a]! + (cz[b]! - cz[a]!) * t;
      cnt++;
    }
    vid[id] = pos.length / 3;
    pos.push(ox + (ix + px / cnt) * h, oy + (iy + py / cnt) * h, oz + (iz + pz / cnt) * h);
  });
  // quads around every grid edge the surface crosses
  eachNear((ix, iy, iz, id) => {
    if (ix < 1 || iy < 1 || iz < 1 || ix >= nx - 1 || iy >= ny - 1 || iz >= nz - 1) return;
    const in0 = F[id]! < 0;
    // x edge: the four cells sharing it differ in y and z
    if (in0 !== F[id + sx]! < 0)
      quads.push(vid[id]!, vid[id - sy]!, vid[id - sy - sz]!, vid[id - sz]!);
    if (in0 !== F[id + sy]! < 0)
      quads.push(vid[id]!, vid[id - sz]!, vid[id - sz - sx]!, vid[id - sx]!);
    if (in0 !== F[id + sz]! < 0)
      quads.push(vid[id]!, vid[id - sx]!, vid[id - sx - sy]!, vid[id - sy]!);
  });

  // onto the true surface (Newton along the field's gradient), and its
  // normal from that gradient
  const nv = pos.length / 3;
  const P3 = new Float32Array(pos);
  const N3 = new Float32Array(nv * 3);
  // 1: on the context only (not ours to draw); 2: never reached the surface
  const drop = new Uint8Array(nv);
  for (let i = 0; i < nv; i++) {
    let x = P3[i * 3]!,
      y = P3[i * 3 + 1]!,
      z = P3[i * 3 + 2]!;
    for (let it = 0; it < 2; it++) {
      const f = evalAt(x, y, z);
      const g2 = gx * gx + gy * gy + gz * gz;
      drop[i] = Math.abs(f) > h || g2 < 1e-12 ? 2 : km - cm >= k * 0.98 ? 1 : 0;
      if (g2 < 1e-12) break;
      const gl = Math.sqrt(g2);
      N3[i * 3] = gx / gl;
      N3[i * 3 + 1] = gy / gl;
      N3[i * 3 + 2] = gz / gl;
      let s = f / g2;
      // never more than a cell
      if (Math.abs(s) * gl > h) s = (Math.sign(s) * h) / gl;
      x -= s * gx;
      y -= s * gy;
      z -= s * gz;
      if (Math.abs(f) < 1e-6) break;
    }
    P3[i * 3] = x;
    P3[i * 3 + 1] = y;
    P3[i * 3 + 2] = z;
  }

  // two triangles per quad, wound to face out, split along the short diagonal
  const nq = quads.length / 4;
  const idx = new Uint32Array(nq * 6);
  const tri = (a: number, b: number, c: number) => {
    const da = drop[a]!,
      db = drop[b]!,
      dc = drop[c]!;
    if (da === 2 || db === 2 || dc === 2 || (da && db && dc)) return;
    idx[w++] = a;
    idx[w++] = b;
    idx[w++] = c;
  };
  let w = 0;
  for (let q = 0; q < nq; q++) {
    let a = quads[q * 4]!,
      b = quads[q * 4 + 1]!,
      c = quads[q * 4 + 2]!,
      d = quads[q * 4 + 3]!;
    // a cell never visited: only where the context's region was cut off
    if (a < 0 || b < 0 || c < 0 || d < 0) continue;
    const ux = P3[b * 3]! - P3[a * 3]!,
      uy = P3[b * 3 + 1]! - P3[a * 3 + 1]!,
      uz = P3[b * 3 + 2]! - P3[a * 3 + 2]!;
    const vx = P3[c * 3]! - P3[a * 3]!,
      vy = P3[c * 3 + 1]! - P3[a * 3 + 1]!,
      vz = P3[c * 3 + 2]! - P3[a * 3 + 2]!;
    const out =
      (uy * vz - uz * vy) * (N3[a * 3]! + N3[b * 3]! + N3[c * 3]!) +
      (uz * vx - ux * vz) * (N3[a * 3 + 1]! + N3[b * 3 + 1]! + N3[c * 3 + 1]!) +
      (ux * vy - uy * vx) * (N3[a * 3 + 2]! + N3[b * 3 + 2]! + N3[c * 3 + 2]!);
    if (out < 0) [b, d] = [d, b];
    const d2 = (i: number, j: number) =>
      (P3[i * 3]! - P3[j * 3]!) ** 2 +
      (P3[i * 3 + 1]! - P3[j * 3 + 1]!) ** 2 +
      (P3[i * 3 + 2]! - P3[j * 3 + 2]!) ** 2;
    if (d2(a, c) <= d2(b, d)) {
      tri(a, b, c);
      tri(a, c, d);
    } else {
      tri(a, b, d);
      tri(b, c, d);
    }
  }

  return { pos: P3, nrm: N3, idx: idx.slice(0, w) };
}
