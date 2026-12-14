// Lighting and sky. Three states (afternoon, dusk, night) with setLightingState(name, seconds)
// blending everything: sun/moon direction and colour, hemisphere fill, PBR environment,
// HDRI sky (CC0 Poly Haven when downloaded, procedural otherwise), fog, exposure,
// searchlights and runway lights. ACES tone mapping is set on the renderer in main.ts.
import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import type { AssetManifest } from '../core/assets';
import { assetUrl } from '../core/assets';
import type { TierSpec } from '../core/quality';
import type { Searchlight } from './world-view';

const STORM_FOG = new THREE.Color(0xb08a55);
export type LightingName = 'afternoon' | 'dusk' | 'night';
export const LIGHTING_STATES: LightingName[] = ['afternoon', 'dusk', 'night'];

interface LightingDef {
  sunElev: number; sunAzim: number; sunColor: number; sunIntensity: number;
  hemiSky: number; hemiGround: number; hemiIntensity: number;
  envIntensity: number; skyIntensity: number;
  fogColor: number; fogDensity: number; exposure: number;
  zenith: number; horizon: number; ground: number; haze: number; stars: number;
  searchlights: number; runwayLights: number;
  dustColor: number; dustOpacity: number;
}

const DEFS: Record<LightingName, LightingDef> = {
  afternoon: {
    sunElev: 34, sunAzim: 245, sunColor: 0xfff0d8, sunIntensity: 3.1,
    hemiSky: 0xbcd2ea, hemiGround: 0x9c7d58, hemiIntensity: 0.55,
    envIntensity: 0.75, skyIntensity: 1.0,
    fogColor: 0xd2c2a0, fogDensity: 0.0042, exposure: 0.95,
    zenith: 0x4d7fb8, horizon: 0xe6d6b8, ground: 0xb79c76, haze: 0.8, stars: 0,
    searchlights: 0, runwayLights: 0.25,
    dustColor: 0xe2cfa6, dustOpacity: 0.32,
  },
  dusk: {
    sunElev: 5, sunAzim: 262, sunColor: 0xff8a48, sunIntensity: 2.1,
    hemiSky: 0x8676a6, hemiGround: 0x5e4232, hemiIntensity: 0.42,
    envIntensity: 0.55, skyIntensity: 0.9,
    fogColor: 0xa9765e, fogDensity: 0.0056, exposure: 1.12,
    zenith: 0x24315e, horizon: 0xf08a4c, ground: 0x6b4b38, haze: 1.0, stars: 0.15,
    searchlights: 0.35, runwayLights: 1.4,
    dustColor: 0xf0a070, dustOpacity: 0.36,
  },
  night: {
    sunElev: 38, sunAzim: 130, sunColor: 0x9db4ff, sunIntensity: 0.42,
    hemiSky: 0x1c2848, hemiGround: 0x0c0a09, hemiIntensity: 0.3,
    envIntensity: 0.22, skyIntensity: 0.55,
    fogColor: 0x0e1424, fogDensity: 0.0075, exposure: 1.35,
    zenith: 0x02040b, horizon: 0x18213a, ground: 0x0a0b0e, haze: 0.5, stars: 1,
    searchlights: 1, runwayLights: 3.2,
    dustColor: 0x8fa0c8, dustOpacity: 0.22,
  },
};

/** Live, blendable parameter set (preallocated; updated in place each frame). */
class Params {
  sunElev = 0; sunAzim = 0; sunIntensity = 0; hemiIntensity = 0; envIntensity = 0; skyIntensity = 0;
  fogDensity = 0; exposure = 1; haze = 0; stars = 0; searchlights = 0; runwayLights = 0; dustOpacity = 0;
  sunColor = new THREE.Color(); hemiSky = new THREE.Color(); hemiGround = new THREE.Color();
  fogColor = new THREE.Color(); zenith = new THREE.Color(); horizon = new THREE.Color(); ground = new THREE.Color();
  dustColor = new THREE.Color();

  set(d: LightingDef): this {
    this.sunElev = d.sunElev; this.sunAzim = d.sunAzim; this.sunIntensity = d.sunIntensity;
    this.hemiIntensity = d.hemiIntensity; this.envIntensity = d.envIntensity; this.skyIntensity = d.skyIntensity;
    this.fogDensity = d.fogDensity; this.exposure = d.exposure; this.haze = d.haze; this.stars = d.stars;
    this.searchlights = d.searchlights; this.runwayLights = d.runwayLights; this.dustOpacity = d.dustOpacity;
    this.sunColor.setHex(d.sunColor); this.hemiSky.setHex(d.hemiSky); this.hemiGround.setHex(d.hemiGround);
    this.fogColor.setHex(d.fogColor); this.zenith.setHex(d.zenith); this.horizon.setHex(d.horizon);
    this.ground.setHex(d.ground); this.dustColor.setHex(d.dustColor);
    return this;
  }

  lerpBetween(a: Params, b: Params, t: number): void {
    this.sunElev = lerp(a.sunElev, b.sunElev, t);
    const da = ((b.sunAzim - a.sunAzim + 540) % 360) - 180; // shortest arc
    this.sunAzim = a.sunAzim + da * t;
    this.sunIntensity = lerp(a.sunIntensity, b.sunIntensity, t); this.hemiIntensity = lerp(a.hemiIntensity, b.hemiIntensity, t);
    this.envIntensity = lerp(a.envIntensity, b.envIntensity, t); this.skyIntensity = lerp(a.skyIntensity, b.skyIntensity, t);
    this.fogDensity = lerp(a.fogDensity, b.fogDensity, t); this.exposure = lerp(a.exposure, b.exposure, t);
    this.haze = lerp(a.haze, b.haze, t); this.stars = lerp(a.stars, b.stars, t);
    this.searchlights = lerp(a.searchlights, b.searchlights, t); this.runwayLights = lerp(a.runwayLights, b.runwayLights, t);
    this.dustOpacity = lerp(a.dustOpacity, b.dustOpacity, t);
    this.sunColor.lerpColors(a.sunColor, b.sunColor, t); this.hemiSky.lerpColors(a.hemiSky, b.hemiSky, t);
    this.hemiGround.lerpColors(a.hemiGround, b.hemiGround, t); this.fogColor.lerpColors(a.fogColor, b.fogColor, t);
    this.zenith.lerpColors(a.zenith, b.zenith, t); this.horizon.lerpColors(a.horizon, b.horizon, t);
    this.ground.lerpColors(a.ground, b.ground, t); this.dustColor.lerpColors(a.dustColor, b.dustColor, t);
  }

  copy(o: Params): void { this.lerpBetween(o, o, 0); }
}

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uGround; uniform vec3 uFog;
uniform vec3 uSunDir; uniform vec3 uSunColor;
uniform float uHaze; uniform float uStars; uniform float uIntensity;
uniform sampler2D uTexA; uniform sampler2D uTexB;
uniform float uMix; uniform float uWeightA; uniform float uWeightB;
varying vec3 vDir;
vec2 equirectUv(vec3 d) {
  return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
}
float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.42));
  col = mix(col, uGround, smoothstep(0.0, -0.06, h));
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 1600.0) * 30.0 + pow(sd, 18.0) * 0.45 * uHaze + pow(sd, 4.0) * 0.12 * uHaze);
  if (uStars > 0.0) {
    vec3 c = floor(d * 420.0);
    float s = step(0.9975, hash13(c)) * smoothstep(0.05, 0.35, h);
    col += vec3(s) * uStars * (0.6 + 0.4 * hash13(c + 7.0));
  }
  if (uWeightA > 0.0 || uWeightB > 0.0) {
    vec2 uv = equirectUv(d);
    float hm = smoothstep(-0.01, 0.08, h);
    vec3 a = uWeightA > 0.0 ? mix(col, texture2D(uTexA, uv).rgb, hm) : col;
    vec3 b = uWeightB > 0.0 ? mix(col, texture2D(uTexB, uv).rgb, hm) : col;
    col = mix(a, b, uMix);
  }
  col = mix(col, uFog, smoothstep(0.16, 0.0, h) * clamp(uHaze, 0.0, 1.0));
  gl_FragColor = vec4(col * uIntensity, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Environment {
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly fog: THREE.FogExp2;
  readonly sky: THREE.Mesh;
  readonly params = new Params();
  private from = new Params();
  private to = new Params();
  private blendT = 1;
  private blendDur = 0;
  private skyMat: THREE.ShaderMaterial;
  current: LightingName = 'afternoon';
  private target: LightingName = 'afternoon';
  private pmrem: THREE.PMREMGenerator;
  private envMaps = new Map<LightingName, THREE.Texture>();
  private hdris = new Map<LightingName, THREE.Texture>();
  private hdriLoading = new Set<LightingName>();
  private envSwapped = true;
  private spots: { light: THREE.SpotLight | null; cone: THREE.Mesh; def: Searchlight }[] = [];
  private coneMat: THREE.ShaderMaterial;
  private sunDir = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private down = new THREE.Vector3(0, -1, 0);
  private time = 0;
  private runwayLightMat: THREE.MeshBasicMaterial | null = null;
  private runwayBase = new THREE.Color(0xffc46b);

  constructor(
    private scene: THREE.Scene, private renderer: THREE.WebGLRenderer,
    private tier: TierSpec, private manifest: AssetManifest, searchlights: Searchlight[],
  ) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.fog = new THREE.FogExp2(0xd2c2a0, 0.004);
    scene.fog = this.fog;

    this.hemi = new THREE.HemisphereLight(0xbcd2ea, 0x9c7d58, 0.5);
    scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = tier.shadowMapSize > 0;
    if (this.sun.castShadow) {
      const s = this.sun.shadow;
      s.mapSize.set(tier.shadowMapSize, tier.shadowMapSize);
      const e = tier.shadowExtent;
      s.camera.left = -e; s.camera.right = e; s.camera.top = e; s.camera.bottom = -e;
      s.camera.near = 1; s.camera.far = 220;
      s.bias = -0.0004; s.normalBias = 0.035;
      s.camera.updateProjectionMatrix();
    }
    scene.add(this.sun, this.sun.target);

    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uGround: { value: new THREE.Color() },
        uFog: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() },
        uHaze: { value: 1 }, uStars: { value: 0 }, uIntensity: { value: 1 },
        uTexA: { value: null }, uTexB: { value: null }, uMix: { value: 0 }, uWeightA: { value: 0 }, uWeightB: { value: 0 },
      },
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), this.skyMat);
    this.sky.name = 'sky';
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    scene.add(this.sky);

    // Searchlights: volumetric cones always (cheap, additive), real spot lights on MEDIUM/HIGH.
    this.coneMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: { uStrength: { value: 0 }, uColor: { value: new THREE.Color(0xdfe8ff) } },
      vertexShader: 'varying float vT; void main(){ vT = -position.y / 46.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform float uStrength; uniform vec3 uColor; varying float vT; void main(){ float a = uStrength * 0.16 * pow(1.0 - clamp(vT,0.0,1.0), 1.6); gl_FragColor = vec4(uColor * a, a); }',
    });
    const coneGeom = new THREE.ConeGeometry(4.2, 46, 20, 1, true);
    coneGeom.translate(0, -23, 0); // tip at origin, extending along -Y
    for (const def of searchlights) {
      const cone = new THREE.Mesh(coneGeom, this.coneMat);
      cone.position.copy(def.pos);
      cone.frustumCulled = false;
      cone.renderOrder = 5;
      cone.visible = false;
      scene.add(cone);
      let light: THREE.SpotLight | null = null;
      if (tier.spotLights) {
        light = new THREE.SpotLight(0xe6eeff, 0, 70, 0.09, 0.5, 1.2);
        light.position.copy(def.pos);
        scene.add(light, light.target);
      }
      this.spots.push({ light, cone, def });
    }

    this.from.set(DEFS.afternoon); this.to.set(DEFS.afternoon); this.params.set(DEFS.afternoon);
    this.buildProceduralEnvMaps();
    this.apply();
  }

  bindRunwayLights(mat: THREE.MeshBasicMaterial): void { this.runwayLightMat = mat; }

  /** Blend to a lighting state over `seconds` (0 = instant). */
  setLightingState(name: LightingName, seconds = 0): void {
    if (!DEFS[name]) throw new Error(`unknown lighting state ${name}`);
    this.ensureHdri(name);
    this.from.copy(this.params);
    this.to.set(DEFS[name]);
    // sky textures: A = what is on screen now, B = target
    const u = this.skyMat.uniforms;
    const curTex = this.hdris.get(this.blendT >= 0.5 ? this.target : this.current) ?? null;
    u.uTexA.value = curTex; u.uWeightA.value = curTex ? 1 : 0;
    const nextTex = this.hdris.get(name) ?? null;
    u.uTexB.value = nextTex; u.uWeightB.value = nextTex ? 1 : 0;
    u.uMix.value = 0;
    this.current = this.blendT >= 0.5 ? this.target : this.current;
    this.target = name;
    this.blendDur = Math.max(0, seconds);
    this.blendT = this.blendDur === 0 ? 1 : 0;
    this.envSwapped = false;
    if (this.blendDur === 0) { this.update(0, null); }
  }

  /** Unit vector toward the sun (read-only). */
  get sunDirection(): THREE.Vector3 { return this.sunDir; }

  get lightingState(): { current: LightingName; target: LightingName; t: number } {
    return { current: this.current, target: this.target, t: this.blendT };
  }

  /** 0..1 dust storm, eased toward stormTarget. */
  storm = 0;
  stormTarget = 0;

  update(dt: number, focus: THREE.Vector3 | null): void {
    this.time += dt;
    this.storm += (this.stormTarget - this.storm) * Math.min(1, dt * 0.6);
    if (this.blendT < 1) {
      this.blendT = Math.min(1, this.blendT + (this.blendDur > 0 ? dt / this.blendDur : 1));
    }
    const t = smooth(this.blendT);
    this.params.lerpBetween(this.from, this.to, t);
    this.skyMat.uniforms.uMix.value = t;
    if (!this.envSwapped && this.blendT >= 0.5) {
      this.envSwapped = true;
      const env = this.envMaps.get(this.target);
      if (env) this.scene.environment = env;
    }
    if (this.blendT >= 1 && this.current !== this.target) this.current = this.target;
    this.apply();
    if (focus) this.followFocus(focus);
    this.updateSearchlights();
  }

  private apply(): void {
    const p = this.params;
    const e = THREE.MathUtils.degToRad(p.sunElev), a = THREE.MathUtils.degToRad(p.sunAzim);
    this.sunDir.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();
    this.sun.color.copy(p.sunColor);
    this.sun.intensity = p.sunIntensity;
    this.hemi.color.copy(p.hemiSky); this.hemi.groundColor.copy(p.hemiGround);
    this.hemi.intensity = p.hemiIntensity;
    this.scene.environmentIntensity = p.envIntensity;
    // dust storm (boss phase 3): thick ochre fog, dimmer sun, dust everywhere
    const st = this.storm;
    this.fog.color.copy(p.fogColor).lerp(STORM_FOG, st * 0.7);
    this.fog.density = p.fogDensity * (1 + st * 2.6);
    this.sun.intensity = p.sunIntensity * (1 - st * 0.45);
    this.renderer.toneMappingExposure = p.exposure;
    const u = this.skyMat.uniforms;
    (u.uZenith.value as THREE.Color).copy(p.zenith);
    (u.uHorizon.value as THREE.Color).copy(p.horizon);
    (u.uGround.value as THREE.Color).copy(p.ground);
    (u.uFog.value as THREE.Color).copy(p.fogColor);
    (u.uSunColor.value as THREE.Color).copy(p.sunColor);
    (u.uSunDir.value as THREE.Vector3).copy(this.sunDir);
    u.uHaze.value = p.haze; u.uStars.value = p.stars; u.uIntensity.value = p.skyIntensity;
    if (this.runwayLightMat) this.runwayLightMat.color.copy(this.runwayBase).multiplyScalar(p.runwayLights);
  }

  /** Keeps the sky centred on the camera and the shadow frustum on the player (texel-snapped). */
  private followFocus(focus: THREE.Vector3): void {
    this.sky.position.copy(focus);
    const ext = this.tier.shadowExtent || 40;
    const texel = (ext * 2) / (this.tier.shadowMapSize || 1024);
    // snap the target in light space to avoid shimmering
    const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 110);
    this.sun.target.updateMatrixWorld();
  }

  private updateSearchlights(): void {
    const s = this.params.searchlights;
    (this.coneMat.uniforms.uStrength as { value: number }).value = s;
    for (const sp of this.spots) {
      const visible = s > 0.02;
      sp.cone.visible = visible;
      const yaw = sp.def.baseYaw + Math.sin(this.time * sp.def.speed) * sp.def.sweep;
      const pitch = -0.2 - 0.06 * Math.sin(this.time * sp.def.speed * 1.7);
      this.tmp.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
      sp.cone.quaternion.setFromUnitVectors(this.down, this.tmp);
      if (sp.light) {
        // never toggle .visible on lights: it changes the light count and recompiles shaders
        sp.light.intensity = s * 900;
        sp.light.target.position.copy(sp.def.pos).addScaledVector(this.tmp, 30);
        sp.light.target.updateMatrixWorld();
      }
    }
  }

  // ---------------------------------------------------------------- environment maps

  private buildProceduralEnvMaps(): void {
    // Render the procedural sky of each state into a PMREM for image-based lighting.
    const envScene = new THREE.Scene();
    const mat = this.skyMat.clone();
    const dome = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), mat);
    envScene.add(dome);
    const saved = new Params().set(DEFS.afternoon);
    for (const name of LIGHTING_STATES) {
      this.params.set(DEFS[name]);
      this.apply();
      // copy current sky uniforms into the clone
      for (const k of Object.keys(this.skyMat.uniforms)) {
        const v = this.skyMat.uniforms[k].value;
        mat.uniforms[k].value = v && typeof v === 'object' && 'clone' in v ? (v as THREE.Color).clone() : v;
      }
      mat.uniforms.uWeightA.value = 0; mat.uniforms.uWeightB.value = 0;
      mat.uniforms.uIntensity.value = 1;
      const rt = this.pmrem.fromScene(envScene, 0, 0.1, 200);
      this.envMaps.set(name, rt.texture);
    }
    this.params.copy(saved);
    dome.geometry.dispose();
    mat.dispose();
    this.scene.environment = this.envMaps.get('afternoon')!;
  }

  private ensureHdri(name: LightingName): void {
    if (!this.tier.hdri) return;
    const path = this.manifest.hdri[name];
    if (!path || this.hdris.has(name) || this.hdriLoading.has(name)) return;
    this.hdriLoading.add(name);
    new RGBELoader().load(assetUrl(path), (tex: THREE.DataTexture) => {
      tex.mapping = THREE.EquirectangularReflectionMapping;
      this.hdris.set(name, tex);
      this.hdriLoading.delete(name);
      // HDRI drives the image-based lighting for this state from now on
      const env = this.pmrem.fromEquirectangular(tex).texture;
      this.envMaps.set(name, env);
      const u = this.skyMat.uniforms;
      if (name === this.target) {
        u.uTexB.value = tex; u.uWeightB.value = 1;
        if (this.blendT >= 1) { u.uTexA.value = tex; u.uWeightA.value = 1; }
        if (this.envSwapped) this.scene.environment = env;
      }
    }, undefined, () => this.hdriLoading.delete(name));
  }

  /** Preload remaining HDRIs in the background (after first frame). */
  preloadAll(): void { for (const n of LIGHTING_STATES) this.ensureHdri(n); }
}

function smooth(t: number): number { return t * t * (3 - 2 * t); }
function lerp(a: number, b: number, t: number): number { return a + (b - a) * t; }
