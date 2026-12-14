// Drifting dust motes around the camera. Positions wrap in the vertex shader, so the
// CPU does nothing per frame except update two uniforms.
import * as THREE from 'three';

const BOX = new THREE.Vector3(60, 18, 60);

export class Dust {
  readonly points: THREE.Points;
  private mat: THREE.ShaderMaterial;

  constructor(count: number, pixelRatio: number) {
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    let s = 1234567;
    const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    for (let i = 0; i < count; i++) {
      pos[i * 3] = r() * BOX.x; pos[i * 3 + 1] = r() * BOX.y; pos[i * 3 + 2] = r() * BOX.z;
      seed[i] = r();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: {
        uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uBox: { value: BOX.clone() },
        uWind: { value: new THREE.Vector3(1.6, 0.05, 0.7) }, uColor: { value: new THREE.Color(0xe2cfa6) },
        uOpacity: { value: 0.3 }, uSize: { value: 26 * pixelRatio },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        uniform float uTime; uniform vec3 uCam; uniform vec3 uBox; uniform vec3 uWind; uniform float uSize;
        varying float vFade;
        void main() {
          vec3 p = position + uWind * uTime * (0.6 + aSeed * 0.8);
          p.y += sin(uTime * 0.7 + aSeed * 40.0) * 0.6;
          vec3 origin = uCam - uBox * 0.5;
          p = mod(p - origin, uBox) + origin;
          p.y = max(p.y, 0.05);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float d = -mv.z;
          gl_PointSize = uSize * (0.35 + aSeed * 0.65) / max(d, 0.5);
          // fade near the wrap boundary and very close to the lens
          vec3 q = abs(p - uCam) / (uBox * 0.5);
          vFade = (1.0 - smoothstep(0.75, 1.0, max(q.x, max(q.y, q.z)))) * smoothstep(0.6, 2.0, d);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uOpacity;
        varying float vFade;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float a = smoothstep(0.5, 0.0, length(c)) * uOpacity * vFade;
          if (a < 0.01) discard;
          gl_FragColor = vec4(uColor, a);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    this.points.name = 'dust';
  }

  update(time: number, cam: THREE.Vector3, color: THREE.Color, opacity: number): void {
    const u = this.mat.uniforms;
    u.uTime.value = time;
    (u.uCam.value as THREE.Vector3).copy(cam);
    (u.uColor.value as THREE.Color).copy(color);
    u.uOpacity.value = opacity;
  }

  setPixelRatio(pr: number): void { this.mat.uniforms.uSize.value = 26 * pr; }
}
