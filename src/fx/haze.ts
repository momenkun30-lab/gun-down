// ULTRA only: volumetric-looking desert haze around the camera. Stacked low dust sheets with
// drifting two-octave noise (thicker near the ground, thinning out with distance) and a handful of
// open-air sun shafts slanting along the sun direction. Additive, depth-tested, no depth writes;
// two draw calls in total.
import * as THREE from 'three';

const sheetVs = /* glsl */`
varying vec3 vW;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const sheetFs = /* glsl */`
uniform float uTime; uniform vec3 uColor; uniform vec3 uCam; uniform float uOpacity; uniform vec3 uSun;
varying vec3 vW;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main() {
  vec2 p = vW.xz * 0.025 + vec2(uTime * 0.035, uTime * 0.012);
  float d = n(p) * 0.65 + n(p * 2.7 + 3.1) * 0.35;
  float r = length(vW.xz - uCam.xz);
  float fade = smoothstep(115.0, 30.0, r) * smoothstep(0.0, 6.0, r);
  float low = smoothstep(9.0, 0.3, vW.y);
  vec3 c = uColor * (0.75 + 0.5 * max(uSun.y, 0.0));
  gl_FragColor = vec4(c * d * fade * low * uOpacity, 1.0);
}`;
const shaftFs = /* glsl */`
uniform vec3 uColor; uniform float uOpacity; uniform float uTime;
varying vec2 vUv;
void main() {
  float edge = smoothstep(0.0, 0.5, vUv.x) * smoothstep(1.0, 0.5, vUv.x);
  float fall = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.55, vUv.y);
  float flick = 0.8 + 0.2 * sin(uTime * 0.6 + vUv.x * 9.0);
  gl_FragColor = vec4(uColor * edge * fall * flick * uOpacity, 1.0);
}`;
const shaftVs = /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

export class Haze {
  readonly group = new THREE.Group();
  private sheets: THREE.Mesh;
  private shafts: THREE.Mesh;
  private sheetMat: THREE.ShaderMaterial;
  private shaftMat: THREE.ShaderMaterial;
  private offsets: THREE.Vector3[] = [];
  private dummy = new THREE.Object3D();

  constructor() {
    this.group.name = 'haze';
    this.sheetMat = new THREE.ShaderMaterial({
      vertexShader: sheetVs, fragmentShader: sheetFs, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0xd9b98c) }, uCam: { value: new THREE.Vector3() }, uOpacity: { value: 0.05 }, uSun: { value: new THREE.Vector3(0, 1, 0) } },
    });
    // six stacked sheets, 240 m wide, merged into one mesh
    const geos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) geos.push(new THREE.PlaneGeometry(240, 240, 1, 1).rotateX(-Math.PI / 2).translate(0, 0.4 + i * 1.5, 0));
    const merged = new THREE.BufferGeometry();
    const pos: number[] = [], idx: number[] = [];
    geos.forEach((g, k) => { const p = g.attributes.position.array as Float32Array; const base = pos.length / 3; pos.push(...p); for (const j of g.index!.array as Uint16Array) idx.push(base + j); void k; });
    merged.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); merged.setIndex(idx);
    this.sheets = new THREE.Mesh(merged, this.sheetMat);
    this.sheets.frustumCulled = false; this.sheets.renderOrder = 5;
    this.group.add(this.sheets);
    // sun shafts: tall soft quads, instanced
    this.shaftMat = new THREE.ShaderMaterial({
      vertexShader: shaftVs.replace('modelViewMatrix * vec4(position, 1.0)', 'modelViewMatrix * instanceMatrix * vec4(position, 1.0)'), fragmentShader: shaftFs,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color(0xffe2b0) }, uOpacity: { value: 0.06 }, uTime: { value: 0 } },
    });
    const N = 10;
    const inst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), this.shaftMat, N);
    inst.frustumCulled = false; inst.renderOrder = 6;
    for (let i = 0; i < N; i++) { const a = (i / N) * Math.PI * 2 + i * 0.7; const r = 35 + (i * 37) % 60; this.offsets.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r)); }
    this.shafts = inst;
    this.group.add(inst);
  }

  update(t: number, cam: THREE.Vector3, sun: THREE.Vector3, dust: THREE.ColorRepresentation, dustOpacity: number): void {
    const u = this.sheetMat.uniforms;
    u.uTime.value = t; (u.uCam.value as THREE.Vector3).copy(cam); (u.uSun.value as THREE.Vector3).copy(sun);
    (u.uColor.value as THREE.Color).set(dust);
    u.uOpacity.value = 0.035 + dustOpacity * 0.25;
    this.sheets.position.set(cam.x, 0, cam.z);
    // shafts lean along the sun (only while it is up)
    const up = Math.max(0, sun.y);
    this.shaftMat.uniforms.uOpacity.value = 0.05 * Math.min(1, up * 3);
    this.shaftMat.uniforms.uTime.value = t;
    this.shafts.visible = up > 0.05;
    const lean = Math.atan2(Math.hypot(sun.x, sun.z), Math.max(0.05, sun.y));
    const yaw = Math.atan2(sun.x, sun.z);
    const inst = this.shafts as THREE.InstancedMesh;
    for (let i = 0; i < this.offsets.length; i++) {
      const o = this.offsets[i];
      this.dummy.position.set(cam.x + o.x, 0, cam.z + o.z);
      this.dummy.rotation.set(0, yaw, 0, 'YXZ');
      this.dummy.rotateX(-lean);
      this.dummy.scale.set(7 + (i % 3) * 4, 90, 1);
      this.dummy.updateMatrix();
      inst.setMatrixAt(i, this.dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  }
}
