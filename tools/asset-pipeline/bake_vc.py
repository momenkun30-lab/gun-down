"""Draw-call diet: bakes every material's base colour (texture x factor) into vertex colours and
merges each node's primitives into one, with a single plain PBR material.
usage: bake_vc.py in.glb out.glb roughness metalness"""
import sys, json, numpy as np, cv2
sys.path.insert(0, '/home/claude/tools3d')
from glb import GLB, Builder

src, dst = sys.argv[1], sys.argv[2]
rough, metal = float(sys.argv[3]), float(sys.argv[4])
g = GLB(src); J = g.j
cache = {}
def tex(ti):
    if ti in cache: return cache[ti]
    img = J['textures'][ti]['source']
    a = cv2.imdecode(np.frombuffer(g.image(img), np.uint8), cv2.IMREAD_UNCHANGED)
    if a.ndim == 2: a = cv2.cvtColor(a, cv2.COLOR_GRAY2BGR)
    a = cv2.cvtColor(a[:, :, :3], cv2.COLOR_BGR2RGB)
    # a little blur: a vertex should carry the local average, not one texel
    a = cv2.resize(a, (128, 128), interpolation=cv2.INTER_AREA)
    a = cv2.GaussianBlur(a, (5, 5), 0)
    lin = (a.astype(np.float32) / 255.0) ** 2.2
    cache[ti] = lin
    return lin

def colours(pr, n):
    m = J['materials'][pr['material']] if 'material' in pr else {}
    pbr = m.get('pbrMetallicRoughness', {})
    f = np.array(pbr.get('baseColorFactor', [1, 1, 1, 1])[:3], np.float32)
    c = np.tile(f, (n, 1))
    if 'baseColorTexture' in pbr and 'TEXCOORD_0' in pr['attributes']:
        t = tex(pbr['baseColorTexture']['index'])
        uv = g.acc(pr['attributes']['TEXCOORD_0']).astype(np.float32)
        u = (uv[:, 0] % 1.0) * (t.shape[1] - 1); v = (uv[:, 1] % 1.0) * (t.shape[0] - 1)
        c = c * t[v.astype(int), u.astype(int)]
    return c

B = Builder()
out_nodes = []; out_meshes = []
B.g['materials'] = [{'name': 'baked', 'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 1], 'metallicFactor': metal, 'roughnessFactor': rough}}]
before = 0
for nd in J['nodes']:
    o = {k: v for k, v in nd.items() if k != 'mesh'}
    if 'mesh' in nd:
        P, N, C, I = [], [], [], []
        base = 0
        for pr in J['meshes'][nd['mesh']]['primitives']:
            before += 1
            p = g.acc(pr['attributes']['POSITION']).astype(np.float32)
            n = g.acc(pr['attributes']['NORMAL']).astype(np.float32) if 'NORMAL' in pr['attributes'] else np.zeros_like(p)
            idx = g.acc(pr['indices']).ravel().astype(np.uint32) if 'indices' in pr else np.arange(len(p), dtype=np.uint32)
            P.append(p); N.append(n); C.append(colours(pr, len(p))); I.append(idx + base); base += len(p)
        p = np.concatenate(P); n = np.concatenate(N); c = np.concatenate(C).clip(0, 1); idx = np.concatenate(I)
        col = np.c_[c, np.ones(len(c), np.float32)].astype(np.float32)
        at = {'POSITION': B.accessor(p, 'VEC3', 34962, minmax=True), 'NORMAL': B.accessor(n, 'VEC3', 34962), 'COLOR_0': B.accessor(col, 'VEC4', 34962)}
        ix = B.accessor(idx.astype(np.uint32 if base > 65535 else np.uint16), 'SCALAR', 34963)
        out_meshes.append({'name': nd.get('name', ''), 'primitives': [{'attributes': at, 'indices': ix, 'material': 0}]})
        o['mesh'] = len(out_meshes) - 1
    out_nodes.append(o)
B.g['nodes'] = out_nodes; B.g['meshes'] = out_meshes
B.g['scenes'] = J['scenes']; B.g['scene'] = J.get('scene', 0)
if 'extras' in J: B.g['extras'] = J['extras']
B.save(dst)
import os
print(dst, os.path.getsize(dst) // 1024, 'KB', 'primitives', before, '->', len(out_meshes))
