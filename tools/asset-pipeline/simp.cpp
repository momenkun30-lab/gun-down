// Mesh decimation for game assets: weld, simplify with normal/uv attributes, optimise.
// in/out: u32 vcount, u32 icount, f32 v[vcount*8] (pos3 nrm3 uv2), u32 idx[icount]
#include "meshoptimizer.h"
#include <cstdio>
#include <cstdlib>
#include <vector>
int main(int argc, char** argv) {
  if (argc < 5) { fprintf(stderr, "simp in out target_tris max_error\n"); return 1; }
  FILE* f = fopen(argv[1], "rb"); unsigned vc, ic;
  fread(&vc, 4, 1, f); fread(&ic, 4, 1, f);
  std::vector<float> v(size_t(vc) * 8); std::vector<unsigned> idx(ic);
  fread(v.data(), 4, v.size(), f); fread(idx.data(), 4, ic, f); fclose(f);
  // weld identical vertices
  std::vector<unsigned> remap(vc);
  size_t uv = meshopt_generateVertexRemap(remap.data(), idx.data(), ic, v.data(), vc, 32);
  std::vector<float> wv(uv * 8); std::vector<unsigned> wi(ic);
  meshopt_remapIndexBuffer(wi.data(), idx.data(), ic, remap.data());
  meshopt_remapVertexBuffer(wv.data(), v.data(), vc, 32, remap.data());
  fprintf(stderr, "welded %u -> %zu verts, %u tris\n", vc, uv, ic / 3);
  size_t target = size_t(atoi(argv[3])) * 3; float maxErr = atof(argv[4]);
  const float w[5] = { 0.6f, 0.6f, 0.6f, 1.2f, 1.2f };
  std::vector<unsigned> out(ic); float err = 0;
  size_t oc = meshopt_simplifyWithAttributes(out.data(), wi.data(), ic, wv.data(), uv, 32, wv.data() + 3, 32, w, 5, nullptr, target, maxErr, (argc > 5 ? atoi(argv[5]) : 0), &err);
  if (oc > target * 1.15) { // could not reach the budget with attributes: allow sloppier collapse
    oc = meshopt_simplifyWithAttributes(out.data(), wi.data(), ic, wv.data(), uv, 32, wv.data() + 3, 32, w, 5, nullptr, target, maxErr * 3, (argc > 5 ? atoi(argv[5]) : 0), &err);
  }
  out.resize(oc);
  fprintf(stderr, "simplified to %zu tris, relative error %.4f\n", oc / 3, err);
  meshopt_optimizeVertexCache(out.data(), out.data(), oc, uv);
  std::vector<float> ov(uv * 8);
  size_t ovc = meshopt_optimizeVertexFetch(ov.data(), out.data(), oc, wv.data(), uv, 32);
  ov.resize(ovc * 8);
  f = fopen(argv[2], "wb"); unsigned a = ovc, b = oc;
  fwrite(&a, 4, 1, f); fwrite(&b, 4, 1, f); fwrite(ov.data(), 4, ov.size(), f); fwrite(out.data(), 4, oc, f); fclose(f);
  fprintf(stderr, "out %u verts %u tris\n", a, b / 3);
}
