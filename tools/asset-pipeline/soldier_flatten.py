import sys, struct, numpy as np
sys.path.insert(0, '/home/claude/tools3d')
from glb import GLB, world_mats
g = GLB('/mnt/user-data/uploads/us_military_special_forces_soldier.glb')
W = world_mats(g.j)
P, N, U, I = [], [], [], []; base = 0
for ni, nd in enumerate(g.j['nodes']):
    if 'mesh' not in nd: continue
    M = W[ni]
    for pr in g.j['meshes'][nd['mesh']]['primitives']:
        a = pr['attributes']
        p = g.acc(a['POSITION']).astype(np.float64); n = g.acc(a['NORMAL']).astype(np.float64); uv = g.acc(a['TEXCOORD_0']).astype(np.float64)
        p = (np.c_[p, np.ones(len(p))] @ M.T)[:, :3]
        R = M[:3, :3]; Ni = np.linalg.inv(R).T; n = n @ Ni.T; n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
        idx = g.acc(pr['indices']).ravel().astype(np.int64) if 'indices' in pr else np.arange(len(p))
        P.append(p); N.append(n); U.append(uv); I.append(idx + base); base += len(p)
P = np.concatenate(P); N = np.concatenate(N); U = np.concatenate(U); I = np.concatenate(I)
print('verts', len(P), 'tris', len(I) // 3, 'bbox', P.min(0).round(3), P.max(0).round(3))
V = np.c_[P, N, U].astype(np.float32)
with open('/tmp/soldier_full.bin', 'wb') as f:
    f.write(struct.pack('<II', len(V), len(I))); f.write(V.tobytes()); f.write(I.astype(np.uint32).tobytes())
for i in range(3):
    open(f'/tmp/soldier_tex{i}.png', 'wb').write(g.image(i))
