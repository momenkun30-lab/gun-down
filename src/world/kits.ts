// Instanced prop kits built from primitives, matched to the reference sheets:
// T-wall (inverted-T footing + lifting loop), jersey barrier, sandbag courses,
// olive ammo crates, netted crate stacks, red barrels on a pallet with a generator.
// Each kit has its origin at the bottom centre, long axis along +X.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MatKey } from './surfaces';

export interface Kit {
  geom: THREE.BufferGeometry;
  mat: MatKey;
  /** Nominal size (long X, height, depth Z). */
  w: number; h: number; d: number;
  /** Repeat along the long axis instead of stretching (walls). */
  segment: boolean;
}

function part(g: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0): THREE.BufferGeometry {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'));
  m.setPosition(x, y, z);
  const ng = (g.index ? g.toNonIndexed() : g).applyMatrix4(m);
  const c = new THREE.Color(color);
  const n = ng.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  ng.setAttribute('color', new THREE.BufferAttribute(col, 3));
  for (const k of Object.keys(ng.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) ng.deleteAttribute(k);
  return ng;
}

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts, false);
  if (!g) throw new Error('kit merge failed');
  g.computeBoundingSphere();
  return g;
}

function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}

export function buildKits(): Record<string, Kit> {
  const r = rng(42);

  // T-wall: 1.6 long, 3.6 tall, stem 0.32 thick on a 0.6 deep footing (fits the 0.6 m collider)
  const tw = merge([
    part(box(1.58, 3.15, 0.32), 0xcfc7b6, 0, 0.45 + 3.15 / 2, 0),
    part(box(1.58, 0.45, 0.6), 0xc4bba8, 0, 0.225, 0),
    part(box(1.58, 0.12, 0.42), 0xc9c1af, 0, 0.51, 0), // fillet
    part(new THREE.TorusGeometry(0.08, 0.018, 4, 8, Math.PI), 0x6e5a48, 0, 3.6, 0),
  ]);

  // Jersey barrier: extruded safety-shape profile, 3.0 long
  const prof = new THREE.Shape();
  [[-0.35, 0], [0.35, 0], [0.33, 0.08], [0.18, 0.3], [0.1, 1.05], [-0.1, 1.05], [-0.18, 0.3], [-0.33, 0.08]]
    .forEach(([zz, yy], i) => (i ? prof.lineTo(zz, yy) : prof.moveTo(zz, yy)));
  const ext = new THREE.ExtrudeGeometry(prof, { depth: 2.98, bevelEnabled: false });
  ext.translate(0, 0, -1.49);
  ext.rotateY(Math.PI / 2); // extrude axis Z → X ; profile plane XY(z,y) → (ZY)
  const barrier = merge([part(ext, 0xe0d9ca)]);

  // Sandbag course section: 1.5 long, 0.9 deep, 1.15 tall — staggered bags with slight jitter
  const bags: THREE.BufferGeometry[] = [];
  const rows = 7, bagH = 1.15 / rows;
  for (let row = 0; row < rows; row++) {
    const y = bagH * (row + 0.5);
    const layout: [number, number][] = row % 2 ? [[-0.625, 0.24], [-0.25, 0.48], [0.25, 0.48], [0.625, 0.24]] : [[-0.5, 0.48], [0, 0.48], [0.5, 0.48]];
    for (const [x, w] of layout) {
      const shade = 0xb39a6c + Math.floor(r() * 3) * 0x050402;
      bags.push(part(box(w, bagH * 0.96, 0.86), shade, x, y, (r() - 0.5) * 0.04, (r() - 0.5) * 0.08));
    }
  }
  const sandbag = merge(bags);

  // Ammo crate (low cover): body, lid, two steel bands
  const crate = merge([
    part(box(1.5, 1.05, 1.5), 0xffffff, 0, 0.525, 0),
    part(box(1.54, 0.12, 1.54), 0xe9e4cf, 0, 1.11, 0),
    part(box(0.08, 1.06, 1.53), 0x55554a, -0.45, 0.53, 0),
    part(box(0.08, 1.06, 1.53), 0x55554a, 0.45, 0.53, 0),
  ]);

  // Netted crate stack: 3.0 x 2.4 x 2.4 — three layers of long boxes + webbing straps
  const stack: THREE.BufferGeometry[] = [];
  const tints = [0xffffff, 0xe6e8d2, 0xd8dcc0, 0xf2ead4];
  for (let layer = 0; layer < 3; layer++) {
    const y = layer * 0.72;
    const inset = layer === 2 ? 0.35 : 0;
    for (const zz of [-0.6, 0.6]) for (const xx of [-0.75, 0.75]) {
      if (layer === 2 && xx > 0 && zz > 0) continue; // stepped top like the reference
      stack.push(part(box(1.46 - inset, 0.7, 1.16 - inset * 0.5), tints[Math.floor(r() * tints.length)], xx * (1 - inset * 0.3), y + 0.35, zz * (1 - inset * 0.4), (r() - 0.5) * 0.05));
    }
  }
  const strap = 0x5d6342;
  for (const xx of [-1.05, -0.35, 0.35, 1.05]) {
    stack.push(part(box(0.07, 0.03, 2.3), strap, xx, 2.17, 0));
    for (const s of [-1, 1]) stack.push(part(box(0.07, 2.1, 0.03), strap, xx, 1.08, s * 1.21));
  }
  for (const zz of [-0.7, 0, 0.7]) {
    stack.push(part(box(2.9, 0.03, 0.07), strap, 0, 2.18, zz));
    for (const s of [-1, 1]) stack.push(part(box(0.03, 2.1, 0.07), strap, s * 1.51, 1.08, zz));
  }
  const crateStack = merge(stack);

  // Red barrels on a pallet with a small generator: 2.0 x 1.0 x 1.6
  const bp: THREE.BufferGeometry[] = [];
  const wood = 0x8b6b47;
  for (const zz of [-0.6, 0, 0.6]) bp.push(part(box(1.3, 0.1, 0.12), wood, -0.32, 0.05, zz));
  for (const xx of [-0.9, -0.32, 0.26]) bp.push(part(box(0.1, 0.04, 1.4), wood, xx, 0.12, 0));
  for (let i = 0; i < 7; i++) bp.push(part(box(1.3, 0.03, 0.14), wood, -0.32, 0.155, -0.6 + i * 0.2));
  const barrelG = new THREE.CylinderGeometry(0.29, 0.29, 0.86, 12, 1, false);
  const ribG = new THREE.CylinderGeometry(0.3, 0.3, 0.035, 12, 1, true);
  for (const [xx, zz] of [[-0.64, -0.33], [-0.02, -0.33], [-0.64, 0.33], [-0.02, 0.33]]) {
    const red = 0xa8382c - Math.floor(r() * 3) * 0x060202;
    bp.push(part(barrelG, red, xx, 0.17 + 0.43, zz));
    bp.push(part(ribG, 0x7c2b22, xx, 0.17 + 0.3, zz));
    bp.push(part(ribG, 0x7c2b22, xx, 0.17 + 0.58, zz));
  }
  // generator in a tube frame
  bp.push(part(box(0.55, 0.42, 0.62), 0x6d6a55, 0.72, 0.3, 0.1));
  bp.push(part(box(0.5, 0.2, 0.5), 0x5c5a49, 0.72, 0.6, 0.1));
  for (const [xx, zz] of [[0.45, -0.22], [0.99, -0.22], [0.45, 0.42], [0.99, 0.42]]) bp.push(part(box(0.035, 0.72, 0.035), 0x3f3f38, xx, 0.36, zz));
  bp.push(part(box(0.6, 0.035, 0.035), 0x3f3f38, 0.72, 0.72, -0.22));
  bp.push(part(box(0.6, 0.035, 0.035), 0x3f3f38, 0.72, 0.72, 0.42));
  bp.push(part(new THREE.CylinderGeometry(0.035, 0.035, 0.3, 6), 0x4a4038, 0.9, 0.85, 0.3));
  const barrels = merge(bp);

  return {
    twall: { geom: tw, mat: 'tWall', w: 1.6, h: 3.6, d: 0.6, segment: true },
    barrier: { geom: barrier, mat: 'barrier', w: 3.0, h: 1.05, d: 0.7, segment: true },
    sandbag: { geom: sandbag, mat: 'sandbag', w: 1.5, h: 1.15, d: 0.9, segment: true },
    crate: { geom: crate, mat: 'crate', w: 1.5, h: 1.2, d: 1.5, segment: false },
    crateStack: { geom: crateStack, mat: 'crate', w: 3.0, h: 2.4, d: 2.4, segment: false },
    barrels: { geom: barrels, mat: 'paint', w: 2.0, h: 1.0, d: 1.6, segment: false },
  };
}

/** Which kit renders a collider group. */
export const KIT_FOR_GROUP: Record<string, string> = {
  twall: 'twall', barrier: 'barrier', sandbag: 'sandbag', bunker: 'sandbag',
  crate: 'crate', crateStack: 'crateStack', barrels: 'barrels',
};
