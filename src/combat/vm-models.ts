// Code-built first-person view models, standing in for the Customuse + Blender GLBs.
// Each slot has the same named nodes a GLB would carry:
//   weapon (body)  ├ magazine | pump  ├ bolt  ├ arm_r  ├ arm_l (child of pump on the shotgun)
//   muzzle, sight, ejection (empty markers), shell and grenade (props held by the left hand)
// Weapon space: origin at the top of the pistol grip, -Z forward (barrel), +Y up, metres.
// Shapes follow the reference sheets: tan/black VX-9 with holographic sight, charcoal pump
// shotgun with ribbed fore-end, olive frag grenade, rolled sleeves and tactical gloves.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type Finish = 'soft' | 'hard' | 'glow';
interface Bucket { soft: THREE.BufferGeometry[]; hard: THREE.BufferGeometry[]; glow: THREE.BufferGeometry[] }

const MATS = {
  soft: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.05 }),
  hard: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.65 }),
  glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.25, 0.2), toneMapped: false }),
};

const C = {
  tan: 0x8a7856, tanDark: 0x6f6146, black: 0x1d1e1f, dark: 0x2c2e30, gun: 0x34373a, steel: 0x55585b,
  sleeve: 0x7a7155, sleeveDark: 0x625a42, skin: 0xc49a7c, glove: 0x6f6448, gloveDark: 0x4a4334, palm: 0x564d3d,
  olive: 0x5c6142, grenade: 0x4a4d40,
};

function bucket(): Bucket { return { soft: [], hard: [], glow: [] }; }

function add(b: Bucket, g: THREE.BufferGeometry, color: number, finish: Finish, pos?: THREE.Vector3Like, rot?: [number, number, number]): void {
  const geo = g.index ? g.toNonIndexed() : g;
  if (rot) geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'YXZ')));
  if (pos) geo.translate(pos.x, pos.y, pos.z);
  const c = new THREE.Color(color);
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'color'].includes(k)) geo.deleteAttribute(k);
  b[finish].push(geo);
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
/** Rounded block (ellipsoid) for hands: reads as flesh and glove, not as a crate. */
const ell = (w: number, h: number, d: number) => new THREE.SphereGeometry(0.5, 12, 9).scale(w, h, d);
const cylZ = (r0: number, r1: number, len: number, seg = 10) => new THREE.CylinderGeometry(r1, r0, len, seg).rotateX(Math.PI / 2);

/** Cylinder between two points (radius r0 at a, r1 at b). */
function seg(b: Bucket, a: THREE.Vector3, c: THREE.Vector3, r0: number, r1: number, color: number, finish: Finish = 'soft', sides = 10): void {
  const d = c.clone().sub(a);
  const len = d.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, sides, 1, false);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  g.applyQuaternion(q);
  add(b, g, color, finish, a);
}

function meshes(b: Bucket, name: string): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  for (const f of ['soft', 'hard', 'glow'] as Finish[]) {
    if (!b[f].length) continue;
    const merged = mergeGeometries(b[f], false)!;
    merged.computeVertexNormals();
    const m = new THREE.Mesh(merged, MATS[f]);
    m.name = `${name}_${f}`;
    m.frustumCulled = false;
    g.add(m);
  }
  return g;
}

function marker(name: string, x: number, y: number, z: number): THREE.Object3D {
  const o = new THREE.Object3D();
  o.name = name;
  o.position.set(x, y, z);
  return o;
}

// ------------------------------------------------------------------ arms (ref: rolled sleeves, tactical gloves)

/**
 * Forearm from the wrist back past the elbow: glove cuff, bare wrist, rolled sleeve.
 * `dir` points from the wrist toward the elbow; the far end always runs off screen.
 */
function forearm(b: Bucket, wrist: THREE.Vector3, dir: THREE.Vector3): void {
  const d = dir.clone().normalize();
  const at = (t: number) => wrist.clone().addScaledVector(d, t);
  seg(b, at(-0.005), at(0.035), 0.029, 0.031, C.glove);            // glove cuff
  seg(b, at(0.012), at(0.03), 0.032, 0.032, C.gloveDark);          // velcro strap
  seg(b, at(0.035), at(0.1), 0.026, 0.031, C.skin);                 // wrist / forearm skin
  seg(b, at(0.1), at(0.16), 0.043, 0.05, C.sleeve);                  // rolled cuff
  seg(b, at(0.105), at(0.125), 0.047, 0.047, C.sleeveDark);         // fold line
  seg(b, at(0.16), at(0.62), 0.047, 0.055, C.sleeve);                // sleeve to past the elbow
}

/** Right hand closed around a pistol grip, index finger straight along the receiver. */
function rightArm(grip: { wrist: THREE.Vector3; slant: number }): THREE.Group {
  const b = bucket();
  const w = v(0, 0, 0);
  const s = grip.slant;
  add(b, box(0.03, 0.085, 0.05), C.glove, 'soft', v(0.019, 0.045, -0.035), [s, 0, 0]);           // back of hand on the grip's right side
  add(b, box(0.026, 0.07, 0.03), C.palm, 'soft', v(0.002, 0.045, -0.012), [s, 0, 0]);             // palm against the grip back strap
  for (let i = 0; i < 3; i++) {                                                                   // middle, ring, little finger wrapped round the front
    add(b, box(0.03, 0.019, 0.026), C.glove, 'soft', v(0.004, 0.055 - i * 0.022, -0.085 + i * 0.006), [s, 0.1, 0]);
    add(b, box(0.012, 0.017, 0.016), C.gloveDark, 'soft', v(-0.012, 0.055 - i * 0.022, -0.079 + i * 0.006), [s, 0, 0]);
  }
  seg(b, v(0.012, 0.09, -0.06), v(0.012, 0.092, -0.12), 0.0085, 0.0078, C.glove);               // index finger straight along the trigger guard
  seg(b, v(0.012, 0.092, -0.12), v(0.012, 0.092, -0.135), 0.0078, 0.0065, C.gloveDark);         // fingertip pad
  seg(b, v(-0.03, 0.085, -0.035), v(-0.03, 0.088, -0.075), 0.009, 0.008, C.glove);            // thumb over the left side
  add(b, box(0.02, 0.012, 0.03), C.gloveDark, 'soft', v(0.028, 0.06, -0.03));                   // knuckle pad
  forearm(b, w, v(0.34, -0.46, 0.82));
  const g = meshes(b, 'arm_r_mesh');
  const node = new THREE.Group();
  node.name = 'arm_r';
  node.position.copy(grip.wrist);
  node.add(g);
  return node;
}

/** Left hand in an open C-shaped support grip under a handguard (or a pump). */
function leftArm(wrist: THREE.Vector3, palmUp: number, handLen: number): THREE.Group {
  const b = bucket();
  add(b, box(0.05, 0.022, handLen), C.palm, 'soft', v(0.035, palmUp, -handLen / 2 - 0.01));       // palm under the handguard
  add(b, box(0.048, 0.02, handLen * 0.8), C.glove, 'soft', v(0.035, palmUp - 0.018, -handLen / 2 - 0.01)); // back of hand
  for (let i = 0; i < 4; i++) {                                                                     // fingers curling up the right side
    const z = -0.02 - i * (handLen / 4.2);
    seg(b, v(0.052, palmUp + 0.005, z), v(0.066, palmUp + 0.035, z - 0.004), 0.0082, 0.0076, C.glove);
    seg(b, v(0.066, palmUp + 0.035, z - 0.004), v(0.062, palmUp + 0.058, z - 0.006), 0.0076, 0.0068, C.gloveDark);
  }
  seg(b, v(0.012, palmUp + 0.004, -0.02), v(0.004, palmUp + 0.04, -0.07), 0.0095, 0.0085, C.glove);  // thumb up the left side
  seg(b, v(0.004, palmUp + 0.04, -0.07), v(0.003, palmUp + 0.06, -0.095), 0.0085, 0.0075, C.gloveDark);
  forearm(b, v(0, 0, 0), v(-0.36, -0.44, 0.82));
  const node = new THREE.Group();
  node.name = 'arm_l';
  node.position.copy(wrist);
  node.add(meshes(b, 'arm_l_mesh'));
  return node;
}

// ------------------------------------------------------------------ grenade (ref: olive frag, spoon and ring)

// M67-style frag: matte charcoal-olive egg body with a seam, steel fuze head, spoon lever down
// the side, pull ring on the left. Units: metres, centre of the body at the origin.
const FRAG = { r: 0.031, yScale: 1.16, fuzeY: 0.044 };

function fragBody(b: Bucket): void {
  const body = new THREE.SphereGeometry(FRAG.r, 16, 12);
  body.scale(1, FRAG.yScale, 1);
  add(b, body, C.grenade, 'hard');
  add(b, new THREE.TorusGeometry(FRAG.r * 1.005, 0.0013, 4, 24), 0x272a22, 'hard', v(0, -0.004, 0), [Math.PI / 2, 0, 0]); // seam
  add(b, new THREE.CylinderGeometry(0.0105, 0.012, 0.016, 10), C.steel, 'hard', v(0, FRAG.fuzeY - 0.004, 0));            // fuze body
  add(b, new THREE.CylinderGeometry(0.008, 0.0105, 0.008, 10), 0x6a6d70, 'hard', v(0, FRAG.fuzeY + 0.007, 0));           // fuze cap
  add(b, box(0.006, 0.012, 0.012), C.steel, 'hard', v(-0.011, FRAG.fuzeY, 0));                                           // pin lug
}

/** Spoon (safety lever): hinged at the fuze top, runs down the right side of the body. */
function spoonNode(): THREE.Group {
  const b = bucket();
  add(b, box(0.012, 0.004, 0.016), C.olive, 'hard', v(0.006, 0.001, 0));                       // hinge tab over the fuze
  add(b, box(0.004, 0.058, 0.013), C.olive, 'hard', v(0.016, -0.026, 0), [0, 0, -0.18]);       // lever down the side
  add(b, box(0.004, 0.012, 0.011), C.olive, 'hard', v(0.022, -0.058, 0), [0, 0, 0.35]);        // curled tip
  const g = meshes(b, 'spoon_mesh');
  const node = new THREE.Group();
  node.name = 'spoon';
  node.position.set(0.008, FRAG.fuzeY + 0.009, 0);
  node.add(g);
  return node;
}

/** Pull ring and split pin. Origin at the ring centre; the pin points +X into the fuze. */
function pinRing(b: Bucket): void {
  add(b, new THREE.TorusGeometry(0.011, 0.0016, 5, 18), C.steel, 'hard', undefined, [0, Math.PI / 2, 0]);
  seg(b, v(0, 0, 0.011), v(0.024, 0, 0.004), 0.0011, 0.0011, C.steel, 'hard', 5);
}

function grenadeMesh(name = 'grenade'): THREE.Group {
  const b = bucket();
  fragBody(b);
  const g = new THREE.Group();
  g.name = name;
  g.add(meshes(b, `${name}_body`));
  g.add(spoonNode());
  const pb = bucket();
  pinRing(pb);
  const pin = meshes(pb, 'pin_on');
  pin.position.set(-0.034, FRAG.fuzeY, -0.006);
  g.add(pin);
  return g;
}

/** World projectile (thrown frag): body and spoon-less fuze. */
export function buildGrenadeMesh(): THREE.Group {
  const b = bucket();
  fragBody(b);
  return meshes(b, 'frag');
}

/**
 * Grenade-throw rig (ref: "Grenade pin pull & throw sequence"). Two gloved hands, no weapon:
 *   hand_r cups the frag (palm on the right, four fingers round the front, thumb pinning the
 *   spoon); hand_l is open with the index finger crooked to hook the ring. Nodes: weapon (rig
 *   root), hand_r, hand_l, grenade (child of hand_r) with spoon and pin_on, pin_held (on the
 *   left index fingertip), plus the muzzle / sight / ejection markers every slot carries.
 * The rig is authored in camera space: weapon is offset to cancel the hip position.
 */
export function buildFragRig(hip: THREE.Vector3): THREE.Group {
  // ---- right hand around the grenade (wrist is the node origin)
  const rb = bucket();
  const gc = v(-0.022, 0.072, -0.036); // grenade centre relative to the wrist
  add(rb, ell(0.03, 0.078, 0.062), C.glove, 'soft', v(gc.x + 0.038, gc.y - 0.012, gc.z + 0.004), [0, 0, 0.12]);  // back of hand (right side)
  add(rb, ell(0.02, 0.066, 0.054), C.palm, 'soft', v(gc.x + 0.026, gc.y - 0.012, gc.z + 0.004), [0, 0, 0.12]);   // palm against the body
  for (let i = 0; i < 4; i++) {                                                                                     // fingers wrapped round the front
    const y = gc.y + 0.016 - i * 0.015;
    const z0 = gc.z - 0.012;
    seg(rb, v(gc.x + 0.03, y, z0), v(gc.x + 0.012, y, gc.z - 0.033), 0.0088, 0.0083, C.glove);
    seg(rb, v(gc.x + 0.012, y, gc.z - 0.033), v(gc.x - 0.012, y - 0.002, gc.z - 0.031), 0.0083, 0.0076, C.glove);
    seg(rb, v(gc.x - 0.012, y - 0.002, gc.z - 0.031), v(gc.x - 0.026, y - 0.004, gc.z - 0.018), 0.0076, 0.007, C.gloveDark);
  }
  seg(rb, v(gc.x + 0.03, gc.y - 0.02, gc.z + 0.03), v(gc.x + 0.02, gc.y + 0.028, gc.z + 0.03), 0.0105, 0.0095, C.glove); // thumb up the back
  seg(rb, v(gc.x + 0.02, gc.y + 0.028, gc.z + 0.03), v(gc.x + 0.012, gc.y + 0.046, gc.z + 0.012), 0.0095, 0.0085, C.gloveDark); // thumb tip on the spoon
  add(rb, ell(0.016, 0.03, 0.034), C.gloveDark, 'soft', v(gc.x + 0.05, gc.y + 0.008, gc.z - 0.008));                    // knuckle pad
  forearm(rb, v(0, 0, 0), v(0.3, -0.55, 0.78));
  const handR = new THREE.Group();
  handR.name = 'hand_r';
  handR.add(meshes(rb, 'hand_r_mesh'));
  const gren = grenadeMesh('grenade');
  gren.position.copy(gc);
  handR.add(gren);
  handR.position.set(0.1, -0.142, -0.01);

  // ---- left hand, open, index finger crooked (wrist is the node origin)
  const lb = bucket();
  add(lb, ell(0.056, 0.066, 0.026), C.glove, 'soft', v(0.03, 0.035, -0.012), [0.2, 0, -0.3]);     // back of hand
  add(lb, ell(0.05, 0.06, 0.018), C.palm, 'soft', v(0.032, 0.035, -0.026), [0.2, 0, -0.3]);  // palm
  add(lb, ell(0.03, 0.016, 0.03), C.gloveDark, 'soft', v(0.036, 0.05, -0.006), [0.2, 0, -0.3]);  // knuckle pad
  // index: out and crooked into a hook (tip at INDEX_TIP)
  seg(lb, v(0.046, 0.058, -0.03), v(0.068, 0.07, -0.048), 0.0088, 0.0082, C.glove);
  seg(lb, v(0.068, 0.07, -0.048), v(0.082, 0.07, -0.06), 0.0082, 0.0076, C.glove);
  seg(lb, v(0.082, 0.07, -0.06), v(0.084, 0.06, -0.07), 0.0076, 0.007, C.gloveDark);
  // other fingers loosely curled
  for (let i = 0; i < 3; i++) {
    const x = 0.04 - i * 0.012, y = 0.05 - i * 0.012;
    seg(lb, v(x, y, -0.03), v(x + 0.016, y + 0.004, -0.058), 0.0085, 0.008, C.glove);
    seg(lb, v(x + 0.016, y + 0.004, -0.058), v(x + 0.018, y - 0.012, -0.066), 0.008, 0.0072, C.gloveDark);
  }
  seg(lb, v(0.012, 0.02, -0.022), v(0.04, 0.04, -0.05), 0.0098, 0.0088, C.glove);              // thumb
  seg(lb, v(0.04, 0.04, -0.05), v(0.056, 0.052, -0.058), 0.0088, 0.0078, C.gloveDark);
  forearm(lb, v(0, 0, 0), v(-0.34, -0.5, 0.8));
  const handL = new THREE.Group();
  handL.name = 'hand_l';
  handL.add(meshes(lb, 'hand_l_mesh'));
  const hb = bucket();
  pinRing(hb);
  const pinHeld = meshes(hb, 'pin_held');
  pinHeld.position.copy(INDEX_TIP);
  pinHeld.rotation.set(0, 0, 0.5);
  pinHeld.visible = false;
  handL.add(pinHeld);
  handL.position.set(-0.11, -0.12, -0.0);

  const weapon = new THREE.Group();
  weapon.name = 'weapon';
  weapon.position.set(-hip.x, -hip.y, 0);
  weapon.add(handR, handL);
  // markers every slot carries (the frag rig never fires; ADS keeps it where it is)
  // sight placed so aiming down sights leaves the hands exactly where they are
  const sightPos = new THREE.Vector3(0, 0, 0.11);
  weapon.add(marker('muzzle', 0.05, -0.05, -0.1), marker('sight', sightPos.x, sightPos.y, sightPos.z), marker('ejection', 0.05, -0.05, -0.05));
  const root = new THREE.Group();
  root.name = 'vm_frag';
  root.add(weapon);
  return root;
}

/** Left index fingertip (hand_l space), where the ring hooks on. */
export const INDEX_TIP = new THREE.Vector3(0.084, 0.06, -0.07);
/** Pull ring centre in hand_r space at rest (used to line the hook up). */
export function ringInHandR(): THREE.Vector3 { return new THREE.Vector3(-0.022 - 0.034, 0.072 + FRAG.fuzeY, -0.036 - 0.006); }

// ------------------------------------------------------------------ VX-9 carbine (ref image 1)

export function buildCarbine(): THREE.Group {
  const b = bucket();
  add(b, box(0.03, 0.055, 0.19), C.tan, 'soft', v(0, -0.004, -0.07));                 // lower receiver (tan)
  add(b, box(0.033, 0.045, 0.21), C.gun, 'hard', v(0, 0.046, -0.075));                // upper receiver
  add(b, box(0.02, 0.01, 0.31), C.dark, 'hard', v(0, 0.073, -0.13));                  // top rail
  for (let i = 0; i < 14; i++) add(b, box(0.024, 0.004, 0.008), C.black, 'hard', v(0, 0.08, -0.005 - i * 0.021));
  add(b, box(0.052, 0.052, 0.27), C.dark, 'hard', v(0, 0.042, -0.31));                // quad-rail handguard
  for (const sx of [-1, 1]) for (let i = 0; i < 6; i++) add(b, box(0.004, 0.012, 0.022), C.black, 'hard', v(sx * 0.027, 0.042, -0.21 - i * 0.04));
  add(b, box(0.03, 0.02, 0.12), C.olive, 'soft', v(0.027, 0.042, -0.32));             // rail cover (olive, as on the sheet)
  add(b, cylZ(0.009, 0.009, 0.17), C.gun, 'hard', v(0, 0.042, -0.52));                // barrel
  add(b, cylZ(0.013, 0.012, 0.05, 8), C.black, 'hard', v(0, 0.042, -0.625));          // flash hider
  add(b, box(0.03, 0.03, 0.025), C.gun, 'hard', v(0, 0.06, -0.455));                  // front sight block
  add(b, box(0.006, 0.03, 0.01), C.black, 'hard', v(0, 0.088, -0.455));               // front post
  add(b, box(0.028, 0.095, 0.036), C.black, 'soft', v(0, -0.058, 0.012), [-0.36, 0, 0]); // pistol grip
  add(b, box(0.006, 0.006, 0.055), C.gun, 'hard', v(0, -0.036, -0.045));              // trigger guard
  add(b, box(0.004, 0.016, 0.004), C.steel, 'hard', v(0, -0.026, -0.035));            // trigger
  add(b, cylZ(0.014, 0.014, 0.17), C.gun, 'hard', v(0, 0.03, 0.13));                  // buffer tube
  add(b, box(0.042, 0.06, 0.16), C.tan, 'soft', v(0, 0.022, 0.2));                    // stock
  add(b, box(0.03, 0.012, 0.14), C.tanDark, 'soft', v(0, -0.02, 0.17), [-0.42, 0, 0]); // stock brace
  add(b, box(0.044, 0.1, 0.02), C.black, 'soft', v(0, 0.005, 0.285));                 // butt pad
  add(b, box(0.002, 0.03, 0.05), C.black, 'hard', v(0.0175, 0.05, -0.07));            // ejection port
  // holographic sight
  add(b, box(0.032, 0.012, 0.075), C.black, 'hard', v(0, 0.084, -0.035));
  add(b, box(0.026, 0.02, 0.06), C.dark, 'hard', v(0, 0.098, -0.008));               // battery / button housing (rear)
  for (const sx of [-1, 1]) add(b, box(0.005, 0.036, 0.05), C.dark, 'hard', v(sx * 0.0165, 0.108, -0.05));
  add(b, box(0.038, 0.006, 0.05), C.dark, 'hard', v(0, 0.128, -0.05));
  const reticle = bucket();
  add(reticle, new THREE.SphereGeometry(0.0013, 6, 4), 0xffffff, 'glow');
  add(reticle, new THREE.TorusGeometry(0.0055, 0.0006, 3, 16), 0xffffff, 'glow');
  const ret = meshes(reticle, 'reticle');
  ret.position.set(0, 0.108, -0.072);
  const body = meshes(b, 'weapon_mesh');

  const mag = bucket();
  add(mag, box(0.024, 0.075, 0.062), C.black, 'soft', v(0, -0.035, 0), [-0.1, 0, 0]);
  add(mag, box(0.024, 0.07, 0.06), C.black, 'soft', v(0, -0.1, -0.01), [-0.28, 0, 0]);
  add(mag, box(0.026, 0.01, 0.064), C.dark, 'soft', v(0, -0.137, -0.022), [-0.28, 0, 0]);
  const magazine = meshes(mag, 'magazine_mesh');
  const magNode = new THREE.Group(); magNode.name = 'magazine'; magNode.position.set(0, -0.03, -0.1); magNode.add(magazine);

  const bolt = bucket();
  add(bolt, box(0.042, 0.008, 0.014), C.gun, 'hard');
  add(bolt, box(0.008, 0.008, 0.03), C.gun, 'hard', v(0, 0, -0.012));
  const boltNode = new THREE.Group(); boltNode.name = 'bolt'; boltNode.position.set(0, 0.062, 0.03); boltNode.add(meshes(bolt, 'bolt_mesh'));

  const weapon = new THREE.Group();
  weapon.name = 'weapon';
  weapon.add(body, ret, magNode, boltNode);
  weapon.add(marker('muzzle', 0, 0.042, -0.655), marker('sight', 0, 0.108, -0.06), marker('ejection', 0.02, 0.05, -0.07));
  weapon.add(rightArm({ wrist: v(0.012, -0.112, 0.07), slant: -0.36 }));
  const arm = leftArm(v(-0.035, -0.06, -0.205), 0.064, 0.085);
  const gren = grenadeMesh(); gren.name = 'grenade'; gren.visible = false; gren.position.set(0.012, 0.075, -0.06); arm.add(gren);
  weapon.add(arm);
  const root = new THREE.Group();
  root.name = 'vm_carbine';
  root.add(weapon);
  return root;
}

// ------------------------------------------------------------------ Breaker-12 pump shotgun (ref image 2)

export function buildShotgun(): THREE.Group {
  const b = bucket();
  add(b, box(0.036, 0.062, 0.2), C.gun, 'hard', v(0, 0.035, -0.08));                  // receiver
  add(b, box(0.02, 0.008, 0.1), C.dark, 'hard', v(0, 0.07, -0.06));                   // top rail
  add(b, box(0.002, 0.024, 0.06), C.black, 'hard', v(0.0185, 0.05, -0.08));           // ejection port
  add(b, cylZ(0.011, 0.011, 0.42), C.gun, 'hard', v(0, 0.056, -0.39));                // barrel
  add(b, cylZ(0.0125, 0.0125, 0.33), C.dark, 'hard', v(0, 0.024, -0.345));            // magazine tube
  add(b, cylZ(0.014, 0.014, 0.022, 10), C.black, 'hard', v(0, 0.024, -0.52));         // tube cap
  add(b, box(0.006, 0.016, 0.012), C.black, 'hard', v(0, 0.073, -0.585));            // front sight blade
  for (const sx of [-1, 1]) add(b, box(0.005, 0.02, 0.01), C.black, 'hard', v(sx * 0.008, 0.082, -0.02)); // ghost-ring ears
  add(b, new THREE.TorusGeometry(0.006, 0.0015, 4, 12), C.black, 'hard', v(0, 0.082, -0.02));
  add(b, box(0.024, 0.006, 0.05), C.black, 'hard', v(0, 0.004, -0.1));               // loading port
  add(b, box(0.028, 0.095, 0.036), C.black, 'soft', v(0, -0.058, 0.012), [-0.36, 0, 0]); // pistol grip
  add(b, box(0.006, 0.006, 0.055), C.gun, 'hard', v(0, -0.036, -0.045));
  add(b, box(0.004, 0.016, 0.004), C.steel, 'hard', v(0, -0.026, -0.035));
  add(b, cylZ(0.012, 0.012, 0.19), C.gun, 'hard', v(0, 0.035, 0.12));                  // stock tube
  add(b, box(0.032, 0.022, 0.09), C.dark, 'soft', v(0, 0.062, 0.17));                  // cheek rest
  add(b, box(0.042, 0.12, 0.028), C.black, 'soft', v(0, 0.0, 0.235));                  // butt pad
  add(b, box(0.012, 0.01, 0.11), C.dark, 'soft', v(0, -0.03, 0.18), [-0.5, 0, 0]);     // lower brace
  const body = meshes(b, 'weapon_mesh');

  const p = bucket();
  add(p, box(0.048, 0.044, 0.15), C.dark, 'soft');
  for (let i = 0; i < 10; i++) add(p, box(0.05, 0.004, 0.006), C.black, 'soft', v(0, -0.012, -0.055 + i * 0.012));
  const pumpNode = new THREE.Group(); pumpNode.name = 'pump'; pumpNode.position.set(0, 0.022, -0.33); pumpNode.add(meshes(p, 'pump_mesh'));

  const weapon = new THREE.Group();
  weapon.name = 'weapon';
  weapon.add(body, pumpNode);
  weapon.add(marker('muzzle', 0, 0.056, -0.61), marker('sight', 0, 0.084, -0.03), marker('ejection', 0.02, 0.05, -0.08));
  weapon.add(rightArm({ wrist: v(0.012, -0.112, 0.07), slant: -0.36 }));
  // left arm rides on the pump (parented), so pumping moves the hand
  const arm = leftArm(v(-0.035, -0.055, 0.075), 0.022, 0.09);
  const shellB = bucket();
  add(shellB, cylZ(0.0105, 0.0105, 0.045, 8), 0x8e2a22, 'soft');
  add(shellB, cylZ(0.011, 0.011, 0.012, 8), 0xb9933f, 'hard', v(0, 0, 0.026));
  const shell = meshes(shellB, 'shell'); shell.name = 'shell'; shell.visible = false; shell.position.set(0.012, 0.05, -0.045); arm.add(shell);
  const gren = grenadeMesh(); gren.name = 'grenade'; gren.visible = false; gren.position.set(0.012, 0.07, -0.06); arm.add(gren);
  pumpNode.add(arm);
  const root = new THREE.Group();
  root.name = 'vm_shotgun';
  root.add(weapon);
  return root;
}

// ------------------------------------------------------------------ SKYLANCE anti-air launcher

/**
 * Shoulder launcher: olive tube with a sand-coloured blast shroud, reflex sight on the left, pistol
 * grip under the middle (right hand) and a fore-grip (left hand). The left hand carries the
 * reload missile (node "missile", hidden until the reload clip shows it).
 */
export function buildSkylance(): THREE.Group {
  const b = bucket();
  const TUBE = 0x4d5338, SAND = 0x8a7856;
  // the tube rides low on the right; its rear ends just behind the grip so it never fills the view
  add(b, cylZ(0.055, 0.055, 0.86, 18), TUBE, 'soft', v(0, 0.095, -0.32));                // main tube
  add(b, cylZ(0.066, 0.062, 0.13, 18), SAND, 'soft', v(0, 0.095, -0.78));                // front shroud
  add(b, cylZ(0.064, 0.072, 0.1, 18), SAND, 'soft', v(0, 0.095, 0.13));                  // rear blast cone
  for (const z of [-0.55, -0.2, 0.0]) add(b, cylZ(0.058, 0.058, 0.022, 18), C.black, 'hard', v(0, 0.095, z)); // bands
  add(b, box(0.045, 0.05, 0.3, ), C.dark, 'hard', v(-0.06, 0.165, -0.12));             // sight rail (left)
  // open reflex frame: four thin bars around a clear window (the view stays visible under ADS)
  add(b, box(0.05, 0.006, 0.04), C.black, 'hard', v(-0.065, 0.244, -0.2));              // top bar
  add(b, box(0.05, 0.008, 0.05), C.black, 'hard', v(-0.065, 0.195, -0.2));              // base
  for (const sx of [-1, 1]) add(b, box(0.006, 0.05, 0.04), C.black, 'hard', v(-0.065 + sx * 0.022, 0.22, -0.2)); // sides
  add(b, box(0.03, 0.035, 0.1), C.dark, 'hard', v(0, 0.03, -0.02));                     // grip mount
  add(b, box(0.028, 0.095, 0.036), C.black, 'soft', v(0, -0.058, 0.012), [-0.36, 0, 0]); // pistol grip
  add(b, box(0.006, 0.006, 0.055), C.gun, 'hard', v(0, -0.036, -0.045));
  add(b, box(0.03, 0.09, 0.035), C.black, 'soft', v(0, 0.005, -0.31), [0.15, 0, 0]);    // fore-grip
  const reticle = bucket();
  add(reticle, new THREE.TorusGeometry(0.008, 0.0008, 3, 4), 0xffffff, 'glow', undefined, [0, 0, Math.PI / 4]); // diamond
  add(reticle, new THREE.SphereGeometry(0.0012, 6, 4), 0xffffff, 'glow');
  const ret = meshes(reticle, 'reticle');
  ret.position.set(-0.065, 0.22, -0.22);
  const body = meshes(b, 'weapon_mesh');
  const weapon = new THREE.Group();
  weapon.name = 'weapon';
  weapon.add(body, ret);
  weapon.add(marker('muzzle', 0, 0.095, -0.86), marker('sight', -0.065, 0.22, -0.24), marker('ejection', 0, 0.095, 0.2));
  weapon.add(rightArm({ wrist: v(0.012, -0.112, 0.07), slant: -0.36 }));
  const arm = leftArm(v(-0.035, -0.03, -0.31), 0.025, 0.085);
  const mb = bucket();
  add(mb, cylZ(0.045, 0.045, 0.5, 12), 0x5b6146, 'soft', v(0, 0, 0));
  add(mb, new THREE.ConeGeometry(0.045, 0.12, 12).rotateX(-Math.PI / 2), 0x8a2a20, 'soft', v(0, 0, -0.31));
  for (let i = 0; i < 4; i++) add(mb, box(0.004, 0.05, 0.07), C.dark, 'hard', v(Math.cos(i * Math.PI / 2) * 0.05, Math.sin(i * Math.PI / 2) * 0.05, 0.2));
  const missile = meshes(mb, 'missile');
  missile.name = 'missile'; missile.visible = false;
  missile.position.set(0.035, 0.09, -0.12);
  arm.add(missile);
  weapon.add(arm);
  const root = new THREE.Group();
  root.name = 'vm_skylance';
  root.add(weapon);
  return root;
}

/**
 * RPG-7 style bazooka (online armory): olive tube with two wooden heat guards, flared blast cone,
 * optical sight on the left, a loaded warhead (bulb + cone) sticking out of the front. Grips sit
 * where the Skylance's do, so the same hand poses and reload clip fit it.
 */
export function buildBazooka(): THREE.Group {
  const b = bucket();
  const TUBE = 0x3f4730, WOOD = 0x7a4f2a, WARHEAD = 0x56603f;
  add(b, cylZ(0.046, 0.046, 0.86, 18), TUBE, 'soft', v(0, 0.095, -0.32));                  // tube (rear ends just behind the grip)
  add(b, cylZ(0.056, 0.056, 0.2, 18), WOOD, 'soft', v(0, 0.095, -0.1));                    // rear heat guard
  add(b, cylZ(0.058, 0.058, 0.14, 18), WOOD, 'soft', v(0, 0.095, -0.48));                  // front heat guard
  add(b, new THREE.CylinderGeometry(0.066, 0.046, 0.1, 18).rotateX(Math.PI / 2), TUBE, 'soft', v(0, 0.095, 0.15)); // blast cone (flares to the rear)
  add(b, cylZ(0.05, 0.05, 0.03, 18), C.black, 'hard', v(0, 0.095, -0.75));                // muzzle ring
  for (const z of [-0.62, -0.2, 0.1]) add(b, cylZ(0.051, 0.051, 0.018, 18), C.black, 'hard', v(0, 0.095, z)); // bands
  // optical sight on the left (the eye looks along it under ADS)
  add(b, box(0.03, 0.05, 0.2), C.dark, 'hard', v(-0.07, 0.17, -0.18));
  add(b, cylZ(0.016, 0.016, 0.07, 12), C.black, 'hard', v(-0.07, 0.205, -0.08));
  add(b, box(0.05, 0.006, 0.04), C.black, 'hard', v(-0.07, 0.244, -0.24));
  for (const sx of [-1, 1]) add(b, box(0.006, 0.05, 0.04), C.black, 'hard', v(-0.07 + sx * 0.022, 0.22, -0.24));
  add(b, box(0.03, 0.035, 0.1), C.dark, 'hard', v(0, 0.03, -0.02));                         // grip mount
  add(b, box(0.028, 0.095, 0.036), WOOD, 'soft', v(0, -0.058, 0.012), [-0.36, 0, 0]);       // pistol grip
  add(b, box(0.006, 0.006, 0.055), C.gun, 'hard', v(0, -0.036, -0.045));                    // trigger
  add(b, box(0.03, 0.09, 0.035), WOOD, 'soft', v(0, 0.005, -0.31), [0.15, 0, 0]);           // fore-grip
  const reticle = bucket();
  add(reticle, new THREE.TorusGeometry(0.008, 0.0008, 3, 4), 0xff6a3a, 'glow', undefined, [0, 0, Math.PI / 4]);
  add(reticle, new THREE.SphereGeometry(0.0012, 6, 4), 0xff6a3a, 'glow');
  const ret = meshes(reticle, 'reticle');
  ret.position.set(-0.07, 0.22, -0.26);
  // loaded warhead in the muzzle
  const wb = bucket();
  add(wb, cylZ(0.03, 0.03, 0.14, 12), WARHEAD, 'soft', v(0, 0, 0.0));
  add(wb, new THREE.SphereGeometry(0.064, 14, 10).scale(1, 1, 1.25), WARHEAD, 'soft', v(0, 0, -0.13));
  add(wb, new THREE.ConeGeometry(0.064, 0.15, 14).rotateX(-Math.PI / 2), WARHEAD, 'soft', v(0, 0, -0.27));
  add(wb, cylZ(0.01, 0.01, 0.05, 8), C.gun, 'hard', v(0, 0, -0.37));                         // fuze tip
  const warhead = meshes(wb, 'warhead');
  warhead.name = 'warhead';
  warhead.position.set(0, 0.095, -0.82);
  const body = meshes(b, 'weapon_mesh');
  const weapon = new THREE.Group();
  weapon.name = 'weapon';
  weapon.add(body, ret, warhead);
  weapon.add(marker('muzzle', 0, 0.095, -0.92), marker('sight', -0.07, 0.22, -0.28), marker('ejection', 0, 0.095, 0.2));
  weapon.add(rightArm({ wrist: v(0.012, -0.112, 0.07), slant: -0.36 }));
  const arm = leftArm(v(-0.035, -0.03, -0.31), 0.025, 0.085);
  // the spare warhead the left hand brings up on reload
  const mb = bucket();
  add(mb, cylZ(0.03, 0.03, 0.3, 12), WARHEAD, 'soft', v(0, 0, 0.05));
  add(mb, new THREE.SphereGeometry(0.07, 12, 8).scale(1, 1, 1.25), WARHEAD, 'soft', v(0, 0, -0.16));
  add(mb, new THREE.ConeGeometry(0.07, 0.15, 12).rotateX(-Math.PI / 2), WARHEAD, 'soft', v(0, 0, -0.31));
  const missile = meshes(mb, 'missile');
  missile.name = 'missile'; missile.visible = false;
  missile.position.set(0.035, 0.09, -0.12);
  arm.add(missile);
  weapon.add(arm);
  const root = new THREE.Group();
  root.name = 'vm_bazooka';
  root.add(weapon);
  return root;
}

/** Muzzle flash: two crossed additive quads with a star texture. */
export function buildMuzzleFlash(): THREE.Group {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  rg.addColorStop(0, 'rgba(255,250,220,1)'); rg.addColorStop(0.25, 'rgba(255,190,90,0.9)'); rg.addColorStop(1, 'rgba(255,120,30,0)');
  g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
  g.globalCompositeOperation = 'destination-in';
  g.beginPath();
  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2, r = i % 2 ? 12 : 32; g.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r); }
  g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  const grp = new THREE.Group();
  grp.name = 'flash';
  const front = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.11), mat);
  const side = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.07), mat);
  side.rotation.y = Math.PI / 2; side.position.z = -0.04;
  const top = side.clone(); top.rotation.set(Math.PI / 2, 0, Math.PI / 2);
  grp.add(front, side, top);
  grp.visible = false;
  return grp;
}
