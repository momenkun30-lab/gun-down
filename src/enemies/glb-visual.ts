// Imported vehicle / aircraft visuals: a per-instance copy of a GLB with its own materials, patched
// with the same hit-flash / attack-tell uniforms the code-built machines use, plus a rim light so
// dark hulls read against the sky. Moving parts are found by node name.
import * as THREE from 'three';
import { cloneModel, type ModelKey } from '../world/models';

export interface GlbVisual {
  root: THREE.Group;
  mats: THREE.MeshStandardMaterial[];
  part(name: string): THREE.Object3D | undefined;
}

function patch(m: THREE.MeshStandardMaterial, rim: number): THREE.MeshStandardMaterial {
  m.onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uFlash = { value: 0 };
    shader.uniforms.uTell = { value: 0 };
    m.userData.shader = shader;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uFlash;\nuniform float uTell;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
float gvRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
totalEmissiveRadiance += vec3(uFlash) + vec3(0.75, 0.8, 0.85) * gvRim * ${rim.toFixed(2)} + vec3(1.0, 0.08, 0.03) * uTell * (0.2 + gvRim * 1.4);`);
  };
  m.customProgramCacheKey = () => `glbVis${rim.toFixed(2)}`;
  return m;
}

/**
 * A copy of model `key`, scaled, with its vertical centre (or base) at the origin.
 * `center`: 'middle' for aircraft (flight position = centre of mass), 'base' for ground vehicles.
 */
export function glbVisual(key: ModelKey, scale: number, center: 'middle' | 'base', shadows: boolean, rim = 0.22): GlbVisual | null {
  const src = cloneModel(key);
  if (!src) return null;
  const mats: THREE.MeshStandardMaterial[] = [];
  const cache = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  src.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = shadows; mesh.receiveShadow = false;
    const one = (m: THREE.Material) => {
      let c = cache.get(m);
      if (!c) { c = patch((m as THREE.MeshStandardMaterial).clone(), rim); cache.set(m, c); mats.push(c); }
      return c;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(one) : one(mesh.material);
  });
  const box = new THREE.Box3().setFromObject(src);
  const root = new THREE.Group();
  src.scale.setScalar(scale);
  src.position.y = center === 'middle' ? -((box.min.y + box.max.y) / 2) * scale : -box.min.y * scale;
  root.add(src);
  return { root, mats, part: (n: string) => src.getObjectByName(n) };
}

export function setGlbFlash(v: GlbVisual | null, x: number): void {
  if (!v) return;
  for (const m of v.mats) { const s = m.userData.shader as THREE.WebGLProgramParametersWithUniforms | undefined; if (s) s.uniforms.uFlash.value = x; }
}
export function setGlbTell(v: GlbVisual | null, x: number): void {
  if (!v) return;
  for (const m of v.mats) { const s = m.userData.shader as THREE.WebGLProgramParametersWithUniforms | undefined; if (s) s.uniforms.uTell.value = x; }
}
