// Allocation-light geometry helpers shared by the nav baker, the layout validator
// and (later) the AI. Pure TypeScript.
import type { BoxCollider, Collider, CylCollider, Vec3 } from './layout-types';

/** Row-major 3x3 rotation for R = Ry(yaw) * Rx(pitch). */
export function boxRotation(yaw: number, pitch: number, out = new Float64Array(9)): Float64Array {
  const ca = Math.cos(yaw), sa = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  out[0] = ca; out[1] = sa * sp; out[2] = sa * cp;
  out[3] = 0;  out[4] = cp;      out[5] = -sp;
  out[6] = -sa; out[7] = ca * sp; out[8] = ca * cp;
  return out;
}

/** Quaternion (x,y,z,w) for the same rotation, for three.js / rapier. */
export function boxQuaternion(yaw: number, pitch: number): { x: number; y: number; z: number; w: number } {
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2);
  const cx = Math.cos(pitch / 2), sx = Math.sin(pitch / 2);
  // q = qY * qX
  return { x: cy * sx, y: sy * cx, z: -sy * sx, w: cy * cx };
}

export interface Aabb { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }

export function colliderAabb(c: Collider): Aabb {
  if (c.kind === 'cyl') {
    return { minX: c.c.x - c.r, maxX: c.c.x + c.r, minY: c.c.y - c.hh, maxY: c.c.y + c.hh, minZ: c.c.z - c.r, maxZ: c.c.z + c.r };
  }
  const m = boxRotation(c.yaw, c.pitch);
  const ex = Math.abs(m[0]) * c.h.x + Math.abs(m[1]) * c.h.y + Math.abs(m[2]) * c.h.z;
  const ey = Math.abs(m[3]) * c.h.x + Math.abs(m[4]) * c.h.y + Math.abs(m[5]) * c.h.z;
  const ez = Math.abs(m[6]) * c.h.x + Math.abs(m[7]) * c.h.y + Math.abs(m[8]) * c.h.z;
  return { minX: c.c.x - ex, maxX: c.c.x + ex, minY: c.c.y - ey, maxY: c.c.y + ey, minZ: c.c.z - ez, maxZ: c.c.z + ez };
}

/** True if the collider's vertical span blocks a standing agent at ground level. */
export function blocksGround(c: Collider, stepHeight = 0.35, agentHeight = 1.7): boolean {
  if (c.ramp) return false;
  const a = colliderAabb(c);
  return a.minY < agentHeight && a.maxY > stepHeight;
}

/** 2D footprint containment with inflation (boxes with pitch 0 or near-0, and cylinders). */
export function footprintContains(c: Collider, x: number, z: number, inflate: number): boolean {
  if (c.kind === 'cyl') {
    const dx = x - c.c.x, dz = z - c.c.z, r = c.r + inflate;
    return dx * dx + dz * dz <= r * r;
  }
  const ca = Math.cos(c.yaw), sa = Math.sin(c.yaw);
  const dx = x - c.c.x, dz = z - c.c.z;
  const lx = ca * dx - sa * dz;
  const lz = sa * dx + ca * dz;
  // Horizontal half extent along local Z shrinks with pitch.
  const hz = c.h.z * Math.abs(Math.cos(c.pitch)) + c.h.y * Math.abs(Math.sin(c.pitch));
  return Math.abs(lx) <= c.h.x + inflate && Math.abs(lz) <= hz + inflate;
}

/** Footprint polygon (4 corners) of a box, or null for a cylinder. */
export function footprintCorners(c: BoxCollider): [number, number][] {
  const ca = Math.cos(c.yaw), sa = Math.sin(c.yaw);
  const hz = c.h.z * Math.abs(Math.cos(c.pitch)) + c.h.y * Math.abs(Math.sin(c.pitch));
  const pts: [number, number][] = [];
  const sx = [-1, 1, 1, -1], sz = [-1, -1, 1, 1];
  for (let i = 0; i < 4; i++) {
    const lx = sx[i] * c.h.x, lz = sz[i] * hz;
    // world = Ry(yaw) * local  → x = ca*lx + sa*lz, z = -sa*lx + ca*lz
    pts.push([c.c.x + ca * lx + sa * lz, c.c.z - sa * lx + ca * lz]);
  }
  return pts;
}

function segSegDist(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): number {
  if (segIntersect(ax, az, bx, bz, cx, cz, dx, dz)) return 0;
  return Math.min(
    pointSegDist(ax, az, cx, cz, dx, dz), pointSegDist(bx, bz, cx, cz, dx, dz),
    pointSegDist(cx, cz, ax, az, bx, bz), pointSegDist(dx, dz, ax, az, bx, bz),
  );
}

function segIntersect(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): boolean {
  const d1 = cross(cx, cz, dx, dz, ax, az), d2 = cross(cx, cz, dx, dz, bx, bz);
  const d3 = cross(ax, az, bx, bz, cx, cz), d4 = cross(ax, az, bx, bz, dx, dz);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}
function cross(ax: number, az: number, bx: number, bz: number, px: number, pz: number): number {
  return (bx - ax) * (pz - az) - (bz - az) * (px - ax);
}

export function pointSegDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax, vz = bz - az;
  const l2 = vx * vx + vz * vz;
  let t = l2 > 0 ? ((px - ax) * vx + (pz - az) * vz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = ax + vx * t - px, qz = az + vz * t - pz;
  return Math.sqrt(qx * qx + qz * qz);
}

function pointInPoly(px: number, pz: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Minimum 2D distance between two footprints (0 if they touch/overlap). */
export function footprintDistance(a: Collider, b: Collider): number {
  if (a.kind === 'cyl' && b.kind === 'cyl') {
    return Math.max(0, Math.hypot(a.c.x - b.c.x, a.c.z - b.c.z) - a.r - b.r);
  }
  if (a.kind === 'cyl' || b.kind === 'cyl') {
    const cyl = (a.kind === 'cyl' ? a : b) as CylCollider;
    const box = (a.kind === 'cyl' ? b : a) as BoxCollider;
    const poly = footprintCorners(box);
    if (pointInPoly(cyl.c.x, cyl.c.z, poly)) return 0;
    let d = Infinity;
    for (let i = 0; i < 4; i++) {
      const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % 4];
      d = Math.min(d, pointSegDist(cyl.c.x, cyl.c.z, ax, az, bx, bz));
    }
    return Math.max(0, d - cyl.r);
  }
  const pa = footprintCorners(a), pb = footprintCorners(b);
  if (pointInPoly(pa[0][0], pa[0][1], pb) || pointInPoly(pb[0][0], pb[0][1], pa)) return 0;
  let d = Infinity;
  for (let i = 0; i < 4; i++) {
    const [ax, az] = pa[i], [bx, bz] = pa[(i + 1) % 4];
    for (let j = 0; j < 4; j++) {
      const [cx, cz] = pb[j], [dx, dz] = pb[(j + 1) % 4];
      d = Math.min(d, segSegDist(ax, az, bx, bz, cx, cz, dx, dz));
    }
  }
  return d;
}

/** 2D distance from a point to a footprint (0 inside). */
export function pointFootprintDistance(c: Collider, x: number, z: number): number {
  if (c.kind === 'cyl') return Math.max(0, Math.hypot(x - c.c.x, z - c.c.z) - c.r);
  const ca = Math.cos(c.yaw), sa = Math.sin(c.yaw);
  const dx = x - c.c.x, dz = z - c.c.z;
  const lx = Math.abs(ca * dx - sa * dz);
  const lz = Math.abs(sa * dx + ca * dz);
  const hz = c.h.z * Math.abs(Math.cos(c.pitch)) + c.h.y * Math.abs(Math.sin(c.pitch));
  const ox = Math.max(0, lx - c.h.x), oz = Math.max(0, lz - hz);
  return Math.sqrt(ox * ox + oz * oz);
}

/**
 * Prepared occluder for repeated ray tests (sightline analysis, AI line of sight).
 * Precomputes the rotation so the hot loop does no allocation.
 */
export interface Occluder {
  kind: 0 | 1; // 0 box, 1 cylinder
  cx: number; cy: number; cz: number;
  hx: number; hy: number; hz: number; r: number;
  m: Float64Array;
  aabb: Aabb;
}

export function makeOccluder(c: Collider): Occluder {
  const aabb = colliderAabb(c);
  if (c.kind === 'cyl') {
    return { kind: 1, cx: c.c.x, cy: c.c.y, cz: c.c.z, hx: 0, hy: c.hh, hz: 0, r: c.r, m: new Float64Array(9), aabb };
  }
  return { kind: 0, cx: c.c.x, cy: c.c.y, cz: c.c.z, hx: c.h.x, hy: c.h.y, hz: c.h.z, r: 0, m: boxRotation(c.yaw, c.pitch), aabb };
}

/** Segment p0→p1 vs occluder. Returns true if blocked strictly between the endpoints. */
export function segmentBlocked(o: Occluder, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
  // AABB slab pre-test
  if (!slab(x0, dx, o.aabb.minX, o.aabb.maxX) || !slab(y0, dy, o.aabb.minY, o.aabb.maxY) || !slab(z0, dz, o.aabb.minZ, o.aabb.maxZ)) return false;
  if (!slabAll(x0, y0, z0, dx, dy, dz, o.aabb)) return false;
  if (o.kind === 1) return cylBlocked(o, x0, y0, z0, dx, dy, dz);
  const m = o.m;
  const rx = x0 - o.cx, ry = y0 - o.cy, rz = z0 - o.cz;
  // local = R^T * v  (columns of R are local axes)
  const lox = m[0] * rx + m[3] * ry + m[6] * rz;
  const loy = m[1] * rx + m[4] * ry + m[7] * rz;
  const loz = m[2] * rx + m[5] * ry + m[8] * rz;
  const ldx = m[0] * dx + m[3] * dy + m[6] * dz;
  const ldy = m[1] * dx + m[4] * dy + m[7] * dz;
  const ldz = m[2] * dx + m[5] * dy + m[8] * dz;
  let t0 = 0.001, t1 = 0.999;
  const r1 = clip(lox, ldx, -o.hx, o.hx, t0, t1); if (r1 === null) return false; t0 = r1[0]; t1 = r1[1];
  const r2 = clip(loy, ldy, -o.hy, o.hy, t0, t1); if (r2 === null) return false; t0 = r2[0]; t1 = r2[1];
  const r3 = clip(loz, ldz, -o.hz, o.hz, t0, t1); if (r3 === null) return false;
  return true;
}

const clipOut: [number, number] = [0, 0];
function clip(o: number, d: number, lo: number, hi: number, t0: number, t1: number): [number, number] | null {
  if (Math.abs(d) < 1e-12) {
    if (o < lo || o > hi) return null;
    clipOut[0] = t0; clipOut[1] = t1; return clipOut;
  }
  let ta = (lo - o) / d, tb = (hi - o) / d;
  if (ta > tb) { const t = ta; ta = tb; tb = t; }
  const n0 = ta > t0 ? ta : t0, n1 = tb < t1 ? tb : t1;
  if (n0 > n1) return null;
  clipOut[0] = n0; clipOut[1] = n1; return clipOut;
}

function slab(o: number, d: number, lo: number, hi: number): boolean {
  const a = o, b = o + d;
  return !((a < lo && b < lo) || (a > hi && b > hi));
}

function slabAll(x0: number, y0: number, z0: number, dx: number, dy: number, dz: number, a: Aabb): boolean {
  let t0 = 0, t1 = 1;
  let r = clip(x0, dx, a.minX, a.maxX, t0, t1); if (r === null) return false; t0 = r[0]; t1 = r[1];
  r = clip(y0, dy, a.minY, a.maxY, t0, t1); if (r === null) return false; t0 = r[0]; t1 = r[1];
  r = clip(z0, dz, a.minZ, a.maxZ, t0, t1); return r !== null;
}

function cylBlocked(o: Occluder, x0: number, y0: number, z0: number, dx: number, dy: number, dz: number): boolean {
  const ox = x0 - o.cx, oz = z0 - o.cz;
  const a = dx * dx + dz * dz;
  const yMin = o.cy - o.hy, yMax = o.cy + o.hy;
  if (a > 1e-12) {
    const b = 2 * (ox * dx + oz * dz);
    const c = ox * ox + oz * oz - o.r * o.r;
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const s = Math.sqrt(disc);
      const ta = (-b - s) / (2 * a), tb = (-b + s) / (2 * a);
      const lo = Math.max(ta, 0.001), hi = Math.min(tb, 0.999);
      if (lo <= hi) {
        // y range along [lo,hi]
        const ya = y0 + dy * lo, yb = y0 + dy * hi;
        if (!(Math.max(ya, yb) < yMin || Math.min(ya, yb) > yMax)) return true;
      }
    }
    return false;
  }
  // vertical segment
  if (ox * ox + oz * oz > o.r * o.r) return false;
  return !(Math.max(y0, y0 + dy) < yMin || Math.min(y0, y0 + dy) > yMax);
}

export function v3(x: number, y: number, z: number): Vec3 { return { x, y, z }; }
