// Pooled combat effects: sparks / dust / armour fragments (GPU points), tracers, bullet decals,
// scorch decals, shell casings, debris, explosion flashes, ground warning markers, aim lasers.
// Nothing here allocates per frame; every pool is a fixed-size ring.
import * as THREE from 'three';
import { GlbExplosions } from './glb-explosion';
import type { ImpactSurface } from '../combat/types';

const MAX_ADD = 900;  // additive (sparks, fire, flashes)
const MAX_ALPHA = 600; // alpha blended (dust, smoke, fragments)

class ParticleSystem {
  readonly points: THREE.Points;
  private pos: Float32Array; private col: Float32Array; private size: Float32Array; private alpha: Float32Array;
  private vel: Float32Array; private life: Float32Array; private max: Float32Array;
  private s0: Float32Array; private s1: Float32Array; private a0: Float32Array; private grav: Float32Array; private drag: Float32Array;
  private cursor = 0;
  private live = 0;

  constructor(readonly cap: number, additive: boolean) {
    this.pos = new Float32Array(cap * 3).fill(-9999);
    this.col = new Float32Array(cap * 3); this.size = new Float32Array(cap); this.alpha = new Float32Array(cap);
    this.vel = new Float32Array(cap * 3); this.life = new Float32Array(cap); this.max = new Float32Array(cap);
    this.s0 = new Float32Array(cap); this.s1 = new Float32Array(cap); this.a0 = new Float32Array(cap);
    this.grav = new Float32Array(cap); this.drag = new Float32Array(cap);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: { value: 300 } },
      vertexShader: `attribute vec3 aColor; attribute float aSize; attribute float aAlpha; uniform float uScale;
        varying vec3 vColor; varying float vAlpha;
        void main(){ vColor = aColor; vAlpha = aAlpha; vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_Position = projectionMatrix * mv; gl_PointSize = aAlpha > 0.001 ? aSize * uScale / max(-mv.z, 0.2) : 0.0; }`,
      fragmentShader: `varying vec3 vColor; varying float vAlpha;
        void main(){ vec2 c = gl_PointCoord - 0.5; float d = length(c); float a = smoothstep(0.5, 0.15, d) * vAlpha;
          if (a < 0.01) discard; gl_FragColor = vec4(vColor, a);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
  }

  setScale(viewportHeight: number, fovDeg: number): void {
    (this.points.material as THREE.ShaderMaterial).uniforms.uScale.value = viewportHeight / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  /** Graphics tier: share of emissions kept (1 HIGH, 0.7 MEDIUM, 0.45 LOW), thinned evenly. */
  detail = 1;
  private keep = 0;
  private extra = false;
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, r: number, g: number, b: number, a0: number, grav: number, drag: number): void {
    if (this.detail < 1) { this.keep += this.detail; if (this.keep < 1) return; this.keep -= 1; }
    else if (this.detail > 1 && Math.random() < this.detail - 1 && !this.extra) { this.extra = true; this.emit(x + (Math.random() - 0.5) * s0, y + (Math.random() - 0.5) * s0, z + (Math.random() - 0.5) * s0, vx * (0.8 + Math.random() * 0.4), vy * (0.8 + Math.random() * 0.4), vz * (0.8 + Math.random() * 0.4), life * 0.85, s0 * 0.8, s1 * 0.8, r, g, b, a0, grav, drag); this.extra = false; }
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.cap;
    const k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.col[k] = r; this.col[k + 1] = g; this.col[k + 2] = b;
    this.life[i] = life; this.max[i] = life; this.s0[i] = s0; this.s1[i] = s1; this.a0[i] = a0;
    this.grav[i] = grav; this.drag[i] = drag;
    this.size[i] = s0; this.alpha[i] = a0;
    this.live = this.cap;
  }

  clear(): void {
    this.life.fill(0); this.alpha.fill(0);
    for (let i = 0; i < this.cap; i++) this.pos[i * 3 + 1] = -9999;
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true; g.attributes.aAlpha.needsUpdate = true;
  }

  update(dt: number): void {
    if (this.live === 0) return;
    let any = false;
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      any = true;
      this.life[i] -= dt;
      const k = i * 3;
      if (this.life[i] <= 0) { this.alpha[i] = 0; this.pos[k + 1] = -9999; continue; }
      const t = 1 - this.life[i] / this.max[i];
      const d = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[k] *= d; this.vel[k + 1] = this.vel[k + 1] * d - this.grav[i] * dt; this.vel[k + 2] *= d;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      if (this.pos[k + 1] < 0.02 && this.vel[k + 1] < 0) { this.pos[k + 1] = 0.02; this.vel[k + 1] *= -0.3; this.vel[k] *= 0.6; this.vel[k + 2] *= 0.6; }
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
      this.alpha[i] = this.a0[i] * (1 - t * t);
    }
    if (!any) this.live = 0;
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true; g.attributes.aColor.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true; g.attributes.aAlpha.needsUpdate = true;
  }
}

/**
 * Billboard puffs with a cloudy texture and per-particle spin, for fireballs, smoke and dust.
 * Colour can shift over life (c0 -> c1) so a fireball cools from gold to deep orange.
 */
class PuffSystem {
  readonly points: THREE.Points;
  private pos: Float32Array; private col: Float32Array; private size: Float32Array; private alpha: Float32Array; private rot: Float32Array;
  private vel: Float32Array; private life: Float32Array; private max: Float32Array; private spin: Float32Array;
  private s0: Float32Array; private s1: Float32Array; private a0: Float32Array; private grav: Float32Array; private drag: Float32Array;
  private c0: Float32Array; private c1: Float32Array; private fadeIn: Float32Array;
  private cursor = 0;
  private live = false;

  constructor(readonly cap: number, additive: boolean, tex: THREE.Texture) {
    this.pos = new Float32Array(cap * 3).fill(-9999);
    this.col = new Float32Array(cap * 3); this.size = new Float32Array(cap); this.alpha = new Float32Array(cap); this.rot = new Float32Array(cap);
    this.vel = new Float32Array(cap * 3); this.life = new Float32Array(cap); this.max = new Float32Array(cap); this.spin = new Float32Array(cap);
    this.s0 = new Float32Array(cap); this.s1 = new Float32Array(cap); this.a0 = new Float32Array(cap); this.grav = new Float32Array(cap); this.drag = new Float32Array(cap);
    this.c0 = new Float32Array(cap * 3); this.c1 = new Float32Array(cap * 3); this.fadeIn = new Float32Array(cap);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aRot', new THREE.BufferAttribute(this.rot, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: { value: 300 }, uTex: { value: tex } },
      vertexShader: `attribute vec3 aColor; attribute float aSize; attribute float aAlpha; attribute float aRot; uniform float uScale;
        varying vec3 vColor; varying float vAlpha; varying vec2 vRot;
        void main(){ vColor = aColor; vAlpha = aAlpha; vRot = vec2(cos(aRot), sin(aRot)); vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_Position = projectionMatrix * mv; gl_PointSize = aAlpha > 0.001 ? min(aSize * uScale / max(-mv.z, 0.3), 900.0) : 0.0; }`,
      fragmentShader: `uniform sampler2D uTex; varying vec3 vColor; varying float vAlpha; varying vec2 vRot;
        void main(){ vec2 c = gl_PointCoord - 0.5; c = vec2(c.x * vRot.x - c.y * vRot.y, c.x * vRot.y + c.y * vRot.x) + 0.5;
          vec4 t = texture2D(uTex, c); float a = t.a * vAlpha * smoothstep(0.5, 0.36, length(gl_PointCoord - 0.5));
          if (a < 0.005) discard;
          // lower half of a puff is a little darker: reads as volume under the sun
          float shade = mix(0.72, 1.08, clamp(1.0 - gl_PointCoord.y, 0.0, 1.0));
          gl_FragColor = vec4(vColor * t.rgb * shade, a);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 7 : 5;
  }

  setScale(viewportHeight: number, fovDeg: number): void {
    (this.points.material as THREE.ShaderMaterial).uniforms.uScale.value = viewportHeight / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  detail = 1;
  private keep = 0;
  private extra = false;
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number,
    r0: number, g0: number, b0: number, r1: number, g1: number, b1: number, a0: number, grav: number, drag: number, fadeIn = 0.08): void {
    if (this.detail < 1) { this.keep += this.detail; if (this.keep < 1) return; this.keep -= 1; }
    else if (this.detail > 1 && Math.random() < this.detail - 1 && !this.extra) { this.extra = true; this.emit(x + (Math.random() - 0.5) * s0, y + (Math.random() - 0.5) * s0, z + (Math.random() - 0.5) * s0, vx * (0.8 + Math.random() * 0.4), vy * (0.8 + Math.random() * 0.4), vz * (0.8 + Math.random() * 0.4), life * 0.85, s0 * 0.8, s1 * 0.8, r0, g0, b0, r1, g1, b1, a0, grav, drag, fadeIn); this.extra = false; }
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.cap;
    const k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.c0[k] = r0; this.c0[k + 1] = g0; this.c0[k + 2] = b0;
    this.c1[k] = r1; this.c1[k + 1] = g1; this.c1[k + 2] = b1;
    this.col[k] = r0; this.col[k + 1] = g0; this.col[k + 2] = b0;
    this.life[i] = life; this.max[i] = life; this.s0[i] = s0; this.s1[i] = s1; this.a0[i] = a0;
    this.grav[i] = grav; this.drag[i] = drag; this.fadeIn[i] = fadeIn;
    this.rot[i] = Math.random() * Math.PI * 2; this.spin[i] = (Math.random() - 0.5) * 1.6;
    this.size[i] = s0; this.alpha[i] = 0;
    this.live = true;
  }

  clear(): void {
    this.life.fill(0); this.alpha.fill(0);
    for (let i = 0; i < this.cap; i++) this.pos[i * 3 + 1] = -9999;
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true; g.attributes.aAlpha.needsUpdate = true;
  }

  update(dt: number): void {
    if (!this.live) return;
    let any = false;
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      any = true;
      this.life[i] -= dt;
      const k = i * 3;
      if (this.life[i] <= 0) { this.alpha[i] = 0; this.pos[k + 1] = -9999; continue; }
      const t = 1 - this.life[i] / this.max[i];
      const d = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[k] *= d; this.vel[k + 1] = this.vel[k + 1] * d - this.grav[i] * dt; this.vel[k + 2] *= d;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      if (this.pos[k + 1] < 0.05) { this.pos[k + 1] = 0.05; if (this.vel[k + 1] < 0) this.vel[k + 1] = 0; }
      // size grows fast then slows (smoke billows out)
      const grow = 1 - (1 - t) * (1 - t);
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * grow;
      const fin = this.fadeIn[i] > 0 ? Math.min(1, t / this.fadeIn[i]) : 1;
      this.alpha[i] = this.a0[i] * fin * (1 - t) * (1 - t * 0.4);
      this.rot[i] += this.spin[i] * dt;
      this.col[k] = this.c0[k] + (this.c1[k] - this.c0[k]) * t;
      this.col[k + 1] = this.c0[k + 1] + (this.c1[k + 1] - this.c0[k + 1]) * t;
      this.col[k + 2] = this.c0[k + 2] + (this.c1[k + 2] - this.c0[k + 2]) * t;
    }
    if (!any) this.live = false;
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true; g.attributes.aColor.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true; g.attributes.aAlpha.needsUpdate = true; g.attributes.aRot.needsUpdate = true;
  }
}

/** One staged explosion in flight (see Effects.explosion). */
interface Boom { active: boolean; t: number; x: number; y: number; z: number; s: number; fireAcc: number; smokeAcc: number; emberAcc: number; shrapnel: boolean; dust: boolean; dome: number }
interface Shock { active: boolean; t: number; dome: THREE.Mesh; ring: THREE.Mesh; r: number }

interface Tracer { active: boolean; sx: number; sy: number; sz: number; dx: number; dy: number; dz: number; len: number; t: number; speed: number; age: number }
/** A tracer streak is TRACER_LEN metres long and gone within TRACER_LIFE seconds. */
const TRACER_LEN = 4;
const TRACER_LIFE = 0.06;
/** Decals sit this far off the surface (plus polygon offset) so they never z-fight. */
const DECAL_OFFSET = 0.015;
interface Body { active: boolean; x: number; y: number; z: number; vx: number; vy: number; vz: number; rx: number; ry: number; rz: number; wx: number; wy: number; wz: number; life: number; floor: number; scale: number; sound: boolean }
interface Marker { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; t: number; dur: number; active: boolean; radius: number }

export class Effects {
  readonly root = new THREE.Group();
  private add = new ParticleSystem(MAX_ADD, true);
  private fire = new PuffSystem(320, true, puffTexture(true));
  private smoke = new PuffSystem(420, false, puffTexture(false));
  private booms: Boom[] = Array.from({ length: 6 }, () => ({ active: false, t: 0, x: 0, y: 0, z: 0, s: 1, fireAcc: 0, smokeAcc: 0, emberAcc: 0, shrapnel: false, dust: false, dome: -1 }));
  private shocks: Shock[] = [];
  private alpha = new ParticleSystem(MAX_ALPHA, false);
  private tracerMesh: THREE.InstancedMesh;
  private tracers: Tracer[] = [];
  private decals: THREE.InstancedMesh;
  private decalCursor = 0;
  private scorches: THREE.InstancedMesh;
  private scorchCursor = 0;
  private casingMesh: THREE.InstancedMesh;
  private casings: Body[] = [];
  private debrisMesh: THREE.InstancedMesh;
  private debris: Body[] = [];
  private flash: THREE.PointLight;
  private flashLife = 0;
  private flashPeak = 0;
  private markers: Marker[] = [];
  private lasers: { mesh: THREE.Mesh; seen: boolean }[] = [];
  private lines: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; t: number; dur: number; active: boolean }[] = [];
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler();
  private v = new THREE.Vector3(); private s = new THREE.Vector3(); private z = new THREE.Vector3(0, 0, 1); private n = new THREE.Vector3();
  /** Called when a casing hits the floor (sound). */
  onCasingLand: (x: number, y: number, z: number) => void = () => {};

  /** The supplied animated explosion, scaled per blast (fx/glb-explosion.ts). */
  readonly fireballs: GlbExplosions;

  /** Particle density for the graphics tier (LOW thins sparks, smoke and fire; the fireball stays). */
  setDetail(d: number): void { this.add.detail = this.alpha.detail = this.smoke.detail = this.fire.detail = d; }

  constructor(shadows: boolean) {
    this.root.name = 'fx';
    this.fireballs = new GlbExplosions(this.root);
    this.root.add(this.add.points, this.alpha.points, this.smoke.points, this.fire.points);
    // shockwave: a fresnel dome (bright at the rim, clear in the middle) and a dust ring on the ground
    const domeGeo = new THREE.SphereGeometry(1, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2);
    const ringGeo = new THREE.RingGeometry(0.78, 1, 48); ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const domeMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
        uniforms: { uAlpha: { value: 0 } },
        vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform float uAlpha; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.0 - abs(dot(vN, vV)), 2.5); gl_FragColor = vec4(vec3(1.0, 0.93, 0.82) * f * uAlpha, 1.0);
          #include <colorspace_fragment>
        }`,
      });
      const dome = new THREE.Mesh(domeGeo, domeMat);
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xc9ab80, transparent: true, opacity: 0, depthWrite: false, fog: false }));
      dome.visible = ring.visible = false;
      dome.renderOrder = 8; ring.renderOrder = 4;
      dome.frustumCulled = ring.frustumCulled = false;
      this.root.add(dome, ring);
      this.shocks.push({ active: false, t: 0, dome, ring, r: 1 });
    }

    // tracers: unit box along +Z, stretched per instance
    const tg = new THREE.BoxGeometry(0.022, 0.022, 1); tg.translate(0, 0, 0.5);
    const tm = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.7, 0.7), transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    this.tracerMesh = new THREE.InstancedMesh(tg, tm, 48);
    this.tracerMesh.frustumCulled = false;
    for (let i = 0; i < 48; i++) { this.tracers.push({ active: false, sx: 0, sy: 0, sz: 0, dx: 0, dy: 0, dz: 0, len: 0, t: 0, speed: 0, age: 0 }); this.hide(this.tracerMesh, i); }

    const dg = new THREE.PlaneGeometry(1, 1);
    const dm = new THREE.MeshStandardMaterial({ map: holeTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, roughness: 1 });
    dm.map!.colorSpace = THREE.SRGBColorSpace;
    this.decals = new THREE.InstancedMesh(dg, dm, 160);
    this.decals.frustumCulled = false;
    for (let i = 0; i < 160; i++) this.hide(this.decals, i);
    const sm = new THREE.MeshStandardMaterial({ map: scorchTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, roughness: 1 });
    sm.map!.colorSpace = THREE.SRGBColorSpace;
    this.scorches = new THREE.InstancedMesh(dg, sm, 24);
    this.scorches.frustumCulled = false;
    for (let i = 0; i < 24; i++) this.hide(this.scorches, i);

    const cg = new THREE.CylinderGeometry(0.006, 0.006, 0.04, 6); cg.rotateZ(Math.PI / 2);
    this.casingMesh = new THREE.InstancedMesh(cg, new THREE.MeshStandardMaterial({ color: 0xc9a14a, metalness: 0.9, roughness: 0.35 }), 40);
    this.casingMesh.frustumCulled = false;
    for (let i = 0; i < 40; i++) { this.casings.push(body()); this.hide(this.casingMesh, i); }

    const bg = new THREE.BoxGeometry(1, 1, 1);
    this.debrisMesh = new THREE.InstancedMesh(bg, new THREE.MeshStandardMaterial({ color: 0x2d2f31, roughness: 0.7, metalness: 0.5 }), 96);
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.castShadow = shadows;
    for (let i = 0; i < 96; i++) { this.debris.push(body()); this.hide(this.debrisMesh, i); }

    this.flash = new THREE.PointLight(0xffb060, 0, 26, 1.6);
    this.flash.position.set(0, -100, 0);

    const rg = new THREE.RingGeometry(0.86, 1, 40); rg.rotateX(-Math.PI / 2);
    const fill = new THREE.CircleGeometry(1, 40); fill.rotateX(-Math.PI / 2);
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xff2e3b, transparent: true, opacity: 0, depthWrite: false, fog: false });
      const ring = new THREE.Mesh(rg, mat);
      const inner = new THREE.Mesh(fill, new THREE.MeshBasicMaterial({ color: 0xff2e3b, transparent: true, opacity: 0.14, depthWrite: false, fog: false }));
      ring.add(inner);
      ring.visible = false;
      ring.renderOrder = 4;
      this.root.add(ring);
      this.markers.push({ mesh: ring, mat, t: 0, dur: 1, active: false, radius: 1 });
    }
    const lg = new THREE.BoxGeometry(0.03, 0.03, 1); lg.translate(0, 0, 0.5);
    for (let i = 0; i < 6; i++) {
      const mesh = new THREE.Mesh(lg, new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.2, 0.2), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.lasers.push({ mesh, seen: false });
    }
    // ground telegraphs: strafing lines, bombing corridors, cannon rakes (red, pulsing faster as they close)
    const lineGeo = new THREE.PlaneGeometry(1, 1); lineGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xff2e3b, transparent: true, opacity: 0, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
      const mesh = new THREE.Mesh(lineGeo, mat);
      mesh.visible = false; mesh.renderOrder = 4; mesh.frustumCulled = false;
      this.root.add(mesh);
      this.lines.push({ mesh, mat, t: 0, dur: 1, active: false });
    }
    this.root.add(this.tracerMesh, this.decals, this.scorches, this.casingMesh, this.debrisMesh, this.flash);
  }

  /** New game: removes every decal, scorch, tracer, casing, particle and pending blast. */
  clear(): void {
    this.add.clear(); this.alpha.clear(); this.fire.clear(); this.smoke.clear();
    for (const b of this.booms) b.active = false;
    for (const sh of this.shocks) { sh.active = false; sh.dome.visible = sh.ring.visible = false; }
    for (let i = 0; i < this.tracers.length; i++) { this.tracers[i].active = false; this.hide(this.tracerMesh, i); }
    for (let i = 0; i < 160; i++) this.hide(this.decals, i);
    for (let i = 0; i < 24; i++) this.hide(this.scorches, i);
    for (let i = 0; i < this.casings.length; i++) { this.casings[i].active = false; this.hide(this.casingMesh, i); }
    for (let i = 0; i < this.debris.length; i++) { this.debris[i].active = false; this.hide(this.debrisMesh, i); }
    for (let i = 0; i < this.markers.length; i++) this.endMarker(i);
    for (let i = 0; i < this.lines.length; i++) this.endTelegraph(i);
    this.flashLife = 0; this.flash.intensity = 0;
    this.decalCursor = 0; this.scorchCursor = 0;
  }

  setViewport(height: number, fov: number): void { this.add.setScale(height, fov); this.alpha.setScale(height, fov); this.fire.setScale(height, fov); this.smoke.setScale(height, fov); }

  private hide(mesh: THREE.InstancedMesh, i: number): void {
    this.m.makeScale(0, 0, 0); this.m.setPosition(0, -999, 0);
    mesh.setMatrixAt(i, this.m);
    mesh.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------- API

  impact(x: number, y: number, z: number, nx: number, ny: number, nz: number, surface: ImpactSurface, decal: boolean): void {
    const rr = Math.random;
    const burst = (n: number, speed: number, r: number, g: number, b: number, size: number, life: number, additive: boolean, grav: number) => {
      for (let i = 0; i < n; i++) {
        const vx = nx * speed * (0.4 + rr()) + (rr() - 0.5) * speed;
        const vy = ny * speed * (0.4 + rr()) + (rr() - 0.5) * speed + speed * 0.3;
        const vz = nz * speed * (0.4 + rr()) + (rr() - 0.5) * speed;
        (additive ? this.add : this.alpha).emit(x, y, z, vx, vy, vz, life * (0.6 + rr() * 0.8), size, size * (additive ? 0.3 : 2.2), r, g, b, additive ? 1 : 0.55, grav, additive ? 2 : 3.5);
      }
    };
    switch (surface) {
      case 'metal': burst(7, 6, 3, 1.6, 0.5, 0.05, 0.3, true, 9); burst(2, 1, 0.5, 0.48, 0.45, 0.12, 0.5, false, 0.5); break;
      case 'armour': burst(8, 5, 3, 1.7, 0.6, 0.05, 0.28, true, 9); burst(4, 3, 0.12, 0.12, 0.13, 0.06, 0.7, false, 9); break;
      case 'crit': burst(14, 7, 4, 1.4, 0.4, 0.07, 0.35, true, 8); burst(5, 4, 0.1, 0.1, 0.1, 0.08, 0.8, false, 9); break;
      case 'energy': burst(10, 4, 3, 0.6, 0.3, 0.08, 0.3, true, 0); break;
      case 'glass': burst(8, 3, 1.6, 1.8, 2, 0.03, 0.4, true, 9); break;
      case 'sand': burst(6, 2.2, 0.7, 0.6, 0.45, 0.25, 0.8, false, 1.5); break;
      default: burst(5, 2.5, 0.75, 0.72, 0.66, 0.2, 0.7, false, 2); burst(3, 4, 0.6, 0.58, 0.55, 0.05, 0.5, false, 9); break;
    }
    if (decal) this.decal(x, y, z, nx, ny, nz, 0.13 + Math.random() * 0.05);
  }

  decal(x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number): void {
    this.n.set(nx, ny, nz);
    this.q.setFromUnitVectors(this.z, this.n);
    this.e.set(0, 0, Math.random() * Math.PI * 2);
    this.q.multiply(new THREE.Quaternion().setFromEuler(this.e));
    this.m.compose(this.v.set(x + nx * DECAL_OFFSET, y + ny * DECAL_OFFSET, z + nz * DECAL_OFFSET), this.q, this.s.set(size, size, size));
    this.decals.setMatrixAt(this.decalCursor, this.m);
    this.decals.instanceMatrix.needsUpdate = true;
    this.decalCursor = (this.decalCursor + 1) % 160;
  }

  scorch(x: number, y: number, z: number, size: number): void {
    this.q.setFromAxisAngle(this.v.set(1, 0, 0), -Math.PI / 2);
    this.q.multiply(new THREE.Quaternion().setFromAxisAngle(this.z, Math.random() * 6.28));
    this.m.compose(this.v.set(x, y + 0.015, z), this.q, this.s.set(size, size, size));
    this.scorches.setMatrixAt(this.scorchCursor, this.m);
    this.scorches.instanceMatrix.needsUpdate = true;
    this.scorchCursor = (this.scorchCursor + 1) % 24;
  }

  tracer(sx: number, sy: number, sz: number, ex: number, ey: number, ez: number, speed = 420): void {
    const dx = ex - sx, dy = ey - sy, dz = ez - sz;
    const len = Math.hypot(dx, dy, dz);
    if (len < 2) return;
    const t = this.tracers.find(k => !k.active) ?? this.tracers[0];
    // the streak must cross the whole distance and vanish within TRACER_LIFE seconds
    const v = Math.max(speed, (len + TRACER_LEN) / TRACER_LIFE);
    t.active = true; t.sx = sx; t.sy = sy; t.sz = sz; t.dx = dx / len; t.dy = dy / len; t.dz = dz / len; t.len = len; t.t = 0; t.speed = v; t.age = 0;
  }

  /** Muzzle flash light pulse + sparks at a world point (enemy fire; the player's flash is on the view model). */
  muzzle(x: number, y: number, z: number, dx: number, dy: number, dz: number, strength = 1): void {
    for (let i = 0; i < 4; i++) this.add.emit(x, y, z, dx * 6 + (Math.random() - 0.5) * 2, dy * 6 + (Math.random() - 0.5) * 2, dz * 6 + (Math.random() - 0.5) * 2, 0.06, 0.35 * strength, 0.1, 3, 1.8, 0.7, 1, 0, 4);
    this.pulse(x, y, z, 6 * strength, 0.06);
  }

  pulse(x: number, y: number, z: number, intensity: number, life: number): void {
    if (intensity < this.flash.intensity && this.flashLife > 0.02) return;
    this.flash.position.set(x, y, z);
    this.flashPeak = intensity; this.flashLife = life;
    this.flash.userData.max = life;
  }

  casing(x: number, y: number, z: number, vx: number, vy: number, vz: number, floor: number): void {
    const c = this.casings.find(k => !k.active) ?? this.casings[0];
    Object.assign(c, { active: true, x, y, z, vx, vy, vz, rx: 0, ry: 0, rz: 0, wx: (Math.random() - 0.5) * 30, wy: (Math.random() - 0.5) * 30, wz: 20, life: 2.5, floor, scale: 1, sound: true });
  }

  /**
   * Three-stage explosion (grenade blueprint). `scale` 1 = frag grenade.
   *   Stage 1, 0.00-0.10 s: white-hot flash, point light, shockwave dome and ground ring, spark burst.
   *   Stage 2, 0.15-0.45 s: roiling orange-gold fireball, shrapnel streaks and debris, desert dust kick-up.
   *   Stage 3, 0.50-2.0 s+: dark grey smoke plume rising with glowing embers.
   */
  explosion(x: number, y: number, z: number, scale: number, debrisColor = 0x3a3c3e): void {
    this.fireballs.spawn(x, y, z, scale);
    const rr = Math.random, s = Math.min(scale, 2.2); // particles cap out; the fireball model carries the size
    // ---- stage 1 (immediate)
    this.pulse(x, y + 0.8, z, 150 * s, 0.16);
    for (let i = 0; i < 2; i++) this.add.emit(x, y + 0.35, z, 0, 0.5, 0, 0.07 + i * 0.03, 1.0 * s, 2.4 * s, 2.6, 2.1, 1.5, 0.9, 0, 0);
    for (let i = 0; i < 46 * s; i++) {
      const a = rr() * Math.PI * 2, u = rr() * 0.9 + 0.05, sp = 14 + rr() * 16;
      const h = Math.sqrt(1 - u * u);
      this.add.emit(x, y + 0.25, z, Math.cos(a) * h * sp, u * sp * 0.9, Math.sin(a) * h * sp, 0.18 + rr() * 0.22, 0.07, 0.02, 5, 3.2, 1.2, 1, 9, 1.5);
    }
    const sh = this.shocks.find(k => !k.active) ?? this.shocks[0];
    sh.active = true; sh.t = 0; sh.r = 2.8 * s;
    sh.dome.position.set(x, Math.max(0, y - 0.2), z); sh.ring.position.set(x, 0.06, z);
    sh.dome.visible = sh.ring.visible = true;
    // shrapnel bodies (metal) fly out at once; their streaks follow in stage 2
    (this.debrisMesh.material as THREE.MeshStandardMaterial).color.setHex(debrisColor);
    for (let i = 0; i < 12 * s; i++) {
      const d = this.debris.find(k => !k.active) ?? this.debris[i % this.debris.length];
      Object.assign(d, { active: true, x, y: y + 0.4, z, vx: (rr() - 0.5) * 16, vy: 3 + rr() * 10, vz: (rr() - 0.5) * 16, rx: rr() * 6, ry: rr() * 6, rz: rr() * 6, wx: (rr() - 0.5) * 20, wy: (rr() - 0.5) * 20, wz: (rr() - 0.5) * 20, life: 2.2 + rr() * 1.5, floor: 0, scale: 0.05 + rr() * 0.14 * s, sound: false });
    }
    if (y < 1.5) this.scorch(x, 0, z, 3.2 * s);
    // stages 2 and 3 are emitted over time in update()
    const b = this.booms.find(k => !k.active) ?? this.booms[0];
    Object.assign(b, { active: true, t: 0, x, y, z, s, fireAcc: 0, smokeAcc: 0, emberAcc: 0, shrapnel: false, dust: false });
  }

  private updateBooms(dt: number): void {
    const rr = Math.random;
    for (const b of this.booms) {
      if (!b.active) continue;
      b.t += dt;
      const { x, y, z, s, t } = b;
      // ---- stage 2: fireball (0.03-0.42 s), cooling from white-gold to deep orange
      if (t > 0.03 && t < 0.42) {
        b.fireAcc += dt * 220 * s;
        const hot = 1 - Math.min(1, (t - 0.03) / 0.39);
        while (b.fireAcc >= 1) {
          b.fireAcc -= 1;
          const a = rr() * Math.PI * 2, rad = rr() * 0.9 * s, up = rr();
          const sp = 1.5 + rr() * 4 * s;
          this.fire.emit(x + Math.cos(a) * rad, y + 0.3 + up * 1.2 * s, z + Math.sin(a) * rad,
            Math.cos(a) * sp, 2.2 + up * 4.5, Math.sin(a) * sp,
            0.32 + rr() * 0.35, 0.9 * s, (2.2 + rr() * 1.4) * s,
            1.7 + hot * 0.7, 0.72 + hot * 0.45, 0.14 + hot * 0.16, 0.85, 0.2, 0.03, 0.36, -3.5, 2.6, 0.05);
        }
      }
      // shrapnel streaks and desert dust kick-up
      if (!b.shrapnel && t > 0.12) {
        b.shrapnel = true;
        for (let i = 0; i < 26 * s; i++) {
          const a = rr() * Math.PI * 2, u = rr() * 0.7 + 0.1, sp = 20 + rr() * 14;
          const h = Math.sqrt(1 - u * u);
          this.add.emit(x, y + 0.4, z, Math.cos(a) * h * sp, u * sp, Math.sin(a) * h * sp, 0.4 + rr() * 0.35, 0.09, 0.03, 4, 2.4, 1, 1, 14, 0.6);
        }
      }
      if (!b.dust && t > 0.06) {
        b.dust = true;
        for (let i = 0; i < 30 * s; i++) {
          const a = rr() * Math.PI * 2, sp = 4 + rr() * 6 * s;
          const c = 0.55 + rr() * 0.12;
          this.smoke.emit(x + Math.cos(a) * 0.6, 0.25 + rr() * 0.4, z + Math.sin(a) * 0.6, Math.cos(a) * sp, 0.6 + rr() * 1.4, Math.sin(a) * sp,
            1.4 + rr() * 1.2, 0.9 * s, (3 + rr() * 1.8) * s, c * 1.12, c * 0.95, c * 0.72, c * 0.95, c * 0.85, c * 0.7, 0.62, 0.15, 2.4, 0.04);
        }
      }
      // ---- stage 3: smoke plume (0.35-1.7 s) climbing as a column, with embers
      if (t > 0.35 && t < 1.7) {
        b.smokeAcc += dt * 95 * s;
        const col = (t - 0.35) * 2.4 * s;
        while (b.smokeAcc >= 1) {
          b.smokeAcc -= 1;
          const a = rr() * Math.PI * 2, rad = rr() * (0.5 + col * 0.25);
          const g = 0.09 + rr() * 0.06;
          this.smoke.emit(x + Math.cos(a) * rad, y + 0.5 + col * rr(), z + Math.sin(a) * rad,
            Math.cos(a) * 0.7, 2.0 + rr() * 2.0, Math.sin(a) * 0.7,
            2.6 + rr() * 1.6, 1.3 * s, (4.6 + rr() * 2.4) * s,
            g * 1.5, g * 1.3, g * 1.1, g, g * 0.97, g * 0.95, 0.92, -0.45, 0.65, 0.1);
        }
        b.emberAcc += dt * 34 * s;
        while (b.emberAcc >= 1) {
          b.emberAcc -= 1;
          this.add.emit(x + (rr() - 0.5) * 1.4 * s, y + 0.3 + rr() * col, z + (rr() - 0.5) * 1.4 * s,
            (rr() - 0.5) * 1.6, 1.2 + rr() * 2.4, (rr() - 0.5) * 1.6, 1.1 + rr() * 1.2, 0.05, 0.02, 3.4, 1.3, 0.3, 1, 0.9, 0.4);
        }
      }
      if (t > 1.8) b.active = false;
    }
    // shockwaves: the dome swells and fades in about 0.25 s, the dust ring runs out further
    for (const sh of this.shocks) {
      if (!sh.active) continue;
      sh.t += dt;
      const kd = Math.min(1, sh.t / 0.26), ease = 1 - Math.pow(1 - kd, 3);
      sh.dome.scale.setScalar(0.3 + sh.r * ease);
      (sh.dome.material as THREE.ShaderMaterial).uniforms.uAlpha.value = 0.45 * (1 - kd) * (1 - kd);
      const kr = Math.min(1, sh.t / 0.5), er = 1 - Math.pow(1 - kr, 2);
      sh.ring.scale.setScalar(0.4 + sh.r * 1.7 * er);
      (sh.ring.material as THREE.MeshBasicMaterial).opacity = 0.42 * (1 - kr);
      if (sh.t > 0.5) { sh.active = false; sh.dome.visible = sh.ring.visible = false; }
    }
  }

  /** Armour fragments and sparks when an enemy breaks apart (no gore). */
  shatter(x: number, y: number, z: number, color = 0x26282b): void {
    (this.debrisMesh.material as THREE.MeshStandardMaterial).color.setHex(color);
    for (let i = 0; i < 6; i++) {
      const d = this.debris.find(k => !k.active) ?? this.debris[i];
      Object.assign(d, { active: true, x, y, z, vx: (Math.random() - 0.5) * 5, vy: 2 + Math.random() * 4, vz: (Math.random() - 0.5) * 5, rx: 0, ry: 0, rz: 0, wx: 8, wy: 5, wz: 3, life: 1.6, floor: 0, scale: 0.07 + Math.random() * 0.08, sound: false });
    }
    this.impact(x, y, z, 0, 1, 0, 'armour', false);
  }

  /** Ground warning circle (lobber shells, grenades). Returns a handle for moveMarker/endMarker. */
  marker(x: number, z: number, radius: number, duration: number): number {
    let i = this.markers.findIndex(k => !k.active);
    if (i < 0) i = 0;
    const mk = this.markers[i];
    mk.active = true; mk.t = 0; mk.dur = duration; mk.radius = radius;
    mk.mesh.visible = true;
    mk.mesh.position.set(x, 0.05, z);
    mk.mesh.scale.setScalar(radius);
    return i;
  }
  moveMarker(i: number, x: number, z: number): void { const mk = this.markers[i]; if (mk?.active) mk.mesh.position.set(x, 0.05, z); }
  endMarker(i: number): void { const mk = this.markers[i]; if (mk) { mk.active = false; mk.mesh.visible = false; } }

  /** Red ground telegraph from (x1,z1) to (x2,z2), `width` metres wide, for `dur` seconds. */
  telegraph(x1: number, z1: number, x2: number, z2: number, width: number, dur: number): number {
    let i = this.lines.findIndex(l => !l.active);
    if (i < 0) i = 0;
    const l = this.lines[i];
    const len = Math.hypot(x2 - x1, z2 - z1);
    l.active = true; l.t = 0; l.dur = dur;
    l.mesh.visible = true;
    l.mesh.position.set((x1 + x2) / 2, 0.07, (z1 + z2) / 2);
    l.mesh.rotation.set(0, Math.atan2(x2 - x1, z2 - z1), 0);
    l.mesh.scale.set(width, 1, len);
    return i;
  }
  endTelegraph(i: number): void { const l = this.lines[i]; if (l) { l.active = false; l.mesh.visible = false; } }

  /** Dark smoke puff (burning aircraft trails, wrecks). */
  smokePuff(x: number, y: number, z: number, size: number): void {
    const g = 0.08 + Math.random() * 0.05;
    this.smoke.emit(x, y, z, (Math.random() - 0.5) * 0.6, 0.6 + Math.random() * 0.6, (Math.random() - 0.5) * 0.6, 1.4 + Math.random() * 0.8, size, size * 3.2, g * 1.6, g * 1.3, g * 1.1, g, g, g, 0.8, -0.3, 0.8, 0.1);
  }
  /** Fire puff (burning engines). */
  firePuff(x: number, y: number, z: number, size: number): void {
    this.fire.emit(x, y, z, (Math.random() - 0.5), 0.5 + Math.random(), (Math.random() - 0.5), 0.25 + Math.random() * 0.2, size, size * 2, 2.2, 1.0, 0.25, 0.9, 0.25, 0.04, 0.6, -2, 2, 0.05);
  }
  /** Spark burst at a point (hits on aircraft). */
  sparks(x: number, y: number, z: number, n = 10): void { this.impact(x, y, z, 0, 1, 0, 'metal', false); void n; }

  /** Draw an aim laser for this frame (call every frame while it should show). */
  laser(slot: number, sx: number, sy: number, sz: number, ex: number, ey: number, ez: number, strength: number): void {
    const l = this.lasers[slot % this.lasers.length];
    const dx = ex - sx, dy = ey - sy, dz = ez - sz;
    const len = Math.hypot(dx, dy, dz);
    l.mesh.visible = true; l.seen = true;
    l.mesh.position.set(sx, sy, sz);
    this.n.set(dx / len, dy / len, dz / len);
    l.mesh.quaternion.setFromUnitVectors(this.z, this.n);
    l.mesh.scale.set(1 + strength, 1 + strength, len);
    (l.mesh.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.6 * strength;
  }

  update(dt: number): void {
    this.fireballs.update(dt);
    this.updateBooms(dt);
    this.add.update(dt);
    this.alpha.update(dt);
    this.fire.update(dt);
    this.smoke.update(dt);
    // tracers
    for (let i = 0; i < this.tracers.length; i++) {
      const t = this.tracers[i];
      if (!t.active) continue;
      t.t += t.speed * dt;
      t.age += dt;
      // the tail runs on past the wall (it is not clamped like the head), so every streak ends;
      // the hard age limit is a second guard against any streak staying on screen
      const head = Math.min(t.len, t.t), tail = Math.max(0, t.t - TRACER_LEN);
      if (tail >= t.len - 0.05 || t.age > TRACER_LIFE + 0.02) { t.active = false; this.hide(this.tracerMesh, i); continue; }
      this.v.set(t.sx + t.dx * tail, t.sy + t.dy * tail, t.sz + t.dz * tail);
      this.n.set(t.dx, t.dy, t.dz);
      this.q.setFromUnitVectors(this.z, this.n);
      this.m.compose(this.v, this.q, this.s.set(1, 1, head - tail));
      this.tracerMesh.setMatrixAt(i, this.m);
    }
    this.tracerMesh.instanceMatrix.needsUpdate = true;
    this.stepBodies(this.casings, this.casingMesh, dt, true);
    this.stepBodies(this.debris, this.debrisMesh, dt, false);
    // flash
    if (this.flashLife > 0) {
      this.flashLife -= dt;
      const max = (this.flash.userData.max as number) || 0.1;
      this.flash.intensity = Math.max(0, this.flashPeak * (this.flashLife / max));
    } else if (this.flash.intensity !== 0) this.flash.intensity = 0;
    // markers pulse
    for (const mk of this.markers) {
      if (!mk.active) continue;
      mk.t += dt;
      const k = Math.min(1, mk.t / mk.dur);
      mk.mat.opacity = 0.55 + 0.45 * Math.sin(mk.t * (10 + k * 20));
      if (mk.t > mk.dur + 0.15) this.endMarker(this.markers.indexOf(mk));
    }
    for (const l of this.lasers) { if (!l.seen) l.mesh.visible = false; l.seen = false; }
    for (const l of this.lines) {
      if (!l.active) continue;
      l.t += dt;
      const k = Math.min(1, l.t / l.dur);
      l.mat.opacity = (0.32 + 0.3 * Math.sin(l.t * (8 + k * 26))) * Math.min(1, l.t * 8);
      if (l.t > l.dur) { l.active = false; l.mesh.visible = false; }
    }
  }

  private stepBodies(list: Body[], mesh: THREE.InstancedMesh, dt: number, casing: boolean): void {
    let dirty = false;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b.active) continue;
      dirty = true;
      b.life -= dt;
      if (b.life <= 0) { b.active = false; this.hide(mesh, i); continue; }
      b.vy -= 18 * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      b.rx += b.wx * dt; b.ry += b.wy * dt; b.rz += b.wz * dt;
      if (b.y < b.floor + 0.02) {
        b.y = b.floor + 0.02;
        if (b.vy < -1.5 && b.sound && casing) { this.onCasingLand(b.x, b.y, b.z); b.sound = false; }
        b.vy *= -0.35; b.vx *= 0.6; b.vz *= 0.6; b.wx *= 0.5; b.wy *= 0.5; b.wz *= 0.5;
      }
      const sc = b.scale * Math.min(1, b.life * 2);
      this.e.set(b.rx, b.ry, b.rz);
      this.q.setFromEuler(this.e);
      this.m.compose(this.v.set(b.x, b.y, b.z), this.q, this.s.set(sc, sc, sc));
      mesh.setMatrixAt(i, this.m);
    }
    if (dirty) mesh.instanceMatrix.needsUpdate = true;
  }
}

function body(): Body { return { active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, wx: 0, wy: 0, wz: 0, life: 0, floor: 0, scale: 1, sound: false }; }

/** Cloudy puff: many soft blobs; the fire version is brighter in the core. */
function puffTexture(fire: boolean): THREE.CanvasTexture {
  const S = 128;
  const c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d')!;
  let seed = fire ? 7 : 3;
  const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 34; i++) {
    const a = r() * Math.PI * 2, d = Math.pow(r(), 0.8) * S * 0.26;
    const x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d, rad = S * (0.12 + r() * 0.16);
    const shade = fire ? 0.75 + r() * 0.25 : 0.7 + r() * 0.3;
    const v = Math.round(shade * 255);
    const rg = g.createRadialGradient(x, y, 0, x, y, rad);
    rg.addColorStop(0, `rgba(${v},${v},${v},${fire ? 0.5 : 0.42})`);
    rg.addColorStop(1, `rgba(${v},${v},${v},0)`);
    g.fillStyle = rg; g.fillRect(0, 0, S, S);
  }
  if (fire) {
    const core = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S * 0.3);
    core.addColorStop(0, 'rgba(255,255,255,0.6)'); core.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = core; g.fillRect(0, 0, S, S);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function holeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const rg = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  rg.addColorStop(0, 'rgba(10,10,10,1)'); rg.addColorStop(0.25, 'rgba(25,22,20,0.95)'); rg.addColorStop(0.5, 'rgba(60,55,50,0.45)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function scorchTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 26; i++) {
    const x = 64 + (Math.random() - 0.5) * 50, y = 64 + (Math.random() - 0.5) * 50, r = 14 + Math.random() * 30;
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(12,10,8,0.5)'); rg.addColorStop(1, 'rgba(12,10,8,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(c);
}
