// First-person view model: one slot per weapon (model + clip map), played through an
// AnimationMixer, with code springs layered on top: sway, bob, recoil kick (+ bolt cycle),
// ADS alignment to the sight, sprint lowering and landing dip. Rendered in its own pass with a
// fixed field of view, so the forearms always run off the bottom of the screen whatever the
// world FOV (60–110) or aspect ratio (4:3–21:9).
import * as THREE from 'three';
import { swapWhenReady } from '../world/AssetRegistry';
import { attachGloveHands, gloveIndexTip } from './vm-hands';
import { KnifeRig } from './knife';
import { skinCarbine, skinLmg, skinBazooka, skinShotgun, skinGrenades, ringInHand } from './vm-glb';
import { buildBazooka, buildCarbine, buildFragRig, buildMuzzleFlash, buildShotgun, buildSkylance, INDEX_TIP, ringInHandR } from './vm-models';
import { carbineClips, type ClipDef, type ClipEvent, fragClips, shotgunClips, skylanceClips } from './vm-clips';
import { WEAPONS } from './weapon-defs';

export type WeaponId = 'carbine' | 'shotgun' | 'skylance' | 'bazooka' | 'lmg';
/** View-model slots: the two weapons and the grenade-throw hands. */
export type SlotId = WeaponId | 'frag';

/** Anything that provides these nodes and clips can be a view model (GLB or code-built). */
export interface ViewModelSlot {
  id: SlotId;
  root: THREE.Object3D;
  clips: Record<string, ClipDef>;
  mixer: THREE.AnimationMixer;
  weapon: THREE.Object3D;
  muzzle: THREE.Object3D;
  sight: THREE.Object3D;
  ejection: THREE.Object3D;
  bolt: THREE.Object3D | null;
  flash: THREE.Group;
  /** Root position that puts the sight on the camera axis. */
  adsPos: THREE.Vector3;
  /** Hip position of this slot (the launcher sits lower and further out than the rifles). */
  hip: THREE.Vector3;
}

const HIP = new THREE.Vector3(0.105, -0.118, -0.27);
const VM_FOV = 54;

/**
 * Damped spring, integrated in fixed 1/240 s sub-steps so a long frame (a phone hitch) can never
 * make it overshoot or oscillate: the weapon stays steady whatever the frame rate.
 */
class Spring {
  x = 0; v = 0;
  constructor(public k = 160, public d = 18) {}
  step(target: number, dt: number): number {
    let t = Math.min(dt, 0.1);
    while (t > 1e-6) {
      const h = Math.min(t, 1 / 240);
      this.v += (-(this.x - target) * this.k - this.v * this.d) * h;
      this.x += this.v * h;
      t -= h;
    }
    return this.x;
  }
}

interface Playing { name: string; action: THREE.AnimationAction; events: ClipEvent[]; last: number; loop: boolean; onEvent?: (e: string) => void; onEnd?: () => void; done: boolean }

export class ViewModel {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly slots = new Map<SlotId, ViewModelSlot>();
  /** Karambit quick-melee hands (GLB), parented to the view-model camera. */
  readonly knife: KnifeRig;
  current: ViewModelSlot | null = null;
  private playing: Playing | null = null;
  private overlay: Playing | null = null;
  private sun = new THREE.DirectionalLight(0xffffff, 2);
  private hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.6);
  // spring channels
  private px = new Spring(); private py = new Spring(); private pz = new Spring(200, 22);
  private rx = new Spring(200, 20); private ry = new Spring(); private rz = new Spring();
  private kickZ = new Spring(260, 20); private kickR = new Spring(240, 18);
  private dip = new Spring(120, 14);
  private ads = 0;
  private sprint = 0;
  private bobPhase = 0;
  private boltKick = 0;
  private flashTime = 0;
  private boltRest = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private q = new THREE.Quaternion(); private e = new THREE.Euler();
  // smoothed inputs: raw controller speed / grounded / look deltas flicker frame to frame (worst when
  // sliding along a wall or pillar), which made the weapon jitter
  private sSpeed = 0; private sGround = 1; private sYawVel = 0; private sPitchVel = 0;
  private plays: (Playing | null)[] = [null, null];
  /** Freeze the clip time for screenshots (grip check). */
  freezeAt: number | null = null;
  calm = false;

  constructor() {
    this.camera = new THREE.PerspectiveCamera(VM_FOV, 1, 0.01, 4);
    this.scene.add(this.camera, this.sun, this.sun.target, this.hemi);
    this.knife = new KnifeRig(this.camera);
    for (const [id, build, clips] of [
      ['carbine', buildCarbine, (r: THREE.Object3D) => carbineClips(r, WEAPONS.carbine.reloadTactical, WEAPONS.carbine.reloadEmpty, WEAPONS.carbine.drawTime, WEAPONS.carbine.holsterTime)],
      ['shotgun', buildShotgun, (r: THREE.Object3D) => shotgunClips(r, WEAPONS.shotgun.reloadStart, WEAPONS.shotgun.reloadShell, WEAPONS.shotgun.reloadEnd, 60 / WEAPONS.shotgun.rpm, WEAPONS.shotgun.drawTime, WEAPONS.shotgun.holsterTime)],
    ] as const) {
      this.slots.set(id, this.makeSlot(id, build(), clips));
    }
    this.slots.set('skylance', this.makeSlot('skylance', buildSkylance(), r => skylanceClips(r, WEAPONS.skylance.reloadTactical, WEAPONS.skylance.drawTime, WEAPONS.skylance.holsterTime), new THREE.Vector3(0.2, -0.235, -0.42), 0.34)); // looks through the open sight frame from further back
    // M249: the carbine rig (same grip, belt-box reload on the magazine node) with the M249 model
    this.slots.set('lmg', this.makeSlot('lmg', buildCarbine(), r => carbineClips(r, WEAPONS.lmg.reloadTactical, WEAPONS.lmg.reloadEmpty, WEAPONS.lmg.drawTime, WEAPONS.lmg.holsterTime)));
    this.slots.set('bazooka', this.makeSlot('bazooka', buildBazooka(), r => skylanceClips(r, WEAPONS.bazooka.reloadTactical, WEAPONS.bazooka.drawTime, WEAPONS.bazooka.holsterTime), new THREE.Vector3(0.2, -0.235, -0.42), 0.34));
    this.slots.set('frag', this.makeSlot('frag', buildFragRig(HIP), r => {
      // with the glove hands the ring hooks onto the glove's own index tip
      const tip = gloveIndexTip(r) ?? INDEX_TIP;
      const held = r.getObjectByName('pin_held'); if (held) held.position.copy(tip);
      return fragClips(r, { ring: ringInHand(r) ?? ringInHandR(), indexTip: tip });
    }));
  }

  /** Builds a slot from any root with the named nodes and a clip map (code-built today, GLB later). */
  makeSlot(id: SlotId, root: THREE.Object3D, clipFactory: (r: THREE.Object3D) => Record<string, ClipDef>, hip: THREE.Vector3 = HIP, adsDist = 0.16): ViewModelSlot {
    if (id === 'carbine' || id === 'shotgun' || id === 'skylance') swapWhenReady(id, root); // GLB weapon if registered
    // imported AK-47 / pump shotgun / frag on the code rigs (before the hands are fitted to them)
    if (id === 'carbine') skinCarbine(root);
    if (id === 'lmg') { skinLmg(root); root.name = 'vm_lmg'; }
    if (id === 'bazooka') skinBazooka(root);
    if (id === 'shotgun') skinShotgun(root);
    skinGrenades(root);
    attachGloveHands(id, root); // GLB hands on every rig (procedural arms stay as the fallback)
    const get = (n: string) => root.getObjectByName(n) ?? null;
    const muzzle = get('muzzle')!, sight = get('sight')!, ejection = get('ejection')!, weapon = get('weapon')!;
    const flash = buildMuzzleFlash();
    muzzle.add(flash);
    root.visible = false;
    this.scene.add(root);
    root.updateMatrixWorld(true);
    // ADS: put the sight 0.16 m in front of the eye, on the axis
    const sightInRoot = sight.getWorldPosition(new THREE.Vector3()).sub(root.getWorldPosition(new THREE.Vector3()));
    // imported guns with iron sights look from further back (eye relief), set by their fit
    const adsPos = new THREE.Vector3(0, 0, -((root.userData.adsDist as number | undefined) ?? adsDist)).sub(sightInRoot);
    const slot: ViewModelSlot = { id, root, clips: clipFactory(root), mixer: new THREE.AnimationMixer(root), weapon, muzzle, sight, ejection, bolt: get('bolt'), flash, adsPos, hip };
    return slot;
  }

  /** Shows or hides a named part of a weapon (the bazooka's loaded warhead). */
  setPartVisible(id: SlotId, name: string, on: boolean): void {
    const o = this.slots.get(id)?.root.getObjectByName(name);
    if (o) o.visible = on;
  }

  /**
   * The online map's guns (M249, RPG-7) are parsed when the big map opens: rebuild those slots on
   * their imported models then (a slot that is not in hand; the one in hand swaps on its next draw).
   */
  refreshGlbSlots(): void {
    const build: [SlotId, () => ViewModelSlot][] = [
      ['lmg', () => this.makeSlot('lmg', buildCarbine(), r => carbineClips(r, WEAPONS.lmg.reloadTactical, WEAPONS.lmg.reloadEmpty, WEAPONS.lmg.drawTime, WEAPONS.lmg.holsterTime))],
      ['bazooka', () => this.makeSlot('bazooka', buildBazooka(), r => skylanceClips(r, WEAPONS.bazooka.reloadTactical, WEAPONS.bazooka.drawTime, WEAPONS.bazooka.holsterTime), new THREE.Vector3(0.2, -0.235, -0.42), 0.34)],
    ];
    for (const [id, make] of build) {
      const old = this.slots.get(id);
      if (!old || old.root.userData.glb) continue;
      if (this.current === old) { this.pendingGlb.add(id); continue; }
      const slot = make();
      if (!slot.root.userData.glb) { this.scene.remove(slot.root); continue; }
      const warhead = old.root.getObjectByName('warhead'), nw = slot.root.getObjectByName('warhead');
      if (warhead && nw) nw.visible = warhead.visible;
      this.scene.remove(old.root);
      this.slots.set(id, slot);
    }
  }
  private pendingGlb = new Set<SlotId>();

  /** Hides / shows the equipped weapon (the knife takes the view for a moment). */
  setWeaponVisible(on: boolean): void { if (this.current) this.current.root.visible = on; }

  setAspect(aspect: number): void { this.camera.aspect = aspect; this.camera.updateProjectionMatrix(); }

  equip(id: SlotId, onDrawn?: () => void): void {
    if (this.current) this.current.root.visible = false;
    if (this.pendingGlb.size) { const cur = this.current; this.current = undefined as unknown as ViewModelSlot; this.refreshGlbSlots(); this.current = cur; this.pendingGlb.clear(); }
    this.current = this.slots.get(id)!;
    this.current.root.visible = true;
    if (this.current.bolt) this.boltRest.copy(this.current.bolt.position);
    this.stop();
    this.play('draw', { onEnd: onDrawn });
  }

  has(name: string): boolean { return !!this.current?.clips[name]; }

  /** Plays a clip on the current slot (replacing any other non-overlay clip). */
  play(name: string, opts: { duration?: number; loop?: boolean; onEvent?: (e: string) => void; onEnd?: () => void; overlay?: boolean } = {}): void {
    const s = this.current;
    if (!s) return;
    const def = s.clips[name];
    if (!def) { opts.onEnd?.(); return; }
    const action = s.mixer.clipAction(def.clip);
    action.reset();
    action.setLoop(opts.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    action.clampWhenFinished = false;
    action.timeScale = opts.duration ? def.clip.duration / opts.duration : 1;
    const p: Playing = { name, action, events: def.events, last: 0, loop: !!opts.loop, onEvent: opts.onEvent, onEnd: opts.onEnd, done: false };
    if (opts.overlay) {
      if (this.overlay) this.overlay.action.stop();
      this.overlay = p;
    } else {
      if (this.playing && this.playing.action !== action) this.playing.action.fadeOut(0.06);
      this.playing = p;
    }
    action.fadeIn(0.05).play();
  }

  stop(): void {
    this.current?.mixer.stopAllAction();
    this.playing = null; this.overlay = null;
  }

  get busy(): string | null { return this.playing && !this.playing.done ? this.playing.name : null; }

  /** Fire feedback: recoil spring kick, bolt cycle, muzzle flash. */
  kick(pitch: number, back: number): void {
    const m = this.calm ? 0.5 : 1;
    this.kickZ.v += back * 60 * m;
    this.kickR.v += pitch * 60 * m;
    this.boltKick = 1;
    this.flashTime = 0.045;
    const f = this.current?.flash;
    if (f) { f.rotation.z = Math.random() * Math.PI; f.scale.setScalar(0.8 + Math.random() * 0.5); }
  }

  land(impact: number): void { if (!this.calm) this.dip.v -= Math.min(2.2, impact * 0.25); }

  /** World-space positions for tracers and casings, mapped through the main camera. */
  muzzleWorld(world: THREE.Camera, out: THREE.Vector3): THREE.Vector3 { return this.mapToWorld(this.current?.muzzle, world, out); }
  ejectWorld(world: THREE.Camera, out: THREE.Vector3): THREE.Vector3 { return this.mapToWorld(this.current?.ejection, world, out); }
  private mapToWorld(o: THREE.Object3D | undefined, world: THREE.Camera, out: THREE.Vector3): THREE.Vector3 {
    if (!o) return out.set(0, 0, -0.5).applyMatrix4(world.matrixWorld);
    o.getWorldPosition(out); // vm camera sits at the origin of the vm scene with identity rotation
    return out.applyMatrix4(world.matrixWorld);
  }

  update(dt: number, input: { lookYaw: number; lookPitch: number; speed: number; grounded: boolean; sprinting: boolean; ads: boolean; adsTime: number; crouched: boolean }): void {
    this.knife.update(dt);
    const s = this.current;
    if (!s) return;
    // clips
    if (this.freezeAt !== null && this.playing) {
      // a frozen clip never advances, so skip its fade-in and give it full weight
      const act = this.playing.action;
      act.stopFading(); act.setEffectiveWeight(1); act.time = this.freezeAt;
      s.mixer.update(0);
    }
    else s.mixer.update(dt);
    this.plays[0] = this.playing; this.plays[1] = this.overlay;
    for (const p of this.plays) {
      if (!p || p.done) continue;
      const t = p.action.time;
      for (const ev of p.events) {
        const crossed = p.loop && t < p.last ? (ev.t > p.last || ev.t <= t) : (ev.t > p.last && ev.t <= t);
        if (crossed) p.onEvent?.(ev.name);
      }
      p.last = t;
      if (!p.loop && !p.action.isRunning() && this.freezeAt === null) {
        // fire remaining events at the very end
        for (const ev of p.events) if (ev.t > p.last) p.onEvent?.(ev.name);
        p.done = true;
        p.onEnd?.();
      }
    }
    if (this.playing?.done) this.playing = null;
    if (this.overlay?.done) this.overlay = null;

    // springs
    const calm = this.calm ? 0.3 : 1;
    this.ads += ((input.ads ? 1 : 0) - this.ads) * Math.min(1, dt / Math.max(0.05, input.adsTime) * 2.2);
    this.sprint += ((input.sprinting && !input.ads ? 1 : 0) - this.sprint) * Math.min(1, dt * 8);
    const a = this.ads, free = 1 - a * 0.85;
    // low-pass the inputs (about 0.1 s): steady motion, no frame-to-frame flicker
    const lp = 1 - Math.exp(-Math.min(dt, 0.1) * 10);
    const lpLook = 1 - Math.exp(-Math.min(dt, 0.1) * 16);
    const idt = dt > 1e-4 ? 1 / dt : 0;
    this.sSpeed += (input.speed - this.sSpeed) * lp;
    this.sGround += ((input.grounded ? 1 : 0) - this.sGround) * lp;
    this.sYawVel += (input.lookYaw * idt - this.sYawVel) * lpLook;
    this.sPitchVel += (input.lookPitch * idt - this.sPitchVel) * lpLook;
    const swayX = THREE.MathUtils.clamp(this.sYawVel * 0.036, -0.04, 0.04) * free * calm;
    const swayY = THREE.MathUtils.clamp(-this.sPitchVel * 0.036, -0.04, 0.04) * free * calm;
    const moving = this.sGround * Math.min(1, this.sSpeed / 7.5);
    this.bobPhase += dt * (5 + this.sSpeed * 0.95);
    const bobX = Math.cos(this.bobPhase) * 0.009 * moving * free * calm;
    const bobY = -Math.abs(Math.sin(this.bobPhase)) * 0.008 * moving * free * calm;

    const H = s.hip;
    const tx = H.x + (s.adsPos.x - H.x) * a + swayX + bobX + this.sprint * 0.03 + (input.crouched ? -0.008 : 0);
    const ty = H.y + (s.adsPos.y - H.y) * a + swayY + bobY - this.sprint * 0.05;
    const tz = H.z + (s.adsPos.z - H.z) * a + this.sprint * 0.03;
    const px = this.px.step(tx, dt), py = this.py.step(ty, dt), pz = this.pz.step(tz, dt);
    const rx = this.rx.step(-this.sprint * 0.35 - swayY * 1.5, dt);
    const ry = this.ry.step(this.sprint * 0.55 + swayX * 2, dt);
    const rz = this.rz.step(this.sprint * 0.3 - swayX * 1.4 + (input.crouched ? 0.05 : 0), dt);
    const kz = this.kickZ.step(0, dt), kr = this.kickR.step(0, dt), dip = this.dip.step(0, dt);
    s.root.position.set(px, py + dip * 0.05, pz + kz * (1 - a * 0.5));
    this.e.set(rx + kr * (1 - a * 0.6), ry, rz);
    s.root.quaternion.setFromEuler(this.e);

    // bolt cycles back on each shot unless a clip owns it
    if (s.bolt && this.boltKick > 0 && this.playing?.name !== 'reload_empty') {
      this.boltKick = Math.max(0, this.boltKick - dt * 22);
      s.bolt.position.copy(this.boltRest);
      s.bolt.position.z += Math.sin(this.boltKick * Math.PI) * 0.045;
    }
    // muzzle flash
    this.flashTime -= dt;
    s.flash.visible = this.flashTime > 0;
    this.camera.fov = VM_FOV * (1 - a * 0.12);
    this.camera.updateProjectionMatrix();
  }

  /** Matches the view-model lights to the world lighting (in camera space). */
  syncLights(worldCam: THREE.Camera, sunDir: THREE.Vector3, sunColor: THREE.Color, sunIntensity: number, hemiSky: THREE.Color, hemiGround: THREE.Color, hemiIntensity: number, env: THREE.Texture | null, envIntensity: number): void {
    this.q.copy(worldCam.quaternion).invert();
    this.tmp.copy(sunDir).applyQuaternion(this.q);
    this.sun.position.copy(this.tmp).multiplyScalar(5);
    this.sun.color.copy(sunColor);
    this.sun.intensity = sunIntensity * 0.9;
    this.hemi.color.copy(hemiSky); this.hemi.groundColor.copy(hemiGround); this.hemi.intensity = hemiIntensity * 1.3;
    this.hemi.position.set(0, 1, 0).applyQuaternion(this.q);
    this.scene.environment = env;
    this.scene.environmentIntensity = envIntensity;
  }
}
