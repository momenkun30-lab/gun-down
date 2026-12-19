"""BUSSID .bussidmod / .bussidvehicle -> GLB (one primitive per material, world space, right-handed)."""
import sys, struct, subprocess, numpy as np, cv2, json
sys.path.insert(0, '/home/claude/tools3d'); sys.path.insert(0, '/home/claude/bussid')
from glb import Builder
from load import load, kv, ktx_info
src, dst = sys.argv[1], sys.argv[2]
(m, vd) = load(src); r, M = m; D = r.deref
tex = kv(r, M['textures']); atex = kv(r, M['alphaTextures']) if 'alphaTextures' in M else {}; mats = kv(r, M['materials']); meshes = kv(r, M['meshes'])
def ktx_rgb(b):
    b = bytes(b); i = ktx_info(b); off = 64 + i['kvbytes']; size = struct.unpack_from('<I', b, off)[0]
    open('/tmp/etc.bin', 'wb').write(b[off + 4: off + 4 + size])
    subprocess.run(['/home/claude/bussid/etc1', '/tmp/etc.bin', str(i['w']), str(i['h']), '/tmp/etc.rgb'], check=True)
    return np.fromfile('/tmp/etc.rgb', np.uint8).reshape(i['h'], i['w'], 3)
def quat(q):
    x, y, z, w = q['x'], q['y'], q['z'], q['w']; n = (x*x+y*y+z*z+w*w) ** 0.5 or 1; x, y, z, w = x/n, y/n, z/n, w/n
    return np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)], [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)], [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])
def vec(o): o = {a: D(b) for a, b in D(o).items()}; return np.array([o['x'], o['y'], o['z']])
groups = {}; names = []
def walk(g, P):
    pos = vec(g['position']); rot = quat({a: D(b) for a, b in D(g['rotation']).items()}); sc = vec(g['localScale'])
    L = np.eye(4); L[:3, :3] = rot * sc; L[:3, 3] = pos
    W = L   # BUSSID stores world transforms on every node
    mid = g['meshId']; mids = D(g['materialsIds'])
    nm = g['name']
    skip = nm in ('Cube',) or nm.lower().startswith(('indicator_turn', 'indicator_hazard', 'indicator_arrow', 'col', 'shadow')) or nm.lower() in ('steer_wheel',)
    if mid and mid in meshes and mids is not None and not skip and not any(D(mats[int(i)]['name']) in ('DefaultMaterial', 'Indicator_Glow') for i in mids if int(i) in mats):
        me = meshes[mid]; v = D(me['vertices']).reshape(-1, 3).astype(np.float64)
        uv = D(me['uv1']); uv = uv.reshape(-1, 2) if uv is not None else np.zeros((len(v), 2))
        nr = D(me['normals']); nr = nr.reshape(-1, 3) if nr is not None else np.zeros_like(v)
        wp = (np.c_[v, np.ones(len(v))] @ W.T)[:, :3]; wn = nr @ np.linalg.inv(W[:3, :3])
        subs = [D(s) for s in D(me['submeshes'])]
        for k, s in enumerate(subs):
            t = D(s['triangles']).astype(np.int64)
            mi = int(mids[min(k, len(mids) - 1)])
            groups.setdefault(mi, []).append((wp, wn, uv, t))
        names.append((nm, W[:3, 3].round(3).tolist()))
    ch = D(g['children'])
    if ch:
        for c in D(ch['_items'])[:D(ch['_size'])]: walk(D(c), W)
for g in kv(r, M['gameObjects']).values(): walk(g, np.eye(4))
B = Builder(); G = B.g; G['materials'] = []; G['textures'] = []; G['samplers'] = [{'magFilter': 9729, 'minFilter': 9987}]
prims = []; tcache = {}
F = np.diag([-1, 1, 1])  # Unity left-handed -> glTF right-handed
for mi, lst in groups.items():
    mt = mats.get(mi); P = []; N = []; U = []; I = []; base = 0
    for wp, wn, uv, t in lst:
        P.append(wp @ F); N.append(wn @ F); U.append(uv * [1, -1] + [0, 1]); I.append(t.reshape(-1, 3)[:, ::-1].ravel() + base); base += len(wp)
    P = np.concatenate(P).astype(np.float32); N = np.concatenate(N).astype(np.float32); U = np.concatenate(U).astype(np.float32); I = np.concatenate(I).astype(np.uint32)
    N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-9
    m = {'name': D(mt['name']) if mt else 'm', 'pbrMetallicRoughness': {'metallicFactor': 0.1, 'roughnessFactor': 0.6}}
    if mt:
        cols = kv(r, mt['colors']); c = cols.get('_Color')
        if c: m['pbrMetallicRoughness']['baseColorFactor'] = [D(c['x']), D(c['y']), D(c['z']), 1]
        tx = kv(r, mt['textures']); tid = tx.get('_MainTex')
        if tid is not None and tid in tex:
            if tid not in tcache:
                im = ktx_rgb(D(tex[tid]['bytes']))
                B_ = cv2.imencode('.jpg', cv2.cvtColor(im, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 90])[1].tobytes()
                G['textures'].append({'sampler': 0, 'source': B.image(B_, 'image/jpeg')}); tcache[tid] = len(G['textures']) - 1
            m['pbrMetallicRoughness']['baseColorTexture'] = {'index': tcache[tid]}
        if 'glass' in m['name'].lower() or 'window' in m['name'].lower(): m['pbrMetallicRoughness']['baseColorFactor'] = [0.15, 0.18, 0.2, 1]
    G['materials'].append(m)
    prims.append({'attributes': {'POSITION': B.accessor(P, 'VEC3', 34962, minmax=True), 'NORMAL': B.accessor(N, 'VEC3', 34962), 'TEXCOORD_0': B.accessor(U, 'VEC2', 34962)}, 'indices': B.accessor(I, 'SCALAR', 34963), 'material': len(G['materials']) - 1})
G['meshes'] = [{'name': 'body', 'primitives': prims}]; G['nodes'] = [{'name': 'body', 'mesh': 0}]; G['scenes'] = [{'nodes': [0]}]; G['scene'] = 0
B.save(dst)
json.dump(names, open(dst + '.nodes.json', 'w'))
print(dst, 'materials', len(prims), 'tris', sum(len(D(s['triangles'])) // 3 for me in meshes.values() for s in [D(x) for x in D(me['submeshes'])]))
