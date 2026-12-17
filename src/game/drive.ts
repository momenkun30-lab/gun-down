// Wave 4 -> base 2: the drive out of KESTREL.
//  1. The combat vehicle appears by KESTREL's east blast gate, and a friendly soldier steps up
//     beside the player and gives the order in the selected language (voice where the device has
//     one, subtitles always, radio squelch).
//  2. The blast gate grinds open; the road beyond it is walled in.
//  3. The player gets in (E / d-pad up / the car button) and drives the road to Forward Base NILE.
//  4. Inside NILE's road gate the drive ends: the player steps out, the gate shuts behind them and
//     the game moves to base 2 for wave 5.
// In co-op the first player in drives and the other rides as passenger; anyone left behind is
// brought along when the vehicle arrives.
import * as THREE from 'three';
import type { Physics } from '../world/physics';
import type { Collider } from '../world/layout-types';
import type { AudioMixer } from '../audio/audio';
import type { ActionLayer } from '../input/actions';
import { DriveVehicle, type VehicleState } from './vehicle';
import { createSoldierRig, clipsFor, type SoldierRig } from '../enemies/soldier-rig';
import { ARRIVAL, BASE2_CENTER, BASE2_HALF, ROAD } from '../world/base2-src';

export type DriveState = 'off' | 'brief' | 'drive' | 'arrived';

/** KESTREL's east gate opening (z between -GATE_HALF and +GATE_HALF at x = 60). */
const GATE_HALF = 6.5;
const KESTREL_EAST_X = 60.5;

export const LINES = {
  ar: 'يا سيدي، عليك الذهاب إلى السيارة! يا سيدي، قُد السيارة خارج القاعدة، يجب أن نتحرك!',
  en: 'Sir, get to the vehicle! Drive out of the base, we need to move!',
};

export interface DriveHooks {
  /** The vehicle reached base 2: move the game there and start wave 5. */
  onArrive(): void;
  /** Subtitle line (empty = hide). */
  subtitle(text: string, lang: 'ar' | 'en'): void;
  /** Prompt by the vehicle (empty = hide). */
  prompt(text: string): void;
}

export class DriveSequence {
  state: DriveState = 'off';
  vehicle: DriveVehicle | null = null;
  /** This player is in the vehicle (driver or passenger). */
  seated: 'driver' | 'passenger' | null = null;
  private npc: { rig: SoldierRig; mixer: THREE.AnimationMixer } | null = null;
  private doors: THREE.Mesh[] = [];
  private b2Doors: THREE.Mesh[] = [];
  private gateOpen = 0;          // 0 closed .. 1 open (KESTREL east)
  private b2Gate = 1;            // NILE road gate: open until the player is through
  private t = 0;
  private subT = 0;
  private seatV = new THREE.Vector3();
  readonly group = new THREE.Group();

  constructor(
    scene: THREE.Scene, private phys: Physics, private audio: AudioMixer, private input: ActionLayer,
    private shadows: boolean, private lang: () => 'ar' | 'en', private hooks: DriveHooks,
  ) {
    this.group.name = 'drive_sequence';
    scene.add(this.group);
    this.buildGates();
  }

  // ---------------------------------------------------------------- gates
  private buildGates(): void {
    const mat = new THREE.MeshStandardMaterial({ color: 0x5b6148, roughness: 0.55, metalness: 0.55 });
    const stripe = new THREE.MeshStandardMaterial({ color: 0xc9a23a, roughness: 0.6, metalness: 0.3 });
    const make = (x: number, side: number, list: THREE.Mesh[]) => {
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.5, 4.2, GATE_HALF), mat);
      door.position.set(x, 2.1, side * GATE_HALF / 2);
      door.castShadow = this.shadows;
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.35, GATE_HALF), stripe); band.position.y = 1.2; door.add(band);
      this.group.add(door); list.push(door);
    };
    for (const s of [-1, 1]) make(KESTREL_EAST_X, s, this.doors);
    for (const s of [-1, 1]) make(BASE2_CENTER.x - BASE2_HALF.x - 0.5, s, this.b2Doors);
    // KESTREL east gate is shut until the drive; the boundary gets a door slab instead of the full wall
    this.phys.removeWorldCollider('bound_e');
    this.phys.addWorldColliders([
      wall('bound_e_n', KESTREL_EAST_X, -45, -GATE_HALF), wall('bound_e_s', KESTREL_EAST_X, GATE_HALF, 45),
      wall('gate_e_door', KESTREL_EAST_X, -GATE_HALF, GATE_HALF),
    ]);
    this.placeDoors();
  }

  private placeDoors(): void {
    const slide = (list: THREE.Mesh[], open: number) => list.forEach((d, i) => { const s = i === 0 ? -1 : 1; d.position.z = s * (GATE_HALF / 2 + open * (GATE_HALF - 0.4)); });
    slide(this.doors, this.gateOpen);
    slide(this.b2Doors, this.b2Gate);
  }

  // ---------------------------------------------------------------- sequence
  /** Wave 4 is down: bring the vehicle and the soldier. (px, pz, yaw) = player, for the soldier. */
  start(px: number, pz: number, pyaw: number): void {
    if (this.state !== 'off') return;
    this.state = 'brief';
    this.t = 0;
    this.vehicle = new DriveVehicle(this.phys, this.audio, this.shadows, 48.5, 0, Math.PI / 2); // on the centre line: clear of the jersey barriers and the gate posts
    this.group.add(this.vehicle.object);
    // friendly soldier: steps in beside the player, facing them
    const rig = createSoldierRig('trooper', this.shadows, true);
    rig.material.color.setRGB(2.0, 2.1, 1.6);
    const mixer = new THREE.AnimationMixer(rig.mesh);
    mixer.clipAction(clipsFor(rig).aim_idle).play();
    const rx = Math.cos(pyaw), rz = -Math.sin(pyaw);
    rig.mesh.position.set(px + rx * 1.8 - Math.sin(pyaw) * 1.2, 0, pz + rz * 1.8 - Math.cos(pyaw) * 1.2);
    rig.mesh.rotation.y = Math.atan2(px - rig.mesh.position.x, pz - rig.mesh.position.z);
    this.group.add(rig.mesh);
    this.npc = { rig, mixer };
    this.say();
    this.audio.play('gate', 'world', 1, 1, KESTREL_EAST_X, 2, 0);
    this.phys.removeWorldCollider('gate_e_door');
  }

  /** The soldier's order: radio squelch, subtitles in the game language, and a voice where available. */
  private say(): void {
    const lang = this.lang();
    this.audio.play('radio', 'ui', 0.7);
    this.hooks.subtitle(LINES[lang], lang);
    this.subT = 7;
    try {
      const synth = (window as unknown as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
      if (synth && typeof SpeechSynthesisUtterance !== 'undefined') {
        const u = new SpeechSynthesisUtterance(LINES[lang]);
        u.lang = lang === 'ar' ? 'ar-SA' : 'en-US';
        const v = synth.getVoices().find(x => x.lang.toLowerCase().startsWith(lang));
        if (v) u.voice = v;
        u.rate = 1.05; u.pitch = 0.8;
        synth.cancel(); synth.speak(u);
      }
    } catch { /* no voice on this device: the subtitle carries the line */ }
  }

  /** Get in / out request from this player. Returns the new seat (null = on foot). */
  toggleSeat(px: number, pz: number, partnerSeat: 'driver' | 'passenger' | null): 'driver' | 'passenger' | null {
    const v = this.vehicle;
    if (!v || this.state === 'off' || this.state === 'arrived') return this.seated;
    if (this.seated) { this.leave(); return null; }
    if (v.distanceTo(px, pz) > 3.2) return null;
    this.seated = partnerSeat === 'driver' ? 'passenger' : 'driver';
    if (this.seated === 'driver') v.driver = 'local'; else v.passenger = 'local';
    if (this.state === 'brief') this.state = 'drive';
    this.audio.play('draw', 'world', 0.6, 0.7, v.x, 1, v.z);
    v.resetCamera();
    return this.seated;
  }

  private leave(): void {
    const v = this.vehicle!;
    if (this.seated === 'driver') v.driver = null; else v.passenger = null;
    this.seated = null;
  }

  /** Where this player stands after getting out. */
  exitPoint(): { x: number; z: number } { return this.vehicle!.exitPoint(this.seated ?? 'driver'); }

  /** Seat position for the camera / body while riding. */
  seatPos(): THREE.Vector3 { return this.vehicle!.seat(this.seated ?? 'driver', this.seatV); }

  /** Simulation step. remote = the partner drives (their vehicle state). */
  tick(dt: number, remote: VehicleState | null): void {
    if (this.state === 'off') return;
    this.t += dt;
    const v = this.vehicle!;
    if (this.state !== 'arrived') {
      if (this.seated === 'driver') {
        const mv = new Float32Array(2); this.input.readMove(mv);
        const throttle = THREE.MathUtils.clamp(mv[1] + (this.input.isDown('gas') || this.input.isDown('fire') ? 1 : 0) - (this.input.isDown('brake') || this.input.isDown('ads') ? 1 : 0), -1, 1);
        const steer = THREE.MathUtils.clamp(mv[0] + (this.input.isDown('steerR') ? 1 : 0) - (this.input.isDown('steerL') ? 1 : 0), -1, 1);
        v.drive(dt, throttle, steer);
      } else if (remote) v.applyRemote(remote, dt);
      else v.idle(dt);
      // arrival: through NILE's road gate
      if (v.x > ARRIVAL.x - 6) this.arrive();
    }
    // gates
    this.gateOpen = Math.min(1, this.gateOpen + dt / 3);
    if (this.state === 'arrived') this.b2Gate = Math.max(0, this.b2Gate - dt / 2.5);
    this.placeDoors();
  }

  private arrive(): void {
    this.state = 'arrived';
    const v = this.vehicle!;
    v.speed = 0;
    v.driver = null; v.passenger = null;
    this.seated = null;
    // the road gate shuts behind the player
    this.phys.addWorldColliders([wall('b2_gate_road_door', BASE2_CENTER.x - BASE2_HALF.x - 0.5, -ROAD.halfWidth, ROAD.halfWidth)]);
    this.audio.play('gate', 'world', 1, 1, BASE2_CENTER.x - BASE2_HALF.x, 2, 0);
    this.hooks.onArrive();
  }

  /** Visuals: NPC animation, vehicle, subtitle timer, the prompt by the vehicle. */
  render(dt: number, px: number, pz: number, interactLabel: string): void {
    if (this.state === 'off') return;
    this.npc?.mixer.update(dt);
    this.vehicle?.place(dt);
    if (this.subT > 0) { this.subT -= dt; if (this.subT <= 0) this.hooks.subtitle('', this.lang()); }
    const near = !!this.vehicle && !this.seated && this.state !== 'arrived' && this.vehicle.distanceTo(px, pz) < 3.2;
    this.hooks.prompt(near ? interactLabel : '');
    // the soldier walks off toward the vehicle once the player is in
    if (this.npc && this.state === 'drive') this.npc.rig.mesh.visible = false;
  }

  canEnter(px: number, pz: number): boolean { return !!this.vehicle && !this.seated && this.state !== 'arrived' && this.state !== 'off' && this.vehicle.distanceTo(px, pz) < 3.2; }

  /** Back to a fresh mission (restart / main menu). */
  reset(): void {
    this.vehicle?.dispose(); this.vehicle = null;
    if (this.npc) { this.npc.rig.mesh.removeFromParent(); this.npc = null; }
    this.state = 'off'; this.seated = null; this.t = 0;
    this.gateOpen = 0; this.b2Gate = 1;
    this.phys.removeWorldCollider('b2_gate_road_door');
    this.phys.removeWorldCollider('gate_e_door');   // never two doors after several resets
    this.phys.addWorldColliders([wall('gate_e_door', KESTREL_EAST_X, -GATE_HALF, GATE_HALF)]);
    this.placeDoors();
    this.hooks.subtitle('', this.lang()); this.hooks.prompt('');
  }

  /** Online base: both road gates stand open for the whole mission (vehicles come and go). */
  openGates(): void {
    this.gateOpen = 1; this.b2Gate = 1;
    this.phys.removeWorldCollider('gate_e_door');
    this.phys.removeWorldCollider('b2_gate_road_door');
    this.placeDoors();
  }

  /** Debug / tests: the whole drive in one step. */
  skip(): void {
    if (this.state === 'off') return;
    const v = this.vehicle!;
    v.x = ARRIVAL.x - 5; v.z = 0;
    this.arrive();
  }
}

function wall(id: string, x: number, z0: number, z1: number): Collider {
  return { kind: 'box', id, mat: 'invisible', c: { x, y: 4, z: (z0 + z1) / 2 }, h: { x: 0.5, y: 5, z: (z1 - z0) / 2 }, yaw: 0, pitch: 0 };
}
