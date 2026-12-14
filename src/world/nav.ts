// 2D navigation grid (0.5 m cells) baked from the hand-authored colliders.
// Provides A* (8-connected, no corner cutting) and a flow field toward a target.
// All working buffers are preallocated: queries do not allocate except for the
// returned path array, which callers may pass in to reuse.
import { blocksGround, colliderAabb, footprintContains } from './geom';
import type { Collider, WorldLayout } from './layout-types';

export const NAV_CELL = 0.5;
const COST_STRAIGHT = 10;
const COST_DIAG = 14;
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DZ = [0, 0, 1, -1, 1, -1, 1, -1];

export class NavGrid {
  readonly cell = NAV_CELL;
  readonly w: number;
  readonly h: number;
  readonly originX: number;
  readonly originZ: number;
  /** 1 = solid at ground level (raw footprint). */
  readonly solid: Uint8Array;
  /** 1 = walkable for an agent of `agentRadius` (solid inflated). */
  readonly walk: Uint8Array;
  readonly agentRadius: number;

  // A* buffers
  private g: Int32Array;
  private parent: Int32Array;
  private stamp: Uint32Array;
  private closed: Uint32Array;
  private heap: Int32Array;
  private heapF: Int32Array;
  private heapSize = 0;
  private search = 0;

  // Flow field
  /** Integrated cost to the flow target (Int32, -1 = unreachable). */
  readonly flowCost: Int32Array;
  /** Direction index 0..7 into DX/DZ toward the target, -1 = none / at target. */
  readonly flowDir: Int8Array;
  private flowHeap: Int32Array;
  private flowHeapF: Int32Array;
  flowTargetCell = -1;

  constructor(layout: WorldLayout, colliders: Collider[], agentRadius = 0.4) {
    this.agentRadius = agentRadius;
    this.originX = layout.bounds.min.x;
    this.originZ = layout.bounds.min.z;
    this.w = Math.round((layout.bounds.max.x - layout.bounds.min.x) / NAV_CELL);
    this.h = Math.round((layout.bounds.max.z - layout.bounds.min.z) / NAV_CELL);
    const n = this.w * this.h;
    this.solid = new Uint8Array(n);
    this.walk = new Uint8Array(n);
    this.g = new Int32Array(n);
    this.parent = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.heap = new Int32Array(n * 2);
    this.heapF = new Int32Array(n * 2);
    this.flowCost = new Int32Array(n).fill(-1);
    this.flowDir = new Int8Array(n).fill(-1);
    this.flowHeap = new Int32Array(n * 4);
    this.flowHeapF = new Int32Array(n * 4);
    this.bake(colliders);
  }

  private bake(colliders: Collider[]): void {
    this.walk.fill(1);
    const r = this.agentRadius;
    for (const c of colliders) {
      if (!blocksGround(c)) continue;
      const a = colliderAabb(c);
      const x0 = this.cellX(a.minX - r), x1 = this.cellX(a.maxX + r);
      const z0 = this.cellZ(a.minZ - r), z1 = this.cellZ(a.maxZ + r);
      for (let cz = z0; cz <= z1; cz++) {
        for (let cx = x0; cx <= x1; cx++) {
          const wx = this.worldX(cx), wz = this.worldZ(cz);
          const i = cz * this.w + cx;
          if (footprintContains(c, wx, wz, 0)) this.solid[i] = 1;
          if (footprintContains(c, wx, wz, r)) this.walk[i] = 0;
        }
      }
    }
    // Arena edge is never walkable.
    for (let x = 0; x < this.w; x++) { this.walk[x] = 0; this.walk[(this.h - 1) * this.w + x] = 0; }
    for (let z = 0; z < this.h; z++) { this.walk[z * this.w] = 0; this.walk[z * this.w + this.w - 1] = 0; }
  }

  cellX(x: number): number { return Math.min(this.w - 1, Math.max(0, Math.floor((x - this.originX) / this.cell))); }
  cellZ(z: number): number { return Math.min(this.h - 1, Math.max(0, Math.floor((z - this.originZ) / this.cell))); }
  worldX(cx: number): number { return this.originX + (cx + 0.5) * this.cell; }
  worldZ(cz: number): number { return this.originZ + (cz + 0.5) * this.cell; }
  index(x: number, z: number): number { return this.cellZ(z) * this.w + this.cellX(x); }
  isWalkable(x: number, z: number): boolean { return this.walk[this.index(x, z)] === 1; }

  /** Nearest walkable cell index to a world point within `maxRadius` cells (spiral search). */
  nearestWalkable(x: number, z: number, maxRadius = 12): number {
    const cx = this.cellX(x), cz = this.cellZ(z);
    if (this.walk[cz * this.w + cx]) return cz * this.w + cx;
    for (let r = 1; r <= maxRadius; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const nx = cx + dx, nz = cz + dz;
          if (nx < 0 || nz < 0 || nx >= this.w || nz >= this.h) continue;
          const i = nz * this.w + nx;
          if (this.walk[i]) return i;
        }
      }
    }
    return -1;
  }

  private canStep(cx: number, cz: number, d: number): boolean {
    const nx = cx + DX[d], nz = cz + DZ[d];
    if (nx < 0 || nz < 0 || nx >= this.w || nz >= this.h) return false;
    if (!this.walk[nz * this.w + nx]) return false;
    if (d >= 4) {
      // no corner cutting
      if (!this.walk[cz * this.w + nx] || !this.walk[nz * this.w + cx]) return false;
    }
    return true;
  }

  /**
   * A* from world (sx,sz) to (tx,tz). Writes world-space waypoints (x,z pairs) into `out`
   * and returns the number of points, or 0 if no path. `out` is reused by the caller.
   */
  findPath(sx: number, sz: number, tx: number, tz: number, out: number[]): number {
    out.length = 0;
    const start = this.nearestWalkable(sx, sz);
    const goal = this.nearestWalkable(tx, tz);
    if (start < 0 || goal < 0) return 0;
    this.search++;
    if (this.search === 0xffffffff) { this.stamp.fill(0); this.closed.fill(0); this.search = 1; }
    const s = this.search;
    const gx = goal % this.w, gz = (goal / this.w) | 0;
    this.heapSize = 0;
    this.g[start] = 0; this.parent[start] = -1; this.stamp[start] = s;
    this.push(start, this.heur(start % this.w, (start / this.w) | 0, gx, gz));
    let found = false;
    while (this.heapSize > 0) {
      const cur = this.pop();
      if (this.closed[cur] === s) continue;
      this.closed[cur] = s;
      if (cur === goal) { found = true; break; }
      const cx = cur % this.w, cz = (cur / this.w) | 0;
      for (let d = 0; d < 8; d++) {
        if (!this.canStep(cx, cz, d)) continue;
        const nb = (cz + DZ[d]) * this.w + (cx + DX[d]);
        if (this.closed[nb] === s) continue;
        const ng = this.g[cur] + (d < 4 ? COST_STRAIGHT : COST_DIAG);
        if (this.stamp[nb] !== s || ng < this.g[nb]) {
          this.stamp[nb] = s; this.g[nb] = ng; this.parent[nb] = cur;
          this.push(nb, ng + this.heur(cx + DX[d], cz + DZ[d], gx, gz));
        }
      }
    }
    if (!found) return 0;
    // Reconstruct (reverse), then smooth with grid line-of-sight.
    const raw: number[] = [];
    for (let c = goal; c !== -1; c = this.parent[c]) raw.push(c);
    raw.reverse();
    let anchor = 0;
    out.push(this.worldX(raw[0] % this.w), this.worldZ((raw[0] / this.w) | 0));
    for (let i = 2; i < raw.length; i++) {
      if (!this.lineWalkable(raw[anchor], raw[i])) {
        anchor = i - 1;
        out.push(this.worldX(raw[anchor] % this.w), this.worldZ((raw[anchor] / this.w) | 0));
      }
    }
    const last = raw[raw.length - 1];
    out.push(this.worldX(last % this.w), this.worldZ((last / this.w) | 0));
    return out.length / 2;
  }

  /** Supercover grid line walk between two cells. */
  lineWalkable(a: number, b: number): boolean {
    let x0 = a % this.w, z0 = (a / this.w) | 0;
    const x1 = b % this.w, z1 = (b / this.w) | 0;
    const dx = Math.abs(x1 - x0), dz = Math.abs(z1 - z0);
    const sx = x0 < x1 ? 1 : -1, sz = z0 < z1 ? 1 : -1;
    let err = dx - dz;
    for (;;) {
      if (!this.walk[z0 * this.w + x0]) return false;
      if (x0 === x1 && z0 === z1) return true;
      const e2 = 2 * err;
      if (e2 > -dz && e2 < dx) {
        // diagonal move: both side cells must be walkable
        if (!this.walk[z0 * this.w + x0 + sx] || !this.walk[(z0 + sz) * this.w + x0]) return false;
      }
      if (e2 > -dz) { err -= dz; x0 += sx; }
      if (e2 < dx) { err += dx; z0 += sz; }
    }
  }

  private heur(x: number, z: number, gx: number, gz: number): number {
    const dx = Math.abs(x - gx), dz = Math.abs(z - gz);
    return COST_STRAIGHT * (dx + dz) + (COST_DIAG - 2 * COST_STRAIGHT) * Math.min(dx, dz);
  }

  private push(i: number, f: number): void {
    let k = this.heapSize++;
    const H = this.heap, F = this.heapF;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (F[p] <= f) break;
      H[k] = H[p]; F[k] = F[p]; k = p;
    }
    H[k] = i; F[k] = f;
  }

  private pop(): number {
    const H = this.heap, F = this.heapF;
    const top = H[0];
    const n = --this.heapSize;
    const li = H[n], lf = F[n];
    let k = 0;
    for (;;) {
      let c = 2 * k + 1;
      if (c >= n) break;
      if (c + 1 < n && F[c + 1] < F[c]) c++;
      if (F[c] >= lf) break;
      H[k] = H[c]; F[k] = F[c]; k = c;
    }
    H[k] = li; F[k] = lf;
    return top;
  }

  /**
   * Dijkstra flow field toward (tx,tz). After the call, flowDir[i] gives the next step
   * for any walkable cell i (or -1 when unreachable). ~43k cells, a few ms.
   * Stage 2 should refresh this when the player moves more than ~1 m.
   */
  updateFlowField(tx: number, tz: number): boolean {
    const goal = this.nearestWalkable(tx, tz);
    if (goal < 0) return false;
    this.flowTargetCell = goal;
    const cost = this.flowCost, dir = this.flowDir;
    cost.fill(-1); dir.fill(-1);
    const H = this.flowHeap, F = this.flowHeapF;
    let size = 0;
    const push = (i: number, f: number) => {
      let k = size++;
      while (k > 0) { const p = (k - 1) >> 1; if (F[p] <= f) break; H[k] = H[p]; F[k] = F[p]; k = p; }
      H[k] = i; F[k] = f;
    };
    cost[goal] = 0;
    push(goal, 0);
    while (size > 0) {
      const cur = H[0], cf = F[0];
      const n = --size;
      const li = H[n], lf = F[n];
      let k = 0;
      for (;;) {
        let c = 2 * k + 1; if (c >= n) break;
        if (c + 1 < n && F[c + 1] < F[c]) c++;
        if (F[c] >= lf) break;
        H[k] = H[c]; F[k] = F[c]; k = c;
      }
      if (n > 0) { H[k] = li; F[k] = lf; }
      if (cf > cost[cur]) continue;
      const cx = cur % this.w, cz = (cur / this.w) | 0;
      for (let d = 0; d < 8; d++) {
        if (!this.canStep(cx, cz, d)) continue;
        const nb = (cz + DZ[d]) * this.w + (cx + DX[d]);
        const nc = cf + (d < 4 ? COST_STRAIGHT : COST_DIAG);
        if (cost[nb] === -1 || nc < cost[nb]) {
          cost[nb] = nc;
          // neighbour steps back toward cur: opposite direction of d
          dir[nb] = OPPOSITE[d];
          if (size < H.length) push(nb, nc);
        }
      }
    }
    return true;
  }

  /** Flow direction at a world point as a unit vector written into out[0..1]; false if none. */
  flowAt(x: number, z: number, out: Float32Array | number[]): boolean {
    const d = this.flowDir[this.index(x, z)];
    if (d < 0) return false;
    const inv = d < 4 ? 1 : Math.SQRT1_2;
    out[0] = DX[d] * inv; out[1] = DZ[d] * inv;
    return true;
  }

  /** Connected components of walkable cells (for validation). Returns component id per cell (-1 non-walkable). */
  components(): { ids: Int32Array; sizes: number[] } {
    const n = this.w * this.h;
    const ids = new Int32Array(n).fill(-1);
    const sizes: number[] = [];
    const queue = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      if (!this.walk[i] || ids[i] !== -1) continue;
      const id = sizes.length;
      let qh = 0, qt = 0, count = 0;
      queue[qt++] = i; ids[i] = id;
      while (qh < qt) {
        const cur = queue[qh++]; count++;
        const cx = cur % this.w, cz = (cur / this.w) | 0;
        for (let d = 0; d < 8; d++) {
          if (!this.canStep(cx, cz, d)) continue;
          const nb = (cz + DZ[d]) * this.w + (cx + DX[d]);
          if (ids[nb] === -1) { ids[nb] = id; queue[qt++] = nb; }
        }
      }
      sizes.push(count);
    }
    return { ids, sizes };
  }
}

// DX/DZ index of the opposite direction.
const OPPOSITE = [1, 0, 3, 2, 7, 6, 5, 4];
