// Imported weapon models fitted onto the code-built rigs (AK-47 for the carbine slot, the pump
// shotgun, the frag grenade). The procedural rigs keep every named node the clips drive
// (weapon, magazine, bolt, pump, arm_l, grenade, spoon, pin_on) and the markers (muzzle, sight,
// ejection); the GLB meshes ride on those nodes and the procedural meshes are hidden. Without
// the models (?models=0, or a failed parse) nothing changes and the code-built guns stay.
//
// Fits were measured offline (tools/asset-pipeline/optimize.py prints the part pivots):
//  - AK-47: pistol grip centroid moved onto the code grip, iron sights on the ADS line,
//    magazine and charging handle split as their own nodes.
//  - Shotgun: pistol-grip pump gun, built at 0.9 m, grip on the code grip, ribbed fore-end
//    split as the pump node.
//  - Frag: 0.84x so the body matches the hand cup, turned so the ring is on the left (where the
//    left index finger hooks it) and the spoon is under the right thumb.
import * as THREE from 'three';
import { cloneModel, type ModelKey } from '../world/models';

type V3 = [number, number, number];

/** Body / part transform: p' = p * scale + offset (models are already barrel -Z). */
interface Fit { scale: number; offset: V3 }

export const AK_FIT: Fit = { scale: 1, offset: [0.007, -0.022, -0.159] };
export const SHOTGUN_FIT: Fit = { scale: 1, offset: [0, -0.0166, -0.3597] };
const FRAG_SCALE = 0.84;
const FRAG_POS: V3 = [0, 0.0151, 0.0034];

/** Per-weapon clip offsets that depend on the gun's geometry (read by vm-clips). */
export interface ClipTune {
  /** Carbine: left wrist delta (from rest) that holds the magazine. */
  grip?: V3;
  /** Carbine: left wrist delta that racks the charging handle. */
  charge?: V3;
  /** Shotgun: left wrist delta (pump space) under the loading port. */
  port?: V3;
}

const fitted = (p: THREE.Vector3, f: Fit) => new THREE.Vector3(p.x * f.scale + f.offset[0], p.y * f.scale + f.offset[1], p.z * f.scale + f.offset[2]);

function part(glb: THREE.Object3D, name: string): THREE.Object3D | null {
  const o = glb.getObjectByName(name);
  if (!o) return null;
  o.removeFromParent();
  return o;
}

function prepare(o: THREE.Object3D, tag: string): void {
  o.traverse(m => {
    if ((m as THREE.Mesh).isMesh) {
      m.castShadow = false; m.receiveShadow = false;
      m.frustumCulled = false;
      m.userData.glbWeapon = tag;
    }
  });
}

function hide(root: THREE.Object3D, names: string[]): void {
  for (const n of names) { const o = root.getObjectByName(n); if (o) o.visible = false; }
}

/** Puts a split part on a code node: the node moves to the part's pivot, the part sits at its origin. */
function mount(node: THREE.Object3D, p: THREE.Object3D, f: Fit): void {
  node.position.copy(fitted(p.position, f));
  p.position.set(0, 0, 0);
  p.scale.multiplyScalar(f.scale);
  node.add(p);
}

function setMarker(root: THREE.Object3D, name: string, v: V3): void {
  root.getObjectByName(name)?.position.set(v[0], v[1], v[2]);
}

/** Debug / comparison renders: keep the code-built guns (set before the view model is built). */
const off = () => (globalThis as { __noGlbGuns?: boolean }).__noGlbGuns === true;

/** AK-47 on the carbine rig. */
export function skinCarbine(root: THREE.Object3D): boolean {
  if (off()) return false;
  const glb = cloneModel('ak47');
  const weapon = root.getObjectByName('weapon'), mag = root.getObjectByName('magazine'), bolt = root.getObjectByName('bolt'), armL = root.getObjectByName('arm_l');
  if (!glb || !weapon || !mag || !bolt || !armL) return false;
  prepare(glb, 'ak47');
  const body = part(glb, 'body'), gMag = part(glb, 'magazine'), gBolt = part(glb, 'bolt');
  if (!body || !gMag || !gBolt) return false;
  hide(root, ['weapon_mesh', 'magazine_mesh', 'bolt_mesh', 'reticle']);
  body.position.set(...AK_FIT.offset); body.scale.multiplyScalar(AK_FIT.scale); body.name = 'glb_body';
  weapon.add(body);
  mount(mag, gMag, AK_FIT);
  mount(bolt, gBolt, AK_FIT);
  // markers: muzzle at the slant brake, iron sights (rear notch to front post) on the ADS line
  setMarker(root, 'muzzle', [0, 0.055, -0.6]);
  setMarker(root, 'sight', [0, 0.1085, -0.233]);   // just over the rear leaf: the front post tip sits on the axis
  root.userData.adsDist = 0.3;
  setMarker(root, 'ejection', [0.027, 0.07, -0.16]);
  // left hand under the wooden handguard, in front of the magazine
  armL.position.set(-0.035, -0.046, -0.33);
  root.userData.clipTune = { grip: [0.035, -0.08, 0.18], charge: [0.058, 0.106, 0.18] } satisfies ClipTune;
  root.userData.glb = 'ak47';
  return true;
}

/** Pump shotgun on the shotgun rig (the left arm rides on the pump node). */
export function skinShotgun(root: THREE.Object3D): boolean {
  if (off()) return false;
  const glb = cloneModel('shotgun');
  const weapon = root.getObjectByName('weapon'), pump = root.getObjectByName('pump'), armL = root.getObjectByName('arm_l');
  if (!glb || !weapon || !pump || !armL) return false;
  prepare(glb, 'shotgun');
  const body = part(glb, 'body'), gPump = part(glb, 'pump');
  if (!body || !gPump) return false;
  // the source finish is near-black: lift it a little so it reads as blued steel under the rig lights
  for (const o of [body, gPump]) o.traverse(m => {
    const mat = (m as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (mat?.isMeshStandardMaterial && !mat.userData.lifted) {
      const c = mat.clone(); c.userData.lifted = true; c.color.multiplyScalar(3.2); c.metalness = Math.min(c.metalness, 0.3); c.roughness = Math.max(c.roughness, 0.5);
      (m as THREE.Mesh).material = c;
    }
  });
  hide(root, ['weapon_mesh', 'pump_mesh']);
  body.position.set(...SHOTGUN_FIT.offset); body.scale.multiplyScalar(SHOTGUN_FIT.scale); body.name = 'glb_body';
  weapon.add(body);
  mount(pump, gPump, SHOTGUN_FIT);
  setMarker(root, 'muzzle', [0, 0.072, -0.815]);
  setMarker(root, 'sight', [0, 0.099, -0.11]);     // along the vent rib to the bead
  root.userData.adsDist = 0.3;
  setMarker(root, 'ejection', [0.03, 0.047, -0.225]);
  // wrist under the rear half of the fore-end (pump space), hand reaching forward along it
  armL.position.set(-0.035, -0.061, 0.06);
  root.userData.clipTune = { port: [0.03, -0.014, 0.282] } satisfies ClipTune;
  root.userData.glb = 'shotgun';
  return true;
}

/** M249 (p2_m249b): grip on the carbine rig's grip, carry-handle rail on the ADS line. */
export const LMG_FIT: Fit = { scale: 0.85, offset: [0.007, -0.015, -0.162] };   // 0.88 m like the AK: the M249's bulky receiver sits close to the eye
export function skinLmg(root: THREE.Object3D): boolean {
  if (off()) return false;
  const glb = cloneModel('p2_m249b');
  const weapon = root.getObjectByName('weapon'), armL = root.getObjectByName('arm_l');
  if (!glb || !weapon || !armL) return false;
  prepare(glb, 'm249');
  const body = part(glb, 'body');
  if (!body) return false;
  hide(root, ['weapon_mesh', 'magazine_mesh', 'bolt_mesh', 'reticle']);
  body.position.set(...LMG_FIT.offset); body.scale.multiplyScalar(LMG_FIT.scale); body.name = 'glb_body';
  weapon.add(body);
  setMarker(root, 'muzzle', [0, 0.095, -0.6]);
  setMarker(root, 'sight', [0, 0.15, -0.15]);
  root.userData.adsDist = 0.3;
  setMarker(root, 'ejection', [0.045, 0.085, -0.05]);
  armL.position.set(-0.035, -0.03, -0.36);   // under the handguard, in front of the belt box
  root.userData.clipTune = { grip: [0.03, -0.1, 0.22], charge: [0.07, 0.11, 0.2] } satisfies ClipTune;
  root.userData.glb = 'm249';
  return true;
}

/** RPG-7 (p2_rpg7): the launcher on the bazooka rig, its loaded grenade on the 'warhead' node. */
export const RPG_FIT: Fit = { scale: 1.3, offset: [-0.099, 0.026, 0.077] };
export function skinBazooka(root: THREE.Object3D): boolean {
  if (off()) return false;
  const glb = cloneModel('p2_rpg7');
  const weapon = root.getObjectByName('weapon'), warhead = root.getObjectByName('warhead');
  if (!glb || !weapon || !warhead) return false;
  prepare(glb, 'rpg7');
  const body = part(glb, 'body'), gWar = part(glb, 'warhead');
  if (!body || !gWar) return false;
  hide(root, ['weapon_mesh', 'reticle']);
  for (const c of warhead.children) c.visible = false;
  body.position.set(...RPG_FIT.offset); body.scale.multiplyScalar(RPG_FIT.scale); body.name = 'glb_body';
  weapon.add(body);
  mount(warhead, gWar, RPG_FIT);
  setMarker(root, 'muzzle', [0, 0.095, -0.95]);
  setMarker(root, 'sight', [0, 0.19, -0.2]);
  root.userData.adsDist = 0.34;
  root.userData.glb = 'rpg7';
  return true;
}

/**
 * Frag GLB inside every code "grenade" group (frag rig and the grenade the left hand throws
 * from the guns): body + fuze, the spoon under the "spoon" node, the ring and pin as "pin_on".
 */
export function skinGrenades(root: THREE.Object3D): number {
  let n = 0;
  const groups: THREE.Object3D[] = [];
  root.traverse(o => { if (o.name === 'grenade' && o.getObjectByName('pin_on')) groups.push(o); });
  for (const g of groups) {
    const glb = cloneModel('grenade');
    if (!glb) break;
    prepare(glb, 'grenade');
    const body = part(glb, 'body'), spoon = part(glb, 'spoon'), pin = part(glb, 'pin');
    if (!body || !spoon || !pin) break;
    const holder = (o: THREE.Object3D, name: string) => {
      // each part keeps its pivot; the holder turns and scales the frag into grenade space
      const h = new THREE.Group(); h.name = name;
      h.rotation.y = -Math.PI / 2; h.scale.setScalar(FRAG_SCALE); h.position.set(...FRAG_POS);
      h.add(o);
      return h;
    };
    for (const nm of [`${g.name}_body`]) { const m = g.getObjectByName(nm); if (m) m.visible = false; }
    g.add(holder(body, 'grenade_glb'));
    // spoon: the code node keeps its hinge position (the clip flips it from there)
    const sp = g.getObjectByName('spoon');
    if (sp) {
      for (const c of sp.children) c.visible = false;
      const h = holder(spoon, 'spoon_glb');
      h.position.sub(sp.position);
      sp.add(h);
    }
    // ring: the clip hides "pin_on" when the pin is pulled
    const pinOn = g.getObjectByName('pin_on');
    if (pinOn) {
      pinOn.visible = true;
      const ring = holder(pin, 'pin_glb');
      // ring centre (grenade space) so the hook lines up: pivot (0.009, 0.037, 0.018) turned and scaled
      const centre = new THREE.Vector3(0.009, 0.037, 0.018).multiplyScalar(FRAG_SCALE).applyAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2).add(new THREE.Vector3(...FRAG_POS));
      const wrap = new THREE.Group(); wrap.name = 'pin_on';
      wrap.position.copy(centre);
      ring.position.sub(centre);
      wrap.add(ring);
      pinOn.name = 'pin_on_code'; pinOn.visible = false;
      g.add(wrap);
    }
    n++;
  }
  return n;
}

/** Ring centre in hand_r space for the frag rig (after skinGrenades), or null. */
export function ringInHand(root: THREE.Object3D): THREE.Vector3 | null {
  const pin = root.getObjectByName('pin_on'), hand = root.getObjectByName('hand_r');
  if (!pin || !hand || !pin.getObjectByName('pin_glb')) return null;
  root.updateMatrixWorld(true);
  return hand.worldToLocal(pin.getWorldPosition(new THREE.Vector3()));
}

/** Thrown frag / pickups: the GLB body without spoon and ring (centred, metres). */
export function grenadeProjectile(): THREE.Object3D | null {
  const glb = cloneModel('grenade');
  if (!glb) return null;
  glb.getObjectByName('pin')?.removeFromParent();
  glb.getObjectByName('spoon')?.removeFromParent();
  const h = new THREE.Group(); h.name = 'frag';
  glb.rotation.y = -Math.PI / 2; glb.scale.setScalar(FRAG_SCALE); glb.position.set(...FRAG_POS);
  h.add(glb);
  return h;
}

/**
 * Enemy guns: the same GLBs in the soldier's hand space (barrel +Z, grip where the procedural
 * gun's grip was). Returns the gun and its muzzle position, or null.
 */
export function enemyGun(kind: 'rifle' | 'shotgun', shadows: boolean): { gun: THREE.Object3D; muzzle: V3 } | null {
  const key: ModelKey = kind === 'rifle' ? 'ak47' : 'shotgun';
  const glb = cloneModel(key);
  if (!glb) return null;
  glb.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = shadows; o.receiveShadow = false; } });
  // grip centroids in model space (see the fits above), turned to face +Z
  const grip = kind === 'rifle' ? new THREE.Vector3(-0.007, -0.036, 0.171) : new THREE.Vector3(0, -0.0414, 0.3717);
  // pistol grip in the hand (the code guns floated their grip 0.1-0.2 m ahead of it)
  const target = new THREE.Vector3(0, -0.03, 0.03);
  glb.rotation.y = Math.PI;
  const turned = grip.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  glb.position.copy(target.clone().sub(turned));
  const muzzleModel = kind === 'rifle' ? new THREE.Vector3(-0.007, 0.077, -0.44) : new THREE.Vector3(0, 0.088, -0.45);
  const m = muzzleModel.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI).add(glb.position);
  const gun = new THREE.Group(); gun.name = `glb_${key}`; gun.add(glb);
  return { gun, muzzle: [0, +m.y.toFixed(3), +m.z.toFixed(3)] };
}
