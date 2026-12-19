"""Draw-call diet: bakes every material's base colour (texture x factor) into vertex colours and
merges each node's primitives into one, with a single plain PBR material.
usage: bake_vc.py in.glb out.glb roughness metalness"""
import sys, json, numpy as np, cv2
sys.path.insert(0, '/home/claude/tools3d')
from glb import GLB, Builder

src, dst = sys.argv[1], sys.argv[2]
rough, metal = float(sys.argv[3]), float(sys.argv[4])
KEEP = int(sys.argv[5]) if len(sys.argv) > 5 else 0   # keep the N most detailed textures (liveries, lettering) as real textures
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
# detail score per textured material: edge energy of its texture x the triangles it covers
keep = set()
if KEEP:
    score = []
    for mi, m in enumerate(J.get('materials', [])):
        t = m.get('pbrMetallicRoughness', {}).get('baseColorTexture')
        if not t: continue
        a = cv2.imdecode(np.frombuffer(g.image(J['textures'][t['index']]['source']), np.uint8), cv2.IMREAD_GRAYSCALE)
        a = cv2.resize(a, (256, 256), interpolation=cv2.INTER_AREA)
        e = float(cv2.Laplacian(a, cv2.CV_32F).var())
        n = sum(len(g.acc(pr['indices'])) for me in J['meshes'] for pr in me['primitives'] if pr.get('material') == mi)
        score.append((e * min(n, 3000), mi))
    keep = {mi for _, mi in sorted(score, reverse=True)[:KEEP]}
    print('keeping textures of', [J['materials'][mi].get('name') for mi in keep])
tex_out = {}
def textured_material(mi):
    if mi in tex_out: return tex_out[mi]
    m = J['materials'][mi]; ti = m['pbrMetallicRoughness']['baseColorTexture']['index']
    data = g.image(J['textures'][ti]['source'])
    img = B.image(data, 'image/jpeg' if data[:2] == b'\xff\xd8' else 'image/png')
    B.g.setdefault('textures', []).append({'source': img}); 
    B.g['materials'].append({'name': m.get('name', 'tex'), 'pbrMetallicRoughness': {'baseColorTexture': {'index': len(B.g['textures']) - 1}, 'metallicFactor': metal, 'roughnessFactor': rough}})
    tex_out[mi] = len(B.g['materials']) - 1
    return tex_out[mi]
out_nodes = []; out_meshes = []
B.g['samplers'] = [{'magFilter': 9729, 'minFilter': 9987}]
B.g['materials'] = [{'name': 'baked', 'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 1], 'metallicFactor': metal, 'roughnessFactor': rough}}]
before = 0
for nd in J['nodes']:
    o = {k: v for k, v in nd.items() if k != 'mesh'}
    if 'mesh' in nd:
        P, N, C, I = [], [], [], []
        base = 0
        extra = []
        for pr in J['meshes'][nd['mesh']]['primitives']:
            before += 1
            if pr.get('material') in keep:
                at = {'POSITION': B.accessor(g.acc(pr['attributes']['POSITION']).astype(np.float32), 'VEC3', 34962, minmax=True), 'NORMAL': B.accessor(g.acc(pr['attributes']['NORMAL']).astype(np.float32), 'VEC3', 34962), 'TEXCOORD_0': B.accessor(g.acc(pr['attributes']['TEXCOORD_0']).astype(np.float32), 'VEC2', 34962)}
                ii = g.acc(pr['indices']).ravel()
                extra.append({'attributes': at, 'indices': B.accessor(ii.astype(np.uint32 if ii.max() > 65535 else np.uint16), 'SCALAR', 34963), 'material': textured_material(pr['material'])})
                continue
            p = g.acc(pr['attributes']['POSITION']).astype(np.float32)
            n = g.acc(pr['attributes']['NORMAL']).astype(np.float32) if 'NORMAL' in pr['attributes'] else np.zeros_like(p)
            idx = g.acc(pr['indices']).ravel().astype(np.uint32) if 'indices' in pr else np.arange(len(p), dtype=np.uint32)
            P.append(p); N.append(n); C.append(colours(pr, len(p))); I.append(idx + base); base += len(p)
        if not P:
            out_meshes.append({'name': nd.get('name', ''), 'primitives': extra}); o['mesh'] = len(out_meshes) - 1; out_nodes.append(o); continue
        p = np.concatenate(P); n = np.concatenate(N); c = np.concatenate(C).clip(0, 1); idx = np.concatenate(I)
        col = (np.c_[c, np.ones(len(c), np.float32)] * 255).round().astype(np.uint8)
        at = {'POSITION': B.accessor(p, 'VEC3', 34962, minmax=True), 'NORMAL': B.accessor(n, 'VEC3', 34962), 'COLOR_0': B.accessor(col, 'VEC4', 34962, normalized=True)}
        ix = B.accessor(idx.astype(np.uint32 if base > 65535 else np.uint16), 'SCALAR', 34963)
        out_meshes.append({'name': nd.get('name', ''), 'primitives': [{'attributes': at, 'indices': ix, 'material': 0}] + extra})
        o['mesh'] = len(out_meshes) - 1
    out_nodes.append(o)
B.g['nodes'] = out_nodes; B.g['meshes'] = out_meshes
B.g['scenes'] = J['scenes']; B.g['scene'] = J.get('scene', 0)
if 'extras' in J: B.g['extras'] = J['extras']
B.save(dst)
import os
print(dst, os.path.getsize(dst) // 1024, 'KB', 'primitives', before, '->', len(out_meshes))
