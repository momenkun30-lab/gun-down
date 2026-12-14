// Dust shafts: soft additive light beams slanting in through the hangar roofs and bays,
// aligned with the sun and tinted by the current dust colour. Six quads, one material.
import * as THREE from 'three';

const SPOTS: [number, number, number][] = [
  // hangar A (centre -42,-27) and hangar B (44,27): roof skylights
  [-46, 7.6, -30], [-40, 7.6, -24], [-36, 7.6, -31],
  [48, 7.6, 30], [42, 7.6, 24], [38, 7.6, 31],
];

export class DustShafts {
  readonly group = new THREE.Group();
  private mat: THREE.ShaderMaterial;
  private beams: THREE.Mesh[] = [];
  private up = new THREE.Vector3(0, 1, 0);
  private toCam = new THREE.Vector3();
  private local = new THREE.Vector3();
  private cr = new THREE.Vector3();
  private white = new THREE.Color(0xfff0d0);

  constructor() {
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(0xffe2b0) }, uOpacity: { value: 0 }, uTime: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform vec3 uColor; uniform float uOpacity; uniform float uTime; varying vec2 vUv;
        void main(){
          float edge = smoothstep(0.0, 0.35, vUv.x) * smoothstep(1.0, 0.65, vUv.x);
          float len = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.8, vUv.y);
          float motes = 0.75 + 0.25 * sin(vUv.y * 22.0 - uTime * 0.6 + vUv.x * 9.0);
          gl_FragColor = vec4(uColor * edge * len * motes * uOpacity, 1.0);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const geo = new THREE.PlaneGeometry(1.6, 9).translate(0, -4.5, 0); // hangs down from its origin
    for (const [x, y, z] of SPOTS) {
      const b = new THREE.Mesh(geo, this.mat);
      b.position.set(x, y, z);
      b.frustumCulled = true;
      this.beams.push(b);
      this.group.add(b);
    }
    this.group.name = 'dustShafts';
  }

  /** sun: unit vector toward the sun; dust: current dust colour and opacity (0 at night). */
  update(time: number, camPos: THREE.Vector3, sun: THREE.Vector3, color: THREE.Color, dustOpacity: number): void {
    const day = THREE.MathUtils.clamp(sun.y * 3, 0, 1);
    const o = dustOpacity * day * 0.55;
    this.group.visible = o > 0.01;
    if (!this.group.visible) return;
    this.mat.uniforms.uOpacity.value = o;
    this.mat.uniforms.uTime.value = time;
    (this.mat.uniforms.uColor.value as THREE.Color).copy(color).lerp(this.white, 0.5);
    const up = this.up, toCam = this.toCam, local = this.local, cr = this.cr;
    for (const b of this.beams) {
      // beam hangs along the light direction, then turns about that axis to face the camera
      b.quaternion.setFromUnitVectors(up, sun);
      toCam.subVectors(camPos, b.position);
      toCam.addScaledVector(sun, -toCam.dot(sun));
      local.set(0, 0, 1).applyQuaternion(b.quaternion);
      b.rotateY(Math.atan2(cr.crossVectors(local, toCam).dot(sun), local.dot(toCam)));
    }
  }
}
