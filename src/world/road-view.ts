// The road from KESTREL's east gate to Forward Base NILE: asphalt with shoulders and centre
// dashes, concrete barriers on both edges (their colliders come from base2-src roadColliders()).
import * as THREE from 'three';
import type { Surfaces } from './surfaces';
import { TILE } from './surfaces';
import { ROAD, roadColliders } from './base2-src';

export function buildRoadView(surfaces: Surfaces, shadows: boolean): THREE.Group {
  const g = new THREE.Group();
  g.name = 'road';
  const len = ROAD.x1 - ROAD.x0 + 8, cx = (ROAD.x0 + ROAD.x1) / 2;
  const strip = (w: number, y: number, key: 'asphalt' | 'dirt', tile: number) => {
    const geo = new THREE.PlaneGeometry(len, w, Math.ceil(len / 12), 1).rotateX(-Math.PI / 2);
    const uv = geo.attributes.uv, p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + cx) / tile, p.getZ(i) / tile);
    const m = new THREE.Mesh(geo, surfaces.get(key));
    m.position.set(cx, y, 0); m.receiveShadow = shadows;
    g.add(m);
  };
  strip(ROAD.halfWidth * 2 + 6, 0.02, 'dirt', TILE.dirt);
  strip(ROAD.halfWidth * 2 - 1, 0.04, 'asphalt', TILE.asphalt);
  // centre dashes
  const dash = new THREE.InstancedMesh(new THREE.PlaneGeometry(3, 0.25).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xd8d2bf, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 }), Math.ceil(len / 8));
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < dash.count; i++) { m4.makeTranslation(ROAD.x0 + 2 + i * 8, 0.06, 0); dash.setMatrixAt(i, m4); }
  dash.receiveShadow = shadows;
  g.add(dash);
  // jersey barriers drawn on their colliders
  const bars = roadColliders().filter(c => c.mat === 'barrier' && c.kind === 'box');
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const inst = new THREE.InstancedMesh(geo, surfaces.get('barrier'), bars.length);
  bars.forEach((c, i) => { if (c.kind !== 'box') return; m4.compose(new THREE.Vector3(c.c.x, c.c.y, c.c.z), new THREE.Quaternion(), new THREE.Vector3(c.h.x * 2, c.h.y * 2, c.h.z * 2)); inst.setMatrixAt(i, m4); });
  inst.castShadow = shadows; inst.receiveShadow = shadows;
  g.add(inst);
  return g;
}
