// First-person camera: interpolated position, head bob, landing dip, slide roll, FOV kick.
// Everything optional is disabled by the "reduce camera motion" setting.
import * as THREE from 'three';
import type { Player } from './player';
import { PLAYER } from './player';
import type { SettingsStore } from '../core/settings';

export class CameraRig {
  private bobPhase = 0;
  private bobAmp = 0;
  private dip = 0;
  private dipVel = 0;
  private roll = 0;
  private fovKick = 0;
  private euler = new THREE.Euler(0, 0, 0, 'YXZ');
  /** 0..1 camera shake from explosions and heavy shots (already scaled by settings). */
  shake = 0;
  /** Directional jolt from a blast: springs that throw the view away from the blast and settle. */
  private smoothY = NaN;
  private jy = 0; private jyv = 0; private jp = 0; private jpv = 0; private jr = 0; private jrv = 0;
  /**
   * Shoves the view away from a blast. `side` is -1 (blast on the left) .. 1 (on the right),
   * `front` is -1 (behind) .. 1 (in front), `strength` 0..1.
   */
  jolt(side: number, front: number, strength: number): void {
    const k = this.settings.value.reduceCameraMotion ? 0.25 : 1;
    this.jyv += side * 1.1 * strength * k;
    this.jpv += (0.55 + front * 0.6) * strength * k;
    this.jrv += -side * 1.4 * strength * k;
  }
  /** Extra FOV multiplier (aiming down sights). */
  zoom = 1;

  constructor(readonly camera: THREE.PerspectiveCamera, private player: Player, private settings: SettingsStore) {}

  update(alpha: number, dt: number): void {
    const p = this.player;
    const s = this.settings.value;
    const calm = s.reduceCameraMotion;

    // landing dip: spring kicked by impact speed
    if (p.landedThisTick && !calm) this.dipVel -= Math.min(4.5, p.landingImpact * 0.55);
    p.landedThisTick = false;
    const k = 140, d = 18;
    this.dipVel += (-k * this.dip - d * this.dipVel) * dt;
    this.dip += this.dipVel * dt;
    if (calm) { this.dip = 0; this.dipVel = 0; }

    // head bob scales with ground speed
    const speed = Math.hypot(p.vx, p.vz);
    const targetAmp = !calm && p.groundedStable && !p.sliding ? Math.min(1, speed / PLAYER.sprint) : 0;
    this.bobAmp += (targetAmp - this.bobAmp) * Math.min(1, dt * 8);
    this.bobPhase += dt * (5.2 + speed * 0.9);
    const bobY = Math.sin(this.bobPhase * 2) * 0.032 * this.bobAmp;
    const bobX = Math.cos(this.bobPhase) * 0.022 * this.bobAmp;

    // slide roll and sprint FOV kick
    const targetRoll = !calm && p.sliding ? 0.06 : 0;
    this.roll += (targetRoll - this.roll) * Math.min(1, dt * 10);
    const targetKick = calm ? 0 : p.sliding ? 8 : p.sprinting ? 5 : 0;
    this.fovKick += (targetKick - this.fovKick) * Math.min(1, dt * 6);

    const x = p.px + (p.x - p.px) * alpha;
    const y = p.py + (p.y - p.py) * alpha;
    const z = p.pz + (p.z - p.pz) * alpha;
    const eye = p.prevEye + (p.eye - p.prevEye) * alpha;
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
    // small vertical changes while on the ground (steps, the controller's skin correction against
    // walls) are eased out; jumps and falls are followed exactly
    if (Number.isNaN(this.smoothY) || !p.onGroundNotJumping || Math.abs(y - this.smoothY) > 0.45) this.smoothY = y;
    else this.smoothY += (y - this.smoothY) * (1 - Math.exp(-dt * 22));
    this.camera.position.set(x + cy * bobX, this.smoothY + eye + bobY + this.dip, z - sy * bobX);
    const sh = this.shake * this.shake;
    const tt = performance.now() * 0.001;
    const shx = sh ? (Math.sin(tt * 47) + Math.sin(tt * 83)) * 0.012 * sh : 0;
    const shy = sh ? (Math.sin(tt * 53) + Math.sin(tt * 71)) * 0.012 * sh : 0;
    // blast jolt springs
    // (semi-implicit, in steps of at most 1/120 s: a long frame on a slow phone must not let the
    // springs blow up and spin the view)
    const jk = 90, jd = 11;
    for (let left = Math.min(dt, 0.25); left > 1e-6;) {
      const h = Math.min(left, 1 / 120); left -= h;
      this.jyv += (-jk * this.jy - jd * this.jyv) * h; this.jy += this.jyv * h;
      this.jpv += (-jk * this.jp - jd * this.jpv) * h; this.jp += this.jpv * h;
      this.jrv += (-jk * this.jr - jd * this.jrv) * h; this.jr += this.jrv * h;
    }
    const cl = (v: number) => (Number.isFinite(v) ? Math.max(-0.35, Math.min(0.35, v)) : 0);
    this.jy = cl(this.jy); this.jp = cl(this.jp); this.jr = cl(this.jr);
    if (!Number.isFinite(this.jyv + this.jpv + this.jrv)) this.jyv = this.jpv = this.jrv = 0;
    this.euler.set(p.pitch + shx + this.jp, p.yaw + shy + this.jy, this.roll + this.jr, 'YXZ');
    this.camera.quaternion.setFromEuler(this.euler);
    // settings.fov is vertical; cap horizontal FOV at 106° on very wide phone screens
    const maxV = (2 * Math.atan(Math.tan((106 * Math.PI) / 360) / this.camera.aspect) * 180) / Math.PI;
    const fov = (Math.min(s.fov, maxV) + this.fovKick) * this.zoom;
    if (Math.abs(this.camera.fov - fov) > 0.01) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
  }
}
