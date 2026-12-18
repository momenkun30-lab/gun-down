// Visual build of Airbase KESTREL from the layout data. Static geometry is merged per
// material (one draw call each); repeated decor is instanced. Render meshes are never
// used for collision — rapier uses the primitive colliders.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { boxQuaternion } from './geom';
import type { BoxCollider, Collider, WorldLayout } from './layout-types';
import { type MatKey, Surfaces, TILE } from './surfaces';
import { buildKits, KIT_FOR_GROUP } from './kits';

interface Part { group: string; geom: THREE.BufferGeometry }

export interface Searchlight { pos: THREE.Vector3; baseYaw: number; sweep: number; speed: number }

export class WorldView {
  readonly root = new THREE.Group();
  private parts = new Map<MatKey, Part[]>();
  private merged = new Map<MatKey, THREE.Mesh>();
  private hidden = new Set<string>();
  private kitColliders = new Map<string, BoxCollider[]>();
  private kitMeshes = new Map<string, THREE.InstancedMesh[]>();
  private kitIndex = new Map<string, { mesh: THREE.InstancedMesh; indices: number[] }>();
  readonly searchlights: Searchlight[] = [];
  readonly runwayLights: THREE.InstancedMesh;
  private tmpM = new THREE.Matrix4();
  private tmpQ = new THREE.Quaternion();
  private tmpS = new THREE.Vector3(1, 1, 1);
  private tmpP = new THREE.Vector3();

  /**
   * `primary`: the first base (KESTREL) also owns the shared desert floor, the distant hills and
   * the runway markings / lights. A second base (NILE) builds only its own structures and surfaces.
   */
  constructor(private layout: WorldLayout, private surfaces: Surfaces, shadows: boolean, primary = true) {
    this.root.name = primary ? 'world' : `world_${layout.name}`;
    for (const c of layout.colliders) this.addCollider(c);
    this.buildKitInstances(shadows);
    this.addHangarRoofs();
    this.addTowerDetails();
    this.addGroundAndSurfaces(primary);
    this.addBerms();
    this.addFence();
    if (primary) { this.addDistantHills(); this.addMarkings(); }
    this.runwayLights = primary ? this.addRunwayLights() : new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 0);
    for (const key of this.parts.keys()) this.rebuild(key, shadows);
  }

  /** Hides the instanced prop drawn for one collider (destroyed barrels). */
  hideKitCollider(id: string): void {
    const rec = this.kitIndex.get(id);
    if (!rec) return;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const i of rec.indices) rec.mesh.setMatrixAt(i, zero);
    rec.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Hide greybox geometry for a dressing group (once its model has loaded). */
  hideGroup(group: string, shadows: boolean): void {
    this.hidden.add(group);
    for (const m of this.kitMeshes.get(group) ?? []) m.visible = false;
    for (const [key, parts] of this.parts) if (parts.some(p => p.group === group)) this.rebuild(key, shadows);
  }

  /** Gate leaves and barrier arms shown (closed) or hidden (the online map opens every gate). */
  setGatesOpen(ids: string[], open: boolean, shadows: boolean): void {
    const keys = new Set<MatKey>();
    for (const id of ids) {
      const grp = `gate_leaf_${id}`;
      if (open === this.hidden.has(grp)) continue;
      if (open) this.hidden.add(grp); else this.hidden.delete(grp);
      for (const [key, parts] of this.parts) if (parts.some(p => p.group === grp)) keys.add(key);
    }
    for (const k of keys) this.rebuild(k, shadows);
  }
  /** Gate ids of this base. */
  get gateIds(): string[] { return this.layout.spawnGates.map(g => g.id); }

  private rebuild(key: MatKey, shadows: boolean): void {
    const old = this.merged.get(key);
    if (old) { this.root.remove(old); old.geometry.dispose(); }
    const geoms = (this.parts.get(key) ?? []).filter(p => !this.hidden.has(p.group)).map(p => p.geom);
    if (!geoms.length) return;
    const g = mergeGeometries(geoms, false);
    if (!g) throw new Error(`merge failed for ${key}`);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.surfaces.get(key));
    mesh.name = `static_${key}`;
    mesh.matrixAutoUpdate = false;
    const isGround = key === 'sand' || key === 'asphalt' || key === 'apron' || key === 'berm';
    mesh.castShadow = shadows && !isGround && key !== 'glass';
    mesh.receiveShadow = shadows && key !== 'glass';
    if (key === 'glass') mesh.renderOrder = 2;
    this.root.add(mesh);
    this.merged.set(key, mesh);
  }

  private push(key: MatKey, group: string, geom: THREE.BufferGeometry): void {
    let list = this.parts.get(key);
    if (!list) { list = []; this.parts.set(key, list); }
    list.push({ group, geom });
  }

  // ------------------------------------------------------------------ colliders → greybox

  private addCollider(c: Collider): void {
    const group = c.group ?? c.mat;
    if (c.mat === 'invisible' || c.id === 'tower_cab' || c.id === 'tower_cab_roof') return;
    if (c.kind === 'box' && !c.ramp && KIT_FOR_GROUP[group]) {
      let list = this.kitColliders.get(group);
      if (!list) { list = []; this.kitColliders.set(group, list); }
      list.push(c);
      return;
    }
    if (c.kind === 'cyl') {
      const g = new THREE.CylinderGeometry(c.r, c.r, c.hh * 2, 28, 1, false);
      scaleUv(g, (2 * Math.PI * c.r) / TILE[c.mat], (c.hh * 2) / TILE[c.mat]);
      colorize(g, tint(c));
      g.translate(c.c.x, c.c.y, c.c.z);
      this.push(c.mat, group, g);
      // tank roof ring + ladder cage hint
      if (c.mat === 'fuelTank') {
        const ring = new THREE.CylinderGeometry(c.r + 0.06, c.r + 0.06, 0.25, 28, 1, true);
        colorize(ring, new THREE.Color(0x8b8f88));
        scaleUv(ring, 4, 0.1);
        ring.translate(c.c.x, c.c.y + c.hh - 0.2, c.c.z);
        this.push('metal', group, ring);
      }
      return;
    }
    if (c.ramp) { this.addRamp(c); return; }
    const g = worldBox(c.h.x * 2, c.h.y * 2, c.h.z * 2, TILE[c.mat]);
    colorize(g, tint(c));
    this.place(g, c);
    this.push(c.mat, group, g);
  }

  private place(g: THREE.BufferGeometry, c: BoxCollider, extraOffset?: THREE.Vector3): void {
    const q = boxQuaternion(c.yaw, c.pitch);
    this.tmpQ.set(q.x, q.y, q.z, q.w);
    this.tmpP.set(c.c.x, c.c.y, c.c.z);
    if (extraOffset) this.tmpP.add(extraOffset);
    this.tmpM.compose(this.tmpP, this.tmpQ, this.tmpS);
    g.applyMatrix4(this.tmpM);
  }

  /** Metal ramps render as open stairs with stringers and handrails; concrete ramps as a slab. */
  private addRamp(c: BoxCollider): void {
    const group = c.group ?? 'ramp';
    if (c.mat === 'concrete') {
      const g = worldBox(c.h.x * 2, c.h.y * 2, c.h.z * 2, TILE.concrete);
      colorize(g, new THREE.Color(0xd2cbbd));
      this.place(g, c);
      this.push('concrete', group, g);
      // curb rails
      for (const s of [-1, 1]) {
        const r = worldBox(0.12, 0.25, c.h.z * 2, 2);
        colorize(r, new THREE.Color(0xc8c0b0));
        const q = boxQuaternion(c.yaw, c.pitch);
        const off = new THREE.Vector3(s * (c.h.x - 0.06), c.h.y + 0.12, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
        this.place(r, c, off);
        this.push('concrete', group, r);
      }
      return;
    }
    const q = boxQuaternion(c.yaw, c.pitch);
    const quat = new THREE.Quaternion(q.x, q.y, q.z, q.w);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    const along = new THREE.Vector3(0, 0, 1).applyQuaternion(quat);
    const center = new THREE.Vector3(c.c.x, c.c.y, c.c.z);
    const topStart = center.clone().addScaledVector(up, c.h.y).addScaledVector(along, -c.h.z);
    const topEnd = center.clone().addScaledVector(up, c.h.y).addScaledVector(along, c.h.z);
    const rise = topEnd.y - Math.max(0, topStart.y);
    const steps = Math.max(2, Math.ceil(rise / 0.22));
    const horiz = new THREE.Vector3(topEnd.x - topStart.x, 0, topEnd.z - topStart.z);
    const run = horiz.length();
    horiz.normalize();
    const yaw = c.yaw;
    const metal = new THREE.Color(0x5d6253);
    // treads: tread i sits at height y_i and spans to where the ramp line reaches y_(i+1)
    const tAtY = (y: number) => (y - topStart.y) / (topEnd.y - topStart.y);
    for (let i = 1; i < steps; i++) {
      const y = (rise * i) / steps;
      const t0 = tAtY(y), t1 = tAtY(Math.min(topEnd.y, (rise * (i + 1)) / steps));
      const depth = Math.max(0.2, (t1 - t0) * run + 0.04);
      const mid = (t0 + t1) / 2;
      const g = worldBox(c.h.x * 2, 0.06, depth, 1.5);
      colorize(g, metal);
      g.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw));
      g.translate(topStart.x + horiz.x * mid * run, y - 0.03, topStart.z + horiz.z * mid * run);
      this.push('metal', c.group ?? 'ramp', g);
    }
    // stringers and handrails
    for (const s of [-1, 1]) {
      const side = new THREE.Vector3(s * (c.h.x + 0.03), 0, 0).applyQuaternion(quat);
      const stringer = worldBox(0.06, 0.3, c.h.z * 2, 2);
      colorize(stringer, metal);
      this.place(stringer, c, side.clone().addScaledVector(up, 0.02));
      this.push('metal', group, stringer);
      const rail = worldBox(0.05, 0.05, c.h.z * 2, 2);
      colorize(rail, new THREE.Color(0xb9a24a));
      this.place(rail, c, side.clone().add(new THREE.Vector3(0, 1.0, 0)));
      this.push('metal', group, rail);
      const posts = Math.ceil((c.h.z * 2) / 1.6);
      for (let k = 0; k <= posts; k++) {
        const t = k / posts;
        const p = topStart.clone().lerp(topEnd, t).add(side);
        if (p.y < 0.05) continue;
        const post = worldBox(0.05, 1.0, 0.05, 1);
        colorize(post, new THREE.Color(0xb9a24a));
        post.translate(p.x, p.y + 0.5, p.z);
        this.push('metal', group, post);
      }
    }
  }

  // ------------------------------------------------------------------ instanced prop kits

  private buildKitInstances(shadows: boolean): void {
    const kits = buildKits();
    const m = new THREE.Matrix4(), r = new THREE.Matrix4(), o = new THREE.Matrix4(), sc = new THREE.Matrix4();
    // collect per kit, remembering which collider group each instance came from
    const perKit = new Map<string, { group: string; mats: THREE.Matrix4[]; ids: string[] }[]>();
    for (const [group, list] of this.kitColliders) {
      const kitName = KIT_FOR_GROUP[group];
      const kit = kits[kitName];
      const mats: THREE.Matrix4[] = [];
      const ids: string[] = [];
      for (const c of list) {
        let W = c.h.x * 2, D = c.h.z * 2;
        const H = c.h.y * 2;
        let yaw = c.yaw;
        if (D > W && kit.d < kit.w) { yaw += Math.PI / 2; const t = W; W = D; D = t; }
        const n = kit.segment ? Math.max(1, Math.round(W / kit.w)) : 1;
        for (let i = 0; i < n; i++) {
          const ox = -W / 2 + ((i + 0.5) * W) / n;
          m.makeTranslation(c.c.x, c.c.y - c.h.y, c.c.z);
          r.makeRotationY(yaw);
          o.makeTranslation(ox, 0, 0);
          sc.makeScale(W / n / kit.w, H / kit.h, D / kit.d);
          mats.push(m.clone().multiply(r).multiply(o).multiply(sc));
          ids.push(c.id);
        }
      }
      let arr = perKit.get(kitName);
      if (!arr) { arr = []; perKit.set(kitName, arr); }
      arr.push({ group, mats, ids });
    }
    // one InstancedMesh per (kit, group) so a dressing model can hide a group later
    for (const [kitName, groups] of perKit) {
      const kit = kits[kitName];
      for (const { group, mats, ids } of groups) {
        if (!mats.length) continue;
        const inst = new THREE.InstancedMesh(kit.geom, this.surfaces.get(kit.mat), mats.length);
        mats.forEach((mm, i) => {
          inst.setMatrixAt(i, mm);
          let rec = this.kitIndex.get(ids[i]);
          if (!rec) { rec = { mesh: inst, indices: [] }; this.kitIndex.set(ids[i], rec); }
          rec.indices.push(i);
        });
        inst.instanceMatrix.needsUpdate = true;
        inst.computeBoundingSphere();
        inst.castShadow = shadows;
        inst.receiveShadow = shadows;
        inst.name = `kit_${kitName}_${group}`;
        this.root.add(inst);
        let list = this.kitMeshes.get(group);
        if (!list) { list = []; this.kitMeshes.set(group, list); }
        list.push(inst);
      }
    }
  }

  // ------------------------------------------------------------------ landmark details

  /** Arched corrugated roof, gables, interior trusses and wall bracing (hangar reference). */
  private addHangarRoofs(): void {
    for (const c of this.layout.colliders) {
      if (c.kind !== 'box' || !c.id.endsWith('_roof') || !c.group?.startsWith('hangar')) continue;
      const g = c.group;
      const hw = c.h.x, hd = c.h.z;               // local half width (X) / depth (Z)
      const wallTop = c.c.y - c.h.y;
      const rise = 3.4, segs = 18, half = hw + 0.25;
      const toWorld = new THREE.Matrix4().makeRotationY(c.yaw).setPosition(c.c.x, 0, c.c.z);
      const add = (key: MatKey, geom: THREE.BufferGeometry) => { geom.applyMatrix4(toWorld); this.push(key, g, geom); };
      const pos: number[] = [], uv: number[] = [], idx: number[] = [];
      let arc = 0, prevX = half, prevY = wallTop;
      for (let i = 0; i <= segs; i++) {
        const th = (i / segs) * Math.PI;
        const x = Math.cos(th) * half, y = wallTop + Math.sin(th) * rise;
        if (i > 0) arc += Math.hypot(x - prevX, y - prevY);
        prevX = x; prevY = y;
        pos.push(x, y, -hd - 0.3, x, y, hd + 0.3);
        uv.push(arc / TILE.hangar, 0, arc / TILE.hangar, (hd * 2 + 0.6) / TILE.hangar);
      }
      for (let i = 0; i < segs; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
      const roof = indexed(pos, uv, idx);
      colorize(roof, new THREE.Color(0x8f9a9c));
      add('hangar', roof);
      for (const z of [-hd, hd]) {
        const gp: number[] = [0, wallTop, z], guv: number[] = [0.5, 0], gi: number[] = [];
        for (let i = 0; i <= segs; i++) {
          const th = (i / segs) * Math.PI;
          gp.push(Math.cos(th) * (half - 0.25), wallTop + Math.sin(th) * rise * 0.98, z);
          guv.push((Math.cos(th) * half) / TILE.hangar, (Math.sin(th) * rise) / TILE.hangar);
          if (i > 0) gi.push(0, i, i + 1);
        }
        const gable = indexed(gp, guv, gi);
        colorize(gable, new THREE.Color(0x7d898b));
        add('hangar', gable);
      }
      const steel = new THREE.Color(0x4b5148);
      // arch ribs (trusses) every 4 m, columns + X-bracing on the side walls
      for (let z = -hd + 2; z <= hd - 1.9; z += 4) {
        for (let i = 0; i < 12; i++) {
          const t0 = (i / 12) * Math.PI, t1 = ((i + 1) / 12) * Math.PI;
          const x0 = Math.cos(t0) * (half - 0.45), y0 = wallTop - 0.2 + Math.sin(t0) * (rise - 0.3);
          const x1 = Math.cos(t1) * (half - 0.45), y1 = wallTop - 0.2 + Math.sin(t1) * (rise - 0.3);
          const len = Math.hypot(x1 - x0, y1 - y0);
          const rib = worldBox(len + 0.05, 0.35, 0.18, 1);
          colorize(rib, steel);
          rib.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.atan2(y1 - y0, x1 - x0)).setPosition((x0 + x1) / 2, (y0 + y1) / 2, z));
          add('metal', rib);
        }
        const tie = worldBox(half * 2 - 1, 0.12, 0.12, 1);
        colorize(tie, steel);
        tie.translate(0, wallTop - 0.4, z);
        add('metal', tie);
        for (const s of [-1, 1]) {
          const col = worldBox(0.3, wallTop, 0.3, 1);
          colorize(col, steel);
          col.translate(s * (hw - 0.6), wallTop / 2, z);
          add('metal', col);
        }
      }
      for (let z = -hd + 2; z < hd - 5.9; z += 4) for (const s of [-1, 1]) for (const dir of [-1, 1]) {
        const len = Math.hypot(4, wallTop - 1);
        const brace = worldBox(0.08, len, 0.08, 1);
        colorize(brace, steel);
        brace.applyMatrix4(new THREE.Matrix4().makeRotationX(dir * Math.atan2(4, wallTop - 1)).setPosition(s * (hw - 0.5), wallTop / 2 + 0.3, z + 2));
        add('metal', brace);
      }
      // front details: dark sign panel, two vents and a flood lamp on the gable
      const panel = worldBox(4, 1.2, 0.1, 4);
      colorize(panel, new THREE.Color(0x26292b));
      panel.translate(0, 7.3, hd + 0.06);
      add('metal', panel);
      for (const vx of [-5.5, 5.5]) {
        const vent = worldBox(0.9, 0.7, 0.12, 1);
        colorize(vent, new THREE.Color(0x3a3e3a));
        vent.translate(vx, wallTop + 1.4, hd + 0.08);
        add('metal', vent);
      }
      const lamp = worldBox(0.5, 0.3, 0.3, 1);
      colorize(lamp, new THREE.Color(0x222222));
      lamp.translate(-2.6, wallTop + 0.6, hd + 0.15);
      add('metal', lamp);
    }
  }

  /** Brutalist tower: octagonal glass cab, balcony with railing, antennas and dishes (tower reference). */
  private addTowerDetails(): void {
    const cab = this.layout.colliders.find(c => c.id === 'tower_cab') as BoxCollider | undefined;
    const body = this.layout.colliders.find(c => c.id === 'tower_body') as BoxCollider | undefined;
    if (!cab || !body) return;
    const frame = new THREE.Color(0x5d6152);
    const cx = cab.c.x, cz = cab.c.z;
    const y0 = cab.c.y - cab.h.y, y1 = cab.c.y + cab.h.y;
    // balcony slab overhanging the body + brackets + railing
    const top = body.c.y + body.h.y;
    const slab = worldBox(body.h.x * 2 + 2, 0.3, body.h.z * 2 + 2, 3);
    colorize(slab, new THREE.Color(0xbdb6a8));
    slab.translate(body.c.x, top - 0.15, body.c.z);
    this.push('concrete', 'tower', slab);
    const R = body.h.x + 1 - 0.05;
    for (const [sx, sz, w, d] of [[0, -1, R * 2, 0.05], [0, 1, R * 2, 0.05], [-1, 0, 0.05, R * 2], [1, 0, 0.05, R * 2]] as const) {
      for (const hgt of [0.5, 1.05]) {
        const rail = worldBox(w, 0.05, d, 1);
        colorize(rail, frame);
        rail.translate(body.c.x + sx * R, top + hgt, body.c.z + sz * R);
        this.push('metal', 'tower', rail);
      }
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const post = worldBox(0.05, 1.05, 0.05, 1);
      colorize(post, frame);
      post.translate(body.c.x + Math.sign(Math.round(Math.cos(a) * 10)) * R, top + 0.52, body.c.z + Math.sign(Math.round(Math.sin(a) * 10)) * R);
      this.push('metal', 'tower', post);
    }
    // octagonal cab: sill, slanted glass, mullions, flared roof
    const rB = cab.h.x * 1.08, rT = cab.h.x * 1.25;
    const sill = new THREE.CylinderGeometry(rB + 0.1, rB + 0.1, 0.5, 8);
    scaleUv(sill, 3, 0.3); colorize(sill, new THREE.Color(0xc8c1b2));
    sill.rotateY(Math.PI / 8); sill.translate(cx, y0 + 0.25, cz);
    this.push('concrete', 'tower', sill);
    const glass = new THREE.CylinderGeometry(rT, rB, y1 - y0 - 0.5, 8, 1, true);
    colorize(glass, new THREE.Color(0xffffff));
    glass.rotateY(Math.PI / 8); glass.translate(cx, (y0 + 0.5 + y1) / 2, cz);
    this.push('glass', 'tower', glass);
    const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), dirV = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      const phi = (i / 8) * Math.PI * 2 + Math.PI / 8; // octagon vertex direction (matches the rotated cylinder)
      const sx = Math.sin(phi), sz = Math.cos(phi);
      const p0 = new THREE.Vector3(cx + sx * rB, y0 + 0.5, cz + sz * rB);
      const p1 = new THREE.Vector3(cx + sx * rT, y1, cz + sz * rT);
      dirV.subVectors(p1, p0);
      const m = worldBox(0.1, dirV.length(), 0.1, 1);
      colorize(m, frame);
      q.setFromUnitVectors(up, dirV.clone().normalize());
      m.applyQuaternion(q);
      m.translate((p0.x + p1.x) / 2, (p0.y + p1.y) / 2, (p0.z + p1.z) / 2);
      this.push('metal', 'tower', m);
    }
    const roof = new THREE.CylinderGeometry(rT * 0.8, rT + 0.25, 0.6, 8);
    scaleUv(roof, 3, 0.3); colorize(roof, new THREE.Color(0xb7b0a2));
    roof.rotateY(Math.PI / 8); roof.translate(cx, y1 + 0.3, cz);
    this.push('concrete', 'tower', roof);
    // antennas, lattice mast, radar bar and dishes on the roof
    const mast = worldBox(0.3, 3.2, 0.3, 1); colorize(mast, frame); mast.translate(cx - 0.6, y1 + 2.2, cz - 0.6); this.push('metal', 'tower', mast);
    for (const [ax, az, h] of [[1.4, -1.2, 2.6], [-1.5, 1.1, 2.0], [0.9, 1.4, 3.4]]) {
      const ant = worldBox(0.05, h, 0.05, 1); colorize(ant, frame); ant.translate(cx + ax, y1 + 0.6 + h / 2, cz + az); this.push('metal', 'tower', ant);
    }
    const bar = worldBox(2.4, 0.5, 0.12, 1); colorize(bar, new THREE.Color(0xd8d4c8)); bar.translate(cx + 0.4, y1 + 1.6, cz + 0.4); this.push('metal', 'tower', bar);
    for (const [dx, dz, ry] of [[1.6, 0.2, 0.6], [-1.3, -1.3, -2.3]]) {
      const dish = new THREE.CylinderGeometry(0.45, 0.08, 0.22, 12, 1, true);
      colorize(dish, new THREE.Color(0xe6e4de)); scaleUv(dish, 1, 1);
      dish.rotateX(Math.PI / 2); dish.rotateY(ry); dish.translate(cx + dx, y1 + 1.2, cz + dz);
      this.push('metal', 'tower', dish);
    }
    // doors, windows and AC units (detail only)
    const dark = new THREE.Color(0x24272a);
    const door = worldBox(1.1, 2.1, 0.08, 1); colorize(door, new THREE.Color(0x6f735e)); door.translate(body.c.x + 1.2, 1.05, body.c.z + body.h.z + 0.04); this.push('metal', 'tower', door);
    for (const wy of [3.2, 5.8]) {
      const win = worldBox(0.6, 1.1, 0.08, 1); colorize(win, dark); win.translate(body.c.x + 1.6, wy, body.c.z + body.h.z + 0.04); this.push('metal', 'tower', win);
    }
    for (const ax of [-1.2, 0]) {
      const ac = worldBox(0.9, 0.7, 0.35, 1); colorize(ac, new THREE.Color(0xdedbd2)); ac.translate(body.c.x + ax, top + 0.35, body.c.z + body.h.z + 0.6); this.push('metal', 'tower', ac);
    }
    const annex = this.layout.colliders.find(c => c.id === 'annex') as BoxCollider | undefined;
    if (annex) {
      const ad = worldBox(1.1, 2.1, 0.08, 1); colorize(ad, new THREE.Color(0x6f735e)); ad.translate(annex.c.x - 1, 1.05, annex.c.z + annex.h.z + 0.04); this.push('metal', 'tower', ad);
    }
    // searchlights: tower balcony, annex roof, fuel canopy
    const canopy = this.layout.colliders.find(c => c.id === 'fuel_canopy') as BoxCollider | undefined;
    const lights: [number, number, number, number][] = [
      [body.c.x + R - 0.3, top + 1.3, body.c.z + R - 0.3, Math.PI * 0.9],
      [annex ? annex.c.x + annex.h.x - 0.6 : 25, 4.9, annex ? annex.c.z + annex.h.z - 0.6 : -32.6, Math.PI * 0.6],
      [canopy ? canopy.c.x - canopy.h.x + 0.5 : -12.5, 4.2, canopy ? canopy.c.z + canopy.h.z - 0.5 : -33.5, Math.PI * 1.25],
    ];
    for (const [x, y, z, yaw] of lights) {
      const h = worldBox(0.6, 0.45, 0.7, 1);
      colorize(h, new THREE.Color(0x2c2f31));
      h.translate(x, y, z);
      this.push('metal', 'searchlight', h);
      this.searchlights.push({ pos: new THREE.Vector3(x, y + 0.2, z), baseYaw: yaw, sweep: 0.9, speed: 0.22 + this.searchlights.length * 0.07 });
    }
  }

  // ------------------------------------------------------------------ ground

  private addGroundAndSurfaces(primary: boolean): void {
    if (primary) {
      const ground = new THREE.PlaneGeometry(2800, 2800, 1, 1);
      ground.rotateX(-Math.PI / 2);
      scaleUv(ground, 2800 / TILE.sand, 2800 / TILE.sand);
      colorize(ground, new THREE.Color(0xffffff));
      this.push('sand', 'ground', ground);
    }
    const S = this.layout.surfaces;
    const flat = (r: { min: { x: number; z: number }; max: { x: number; z: number } }, key: MatKey, y: number, color: number) => {
      const w = r.max.x - r.min.x, d = r.max.z - r.min.z;
      const g = new THREE.PlaneGeometry(w, d, Math.max(1, Math.round(w / 12)), Math.max(1, Math.round(d / 12)));
      g.rotateX(-Math.PI / 2);
      const p = g.attributes.position, uv = g.attributes.uv;
      const tile = TILE[key as 'apron'];
      for (let i = 0; i < p.count; i++) {
        uv.setXY(i, (p.getX(i) + (r.min.x + r.max.x) / 2) / tile, (p.getZ(i) + (r.min.z + r.max.z) / 2) / tile);
      }
      colorize(g, new THREE.Color(color));
      g.translate((r.min.x + r.max.x) / 2, y, (r.min.z + r.max.z) / 2);
      this.push(key, 'ground', g);
    };
    flat(S.runway, 'asphalt', 0.012, 0xffffff);
    for (const a of S.aprons) flat(a, 'apron', 0.008, 0xffffff);
    for (const p of S.pads) flat(p, 'apron', 0.006, 0xe8e3da);
    // dirt tracks leading out of each gate through the berm cut
    for (const g of this.layout.spawnGates) {
      const along = Math.abs(g.facing.x) > 0.5;
      const len = 40;
      const cxp = g.pos.x - g.facing.x * (len / 2 - 2), czp = g.pos.z - g.facing.z * (len / 2 - 2);
      flat({ min: { x: cxp - (along ? len / 2 : 4), z: czp - (along ? 4 : len / 2) }, max: { x: cxp + (along ? len / 2 : 4), z: czp + (along ? 4 : len / 2) } }, 'dirt', 0.004, 0xd9c8a8);
    }
  }

  /** Earth berms ringing the arena, cut open at each gate (layout reference). */
  private addBerms(): void {
    const B = this.layout.bounds;
    const prof: [number, number][] = [[0, 0], [1.2, 0.7], [4, 3.3], [7.5, 3.6], [12, 0.6], [14, -0.05]];
    const GAP = 6.5; // half-width of the cut at a gate
    const side = (ox: number, oz: number, nx: number, nz: number, tx: number, tz: number, len: number, seed: number, cuts: number[]) => {
      // split [-len/2, len/2] around the cuts
      const spans: [number, number][] = [];
      let start = -len / 2;
      for (const c of [...cuts].sort((a, b) => a - b)) { spans.push([start, c - GAP]); start = c + GAP; }
      spans.push([start, len / 2]);
      const cols = prof.length;
      for (const [a, b] of spans) {
        if (b - a < 1) continue;
        const segs = Math.max(2, Math.ceil((b - a) / 4));
        const pos: number[] = [], uv: number[] = [], idx: number[] = [];
        const startCut = a > -len / 2 + 0.01, endCut = b < len / 2 - 0.01;
        for (let i = 0; i <= segs; i++) {
          const t = a + (i / segs) * (b - a);
          const wob = 1 + 0.12 * Math.sin(t * 0.21 + seed) + 0.08 * Math.sin(t * 0.67 + seed * 2);
          // slope the berm down into each gate cut so the cut has no hollow end
          const tp = Math.max(0.12, Math.min(1, startCut ? (t - a) / 4 : 1, endCut ? (b - t) / 4 : 1));
          for (let k = 0; k < cols; k++) {
            const [d, h] = prof[k];
            const dd = d * (k > 2 ? wob : 1);
            pos.push(ox + nx * dd + tx * t, h * (k > 0 && k < cols - 1 ? wob * tp : 1), oz + nz * dd + tz * t);
            uv.push(t / TILE.sand, dd / TILE.sand);
          }
        }
        for (let i = 0; i < segs; i++) for (let k = 0; k < cols - 1; k++) {
          const p0 = i * cols + k;
          idx.push(p0, p0 + 1, p0 + cols, p0 + 1, p0 + cols + 1, p0 + cols);
        }
        const g = indexed(pos, uv, idx);
        orientUp(g);
        colorize(g, new THREE.Color(0xffffff));
        this.push('berm', 'berm', g);
      }
    };
    const W = B.max.x - B.min.x, D = B.max.z - B.min.z;
    const gates = this.layout.spawnGates;
    const cutsN = gates.filter(g => g.facing.z > 0.5).map(g => g.pos.x);
    const cutsS = gates.filter(g => g.facing.z < -0.5).map(g => -g.pos.x);
    const cutsW = gates.filter(g => g.facing.x > 0.5).map(g => -g.pos.z);
    const cutsE = gates.filter(g => g.facing.x < -0.5).map(g => g.pos.z);
    side(0, B.min.z, 0, -1, 1, 0, W + 30, 1, cutsN);
    side(0, B.max.z, 0, 1, -1, 0, W + 30, 2, cutsS);
    side(B.min.x, 0, -1, 0, 0, -1, D + 30, 3, cutsW);
    side(B.max.x, 0, 1, 0, 0, 1, D + 30, 4, cutsE);
  }

  /** Perimeter fence outside the berms: chain-link, razor-wire coil, barbed outriggers, gates (layout reference). */
  private addFence(): void {
    const B = this.layout.bounds;
    const OFF = 14.5;
    const x0 = B.min.x - OFF, x1 = B.max.x + OFF, z0 = B.min.z - OFF, z1 = B.max.z + OFF;
    const postGeom = new THREE.CylinderGeometry(0.05, 0.055, 3.0, 6);
    colorize(postGeom, new THREE.Color(0x8d918c));
    postGeom.translate(0, 1.5, 0);
    const pts: [number, number][] = [];
    for (let x = x0; x <= x1 + 0.01; x += 3) { pts.push([x, z0]); pts.push([x, z1]); }
    for (let z = z0 + 3; z < z1; z += 3) { pts.push([x0, z]); pts.push([x1, z]); }
    const posts = new THREE.InstancedMesh(postGeom, this.surfaces.get('metal'), pts.length);
    pts.forEach(([x, z], i) => { this.tmpM.makeTranslation(x, 0, z); posts.setMatrixAt(i, this.tmpM); });
    posts.name = 'fence_posts';
    this.root.add(posts);

    const linkMat = new THREE.MeshStandardMaterial({ map: chainLinkTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.6, color: 0xb8bcb8 });
    linkMat.map!.colorSpace = THREE.SRGBColorSpace;
    const wireMat = new THREE.MeshStandardMaterial({ map: razorWireTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.45, metalness: 0.8, color: 0xc9cdcf });
    wireMat.map!.colorSpace = THREE.SRGBColorSpace;
    const link: THREE.BufferGeometry[] = [], wire: THREE.BufferGeometry[] = [];
    const strip = (ax: number, az: number, bx: number, bz: number) => {
      const len = Math.hypot(bx - ax, bz - az);
      const yaw = -Math.atan2(bz - az, bx - ax);
      const place = (g: THREE.BufferGeometry, y: number, tilt = 0) => {
        if (tilt) g.rotateX(tilt);
        g.rotateY(yaw);
        g.translate((ax + bx) / 2, y, (az + bz) / 2);
        return g;
      };
      const panel = new THREE.PlaneGeometry(len, 2.6); scaleUv(panel, len / 1.2, 2.2);
      link.push(place(panel, 1.35));
      // concertina coil: two crossed quads along the top
      for (const t of [0, Math.PI / 2]) {
        const coil = new THREE.PlaneGeometry(len, 0.75); scaleUv(coil, len / 0.9, 1);
        wire.push(place(coil, 3.05, t));
      }
      // barbed-wire outrigger strands (angled outward)
      const barb = new THREE.PlaneGeometry(len, 0.5); scaleUv(barb, len / 2, 1);
      const bv = barb.attributes.uv; for (let i = 0; i < bv.count; i++) bv.setY(i, bv.getY(i) * 0.25 + 0.75);
      wire.push(place(barb, 2.85, 0.7));
    };
    strip(x0, z0, x1, z0); strip(x0, z1, x1, z1); strip(x0, z0, x0, z1); strip(x1, z0, x1, z1);
    const fence = new THREE.Mesh(mergeGeometries(link, false)!, linkMat); fence.name = 'fence_mesh'; this.root.add(fence);
    const wires = new THREE.Mesh(mergeGeometries(wire, false)!, wireMat); wires.name = 'razor_wire'; this.root.add(wires);

    // gates: concrete pillars in the fence line, closed steel gate frames, and red barrier arms at the arena edge
    for (const g of this.layout.spawnGates) {
      const fx = -g.facing.x, fz = -g.facing.z; // outward
      const px = -g.facing.z, pz = g.facing.x;
      const fenceX = Math.abs(fx) > 0.5 ? (fx > 0 ? x1 : x0) : g.pos.x;
      const fenceZ = Math.abs(fz) > 0.5 ? (fz > 0 ? z1 : z0) : g.pos.z;
      for (const s of [-1, 1]) {
        const pil = worldBox(1.4, 3.4, 1.4, TILE.concrete);
        colorize(pil, new THREE.Color(0xd2cbbd));
        pil.translate(fenceX + px * 4.6 * s, 1.7, fenceZ + pz * 4.6 * s);
        this.push('concrete', 'gate', pil);
        // gate leaf frame
        const leafLen = 3.9;
        const along = new THREE.Vector3(px, 0, pz);
        const mid = new THREE.Vector3(fenceX + px * 2 * s, 0, fenceZ + pz * 2 * s);
        for (const y of [0.3, 1.4, 2.6]) {
          const bar = worldBox(Math.abs(px) * leafLen + 0.08, 0.08, Math.abs(pz) * leafLen + 0.08, 1);
          colorize(bar, new THREE.Color(0x777b76));
          bar.translate(mid.x, y, mid.z);
          this.push('metal', `gate_leaf_${g.id}`, bar);
        }
        const diag = worldBox(0.07, Math.hypot(leafLen, 2.3), 0.07, 1);
        colorize(diag, new THREE.Color(0x777b76));
        diag.applyMatrix4(new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(-along.z, 0, along.x), s * Math.atan2(leafLen, 2.3)));
        diag.translate(mid.x, 1.45, mid.z);
        this.push('metal', `gate_leaf_${g.id}`, diag);
      }
      const ax = g.pos.x - g.facing.x * 1.2, az = g.pos.z - g.facing.z * 1.2;
      const arm = worldBox(Math.abs(g.facing.z) > 0.5 ? 6.5 : 0.14, 0.14, Math.abs(g.facing.x) > 0.5 ? 6.5 : 0.14, 1);
      colorize(arm, new THREE.Color(0xc4282f));
      arm.translate(ax, 1.05, az);
      this.push('metal', `gate_leaf_${g.id}`, arm);
    }
  }

  private addDistantHills(): void {
    const segs = 72, rings = 4;
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const n = 0.5 + 0.5 * Math.sin(a * 3 + 1.3) * Math.cos(a * 5 + 0.4) + 0.25 * Math.sin(a * 11);
      for (let r = 0; r <= rings; r++) {
        // the ring of hills stands beyond everything (the online base's perimeter is at 866 m)
        const rad = 960 + r * 110;
        const h = r === 0 || r === rings ? (r === 0 ? -1 : -4) : (22 + n * 70) * Math.sin((r / rings) * Math.PI) * (r === 2 ? 1.35 : 1);
        pos.push(Math.cos(a) * rad, h, Math.sin(a) * rad);
        uv.push((i / segs) * 80, r * 6);
      }
    }
    const cols = rings + 1;
    for (let i = 0; i < segs; i++) for (let r = 0; r < rings; r++) {
      const a = i * cols + r, b = a + 1, c = a + cols, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const g = indexed(pos, uv, idx);
    const n = g.attributes.normal;
    let down = 0;
    for (let i = 0; i < n.count; i++) if (n.getY(i) < 0) down++;
    if (down > n.count / 2) {
      const ix = g.index!;
      for (let i = 0; i < ix.count; i += 3) { const t = ix.getX(i + 1); ix.setX(i + 1, ix.getX(i + 2)); ix.setX(i + 2, t); }
      g.computeVertexNormals();
    }
    colorize(g, new THREE.Color(0xb89a72));
    this.push('berm', 'hills', g);
  }

  private addMarkings(): void {
    const rects: { x: number; z: number; w: number; d: number; c: number }[] = [];
    const W = 0xf2f0ea, Y = 0xe0b020;
    const R = this.layout.surfaces.runway;
    const cz = (R.min.z + R.max.z) / 2, halfW = (R.max.z - R.min.z) / 2;
    for (let x = R.min.x + 12; x < R.max.x - 12; x += 12) rects.push({ x: x + 3, z: cz, w: 6, d: 0.6, c: W });
    rects.push({ x: (R.min.x + R.max.x) / 2, z: cz - halfW + 0.6, w: R.max.x - R.min.x - 4, d: 0.45, c: W });
    rects.push({ x: (R.min.x + R.max.x) / 2, z: cz + halfW - 0.6, w: R.max.x - R.min.x - 4, d: 0.45, c: W });
    for (const end of [-1, 1]) {
      const x = end < 0 ? R.min.x + 4.5 : R.max.x - 4.5;
      for (let k = -3; k <= 3; k++) if (k !== 0) rects.push({ x, z: cz + k * 1.9, w: 5, d: 0.9, c: W });
      for (const tx of [18, 26]) for (const s of [-1, 1]) rects.push({ x: end < 0 ? R.min.x + tx : R.max.x - tx, z: cz + s * 3.6, w: 5, d: 1.2, c: W });
    }
    // taxi lines to the hangars and tower apron
    for (const tx of [-35, 35, 6]) {
      const endZ = tx === 6 ? -26 : -22.5;
      rects.push({ x: tx, z: (R.min.z - 0.5 + endZ) / 2, w: 0.3, d: Math.abs(endZ - (R.min.z - 0.5)), c: Y });
    }
    rects.push({ x: 0, z: R.min.z - 0.5, w: 76, d: 0.3, c: Y });
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, map: wornTexture(), transparent: false, alphaTest: 0.35 });
    mat.map!.colorSpace = THREE.SRGBColorSpace;
    const inst = new THREE.InstancedMesh(g, mat, rects.length);
    const col = new THREE.Color();
    rects.forEach((r, i) => {
      this.tmpM.compose(this.tmpP.set(r.x, 0.02, r.z), this.tmpQ.identity(), new THREE.Vector3(r.w, 1, r.d));
      inst.setMatrixAt(i, this.tmpM);
      inst.setColorAt(i, col.setHex(r.c));
    });
    inst.name = 'runway_markings';
    inst.receiveShadow = true;
    this.root.add(inst);

    // runway designators as decals
    const numMat = new THREE.MeshStandardMaterial({ map: designatorTexture(), transparent: false, alphaTest: 0.5, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    numMat.map!.colorSpace = THREE.SRGBColorSpace;
    const quads: THREE.BufferGeometry[] = [];
    for (const [end, u0] of [[-1, 0], [1, 0.5]] as const) {
      const q = new THREE.PlaneGeometry(9, 9 * 0.5 * 2);
      const uv = q.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, u0 + uv.getX(i) * 0.5);
      q.rotateX(-Math.PI / 2);
      q.rotateY(end < 0 ? -Math.PI / 2 : Math.PI / 2); // readable to aircraft landing toward the far end
      q.translate(end < 0 ? R.min.x + 11.5 : R.max.x - 11.5, 0.021, cz);
      quads.push(q);
    }
    const nums = new THREE.Mesh(mergeGeometries(quads, false)!, numMat);
    nums.name = 'runway_designators';
    nums.receiveShadow = true;
    this.root.add(nums);
  }

  private addRunwayLights(): THREE.InstancedMesh {
    const R = this.layout.surfaces.runway;
    const pts: [number, number][] = [];
    for (let x = R.min.x + 2; x <= R.max.x - 2; x += 8) { pts.push([x, R.min.z - 0.4]); pts.push([x, R.max.z + 0.4]); }
    const g = new THREE.BoxGeometry(0.22, 0.16, 0.22);
    g.translate(0, 0.08, 0);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffc46b });
    const inst = new THREE.InstancedMesh(g, mat, pts.length);
    pts.forEach(([x, z], i) => { this.tmpM.makeTranslation(x, 0, z); inst.setMatrixAt(i, this.tmpM); });
    inst.name = 'runway_lights';
    this.root.add(inst);
    return inst;
  }
}

// ------------------------------------------------------------------ geometry helpers

/** Box with UVs scaled to world metres so textures tile at a constant density. */
export function worldBox(w: number, h: number, d: number, tile: number): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  // face order: +x, -x, +y, -y, +z, -z (4 verts each)
  const dims: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) {
    const i = f * 4 + v;
    uv.setXY(i, (uv.getX(i) * dims[f][0]) / tile, (uv.getY(i) * dims[f][1]) / tile);
  }
  g.clearGroups();
  return g;
}

function scaleUv(g: THREE.BufferGeometry, su: number, sv: number): void {
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  g.clearGroups();
}

export function colorize(g: THREE.BufferGeometry, c: THREE.Color): void {
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
}

function indexed(pos: number[], uv: number[], idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function orientUp(g: THREE.BufferGeometry): void {
  const n = g.attributes.normal;
  let down = 0;
  for (let i = 0; i < n.count; i++) if (n.getY(i) < -0.1) down++;
  if (down > n.count / 4) {
    const ix = g.index!;
    for (let i = 0; i < ix.count; i += 3) { const t = ix.getX(i + 1); ix.setX(i + 1, ix.getX(i + 2)); ix.setX(i + 2, t); }
    g.computeVertexNormals();
  }
}

function razorWireTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 64);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  // overlapping coil loops (upper 3/4) and barbed strands (bottom 1/4)
  for (let i = -1; i < 9; i++) { ctx.beginPath(); ctx.ellipse(i * 16 + 8, 24, 14, 22, 0.35, 0, Math.PI * 2); ctx.stroke(); }
  for (const y of [52, 58]) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(128, y); ctx.stroke();
    for (let x = 6; x < 128; x += 16) { ctx.beginPath(); ctx.moveTo(x - 3, y - 3); ctx.lineTo(x + 3, y + 3); ctx.moveTo(x + 3, y - 3); ctx.lineTo(x - 3, y + 3); ctx.stroke(); }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const CONTAINER_TINTS = [0x8c3b2a, 0x9b7a4c, 0x4f6670, 0x5f6b45, 0xa1a39a, 0x7a3a3a];
const CRATE_TINTS = [0xffffff, 0xe6e2d0, 0xcfd6b8, 0xf0e2c4];

function tint(c: Collider): THREE.Color {
  const h = hash(c.id);
  switch (c.mat) {
    case 'container': return new THREE.Color(CONTAINER_TINTS[h % CONTAINER_TINTS.length]);
    case 'crate': return new THREE.Color(CRATE_TINTS[h % CRATE_TINTS.length]);
    case 'metal': return new THREE.Color(c.group === 'barrels' ? 0xa6352b : c.group === 'tanker' ? 0xcfcab8 : 0xffffff);
    case 'tWall': case 'barrier': case 'concrete': case 'sandbag': {
      const v = 0.9 + ((h % 1000) / 1000) * 0.12;
      return new THREE.Color(v, v, v * 0.98);
    }
    default: return new THREE.Color(0xffffff);
  }
}

function chainLinkTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 64, 64);
  ctx.strokeStyle = 'rgba(255,255,255,1)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, 32); ctx.lineTo(32, 0); ctx.lineTo(64, 32); ctx.lineTo(32, 64); ctx.closePath();
  ctx.moveTo(-32, 32); ctx.lineTo(0, 0);
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function wornTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 128, 128);
  const img = ctx.getImageData(0, 0, 128, 128);
  let s = 99;
  for (let i = 0; i < img.data.length; i += 4) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const v = s / 4294967296;
    img.data[i + 3] = v < 0.12 ? 0 : 255; // pitted paint
    const g = 225 + v * 30;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = g;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function designatorTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 256);
  ctx.fillStyle = '#f2f0ea';
  ctx.font = 'bold 200px "Arial Narrow", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('09', 128, 136);
  ctx.fillText('27', 384, 136);
  const t = new THREE.CanvasTexture(c);
  return t;
}
