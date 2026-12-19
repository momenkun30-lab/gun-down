// M2 Browning .50 cal (m2-browning.glb, CC-BY Ara_my45yt): the heavy machine gun mounted on every
// vehicle that had no gun of its own, and on the base's watchtowers, gates and strong points.
// The model is split into the gun (yaw ring → pitch cradle → gun, pivot at the mount pin) and its
// M3 tripod with the ammo can. On a vehicle only the gun sits on a pintle post; on the ground the
// whole tripod stands. Without the model a procedural gun takes its place.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { glbVisual } from '../enemies/glb-visual';

export interface M2Rig {
  /** Placed by the owner (vehicle bed, tower roof, gate). */
  root: THREE.Group;
  /** Turns left / right (rotation.y). */
  yaw: THREE.Group;
  /** Elevates (rotation.x, negative = up). */
  pitch: THREE.Group;
  /** At the muzzle: rounds and flashes start here. */
  muzzle: THREE.Object3D;
  /** The gun itself (kicks back on each shot). */
  gun: THREE.Object3D;
  /** Height of the mount pin above the rig's base. */
  pinHeight: number;
}

const steel = () => new THREE.MeshStandardMaterial({ color: 0x2b2d2a, roughness: 0.55, metalness: 0.6 });

/** `tripod`: the full ground mount; otherwise just the gun on a pintle post `post` metres tall. */
export function buildM2(shadows: boolean, tripod: boolean, post = 0.75): M2Rig {
  const root = new THREE.Group();
  root.name = tripod ? 'm2_tripod' : 'm2_pintle';
  const yaw = new THREE.Group(), pitch = new THREE.Group(), muzzle = new THREE.Object3D();
  yaw.name = 'm2_yaw'; pitch.name = 'm2_pitch'; muzzle.name = 'm2_muzzle';
  yaw.add(pitch);
  root.add(yaw);
  const v = glbVisual('m2', 1, 'base', shadows, 0.1);
  let gun: THREE.Object3D;
  let pin = 0.445;
  if (v) {
    const g = v.part('gun');
    const body = v.part('body');
    if (g) {
      pin = g.position.y;
      yaw.position.set(g.position.x, tripod ? pin : post, g.position.z);
      g.position.set(0, 0, 0);
      pitch.add(g);
      gun = g;
    } else gun = new THREE.Group();
    if (body) {
      if (tripod) root.add(v.root); else body.visible = false;
      if (!tripod) root.add(v.root);
    }
    muzzle.position.set(0, 0.075, 1.03);
  } else {
    // procedural fallback: receiver, heavy barrel with its perforated jacket, spade grips
    const G = new THREE.Group();
    const m = steel();
    const rec = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.2, 0.68), m); rec.position.set(0, 0.06, -0.1); G.add(rec);
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.15, 10).rotateX(Math.PI / 2), m); bar.position.set(0, 0.075, 0.8); G.add(bar);
    const jacket = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.32, 12).rotateX(Math.PI / 2), m); jacket.position.set(0, 0.075, 0.35); G.add(jacket);
    for (const sx of [-0.07, 0.07]) { const gr = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, 0.03), m); gr.position.set(sx, 0.03, -0.5); G.add(gr); }
    const can = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.18, 0.3), new THREE.MeshStandardMaterial({ color: 0x4a5236, roughness: 0.8 })); can.position.set(-0.17, -0.02, -0.05); G.add(can);
    pitch.add(G);
    gun = G;
    yaw.position.set(0, tripod ? pin : post, 0);
    muzzle.position.set(0, 0.075, 1.38);
    if (tripod) {
      for (const [x, z, l] of [[0, 0.55, 0.75], [-0.45, -0.45, 0.7], [0.45, -0.45, 0.7]] as const) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, l, 6), m);
        leg.position.set(x / 2, pin / 2, z / 2); leg.lookAt(x, 0, z); leg.rotateX(Math.PI / 2);
        root.add(leg);
      }
    }
  }
  pitch.add(muzzle);
  if (!tripod) {
    // pintle: a steel post with a cradle collar under the gun
    const m = steel();
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, post, 10), m); p.position.y = post / 2; root.add(p);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.08, 12), m); collar.position.y = post - 0.04; root.add(collar);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.05, 14), m); base.position.y = 0.025; root.add(base);
    for (const o of [p, collar, base]) o.castShadow = shadows;
  }
  return { root, yaw, pitch, muzzle, gun, pinHeight: tripod ? pin : post };
}

/**
 * M2 on the M63 anti-aircraft pedestal (supplied m63 model): the gunner stands behind it. Used for
 * the gate positions on the ground. Null until the model is parsed (callers keep the tripod).
 */
export function buildM63(shadows: boolean): M2Rig | null {
  const v = glbVisual('p2_m63', 1, 'base', shadows, 0.1);
  const g = v?.part('gun');
  if (!v || !g) return null;
  const root = new THREE.Group(); root.name = 'm2_m63';
  const yaw = new THREE.Group(), pitch = new THREE.Group(), muzzle = new THREE.Object3D();
  yaw.name = 'm2_yaw'; pitch.name = 'm2_pitch'; muzzle.name = 'm2_muzzle';
  root.add(v.root);
  const pin = g.position.y;
  yaw.position.set(g.position.x, pin, g.position.z);
  g.position.set(0, 0, 0);
  yaw.add(pitch); pitch.add(g);
  root.add(yaw);
  muzzle.position.set(0, -0.03, 1.0);
  pitch.add(muzzle);
  return { root, yaw, pitch, muzzle, gun: g, pinHeight: pin };
}

/** Sandbag ring around a ground M2 (no collider: a low parapet), one merged mesh (one draw call). */
export function sandbagRing(shadows: boolean, r = 1.5, openYaw = Math.PI): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  // flat, low bags: a knee-high parapet that does not block the gunner's view
  const n = 18;
  for (let row = 0; row < 2; row++) for (let i = 0; i < n; i++) {
    const a = (i + (row ? 0.5 : 0)) / n * Math.PI * 2;
    let d = a - openYaw; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
    if (Math.abs(d) < 0.55) continue;   // a gap behind the gunner
    const bag = new THREE.CapsuleGeometry(0.12, 0.36, 2, 6).rotateZ(Math.PI / 2).scale(1, 0.65, 1);
    bag.rotateY(a + Math.PI / 2);
    bag.translate(Math.sin(a) * r, 0.09 + row * 0.16, Math.cos(a) * r);
    parts.push(bag);
  }
  const m = new THREE.Mesh(mergeGeometries(parts, false)!, new THREE.MeshStandardMaterial({ color: 0x9b8763, roughness: 1 }));
  m.castShadow = shadows; m.receiveShadow = true;
  m.name = 'sandbags';
  return m;
}
