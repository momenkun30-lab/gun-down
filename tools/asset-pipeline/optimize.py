"""Game-ready GLB: flatten, convert specular-glossiness, decimate per material, shrink textures,
re-orient/scale to metres, and split named moving parts (rotors, wheels, turret...) by region.
usage: optimize.py config.json"""
import sys, json, struct, subprocess, os, numpy as np, cv2
sys.path.insert(0, '/home/claude/tools3d')
from glb import GLB, world_mats, Builder

cfg = json.load(open(sys.argv[1]))
g = GLB(cfg['src'])
J = g.j
W = world_mats(J)
EXT = 'KHR_materials_pbrSpecularGlossiness'

# ---------------- gather triangles per material
groups = {}
for ni, nd in W.items():
    node = J['nodes'][ni]
    if 'mesh' not in node: continue
    M = nd
    for pr in J['meshes'][node['mesh']]['primitives']:
        if pr.get('mode', 4) != 4: continue
        a = pr['attributes']
        if 'POSITION' not in a: continue
        p = g.acc(a['POSITION']).astype(np.float64)
        n = g.acc(a['NORMAL']).astype(np.float64) if 'NORMAL' in a else None
        uv = g.acc(a['TEXCOORD_0']).astype(np.float64) if 'TEXCOORD_0' in a else np.zeros((len(p), 2))
        idx = g.acc(pr['indices']).ravel().astype(np.int64) if 'indices' in pr else np.arange(len(p))
        p = (np.c_[p, np.ones(len(p))] @ M.T)[:, :3]
        if n is None:
            n = np.zeros_like(p); T = idx.reshape(-1, 3)
            fn = np.cross(p[T[:, 1]] - p[T[:, 0]], p[T[:, 2]] - p[T[:, 0]])
            for k in range(3): np.add.at(n, T[:, k], fn)
        else:
            n = n @ np.linalg.inv(M[:3, :3])
        n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
        if np.linalg.det(M[:3, :3]) < 0: idx = idx.reshape(-1, 3)[:, ::-1].ravel()
        mi = pr.get('material', -1)
        groups.setdefault(mi, []).append((p, n, uv, idx))

# ---------------- orientation + scale to metres
R = np.eye(3)
for ax, deg in cfg.get('rotate', []):   # e.g. [["y", 90], ["x", -90]]
    t = np.radians(deg); c, s = np.cos(t), np.sin(t)
    r = {'x': [[1, 0, 0], [0, c, -s], [0, s, c]], 'y': [[c, 0, s], [0, 1, 0], [-s, 0, c]], 'z': [[c, -s, 0], [s, c, 0], [0, 0, 1]]}[ax]
    R = np.array(r) @ R
allp = np.concatenate([np.concatenate([q[0] for q in v]) for v in groups.values()]) @ R.T
lo, hi = allp.min(0), allp.max(0)
size = hi - lo
axis = int(np.argmax(size)) if cfg.get('sizeAxis', 'max') == 'max' else {'x': 0, 'y': 1, 'z': 2}[cfg['sizeAxis']]
S = cfg['size'] / size[axis]
anchor = cfg.get('anchor', 'center-bottom')
off = np.array([-(lo[0] + hi[0]) / 2, -lo[1] if anchor == 'center-bottom' else -(lo[1] + hi[1]) / 2, -(lo[2] + hi[2]) / 2])
def xf(p): return ((p @ R.T) + off) * S
def xn(n): return n @ R.T
print('raw size', size.round(3), 'scale', round(S, 5), 'final size', (size * S).round(3))

# ---------------- decimate per material group, then split into parts by region
total = sum(sum(len(q[3]) for q in v) for v in groups.values()) // 3
target = cfg['tris']
SIMP = '/home/claude/tools3d/simp'
parts = {}  # part -> mat -> (V, I)
drop_m = set(cfg.get('dropMaterials', []))
for mi, lst in groups.items():
    if mi >= 0 and J['materials'][mi].get('name') in drop_m: continue
    P = np.concatenate([xf(q[0]) for q in lst]); N = np.concatenate([xn(q[1]) for q in lst]); U = np.concatenate([q[2] for q in lst])
    base = 0; I = []
    for q in lst: I.append(q[3] + base); base += len(q[0])
    I = np.concatenate(I).astype(np.uint32)
    q = 2e-4 * cfg['size']
    P = np.round(P / q) * q
    V = np.c_[P, N, U].astype(np.float32)
    n_t = len(I) // 3
    want = max(12, int(target * n_t / total))
    if n_t > want * 1.05:
        open('/tmp/opt_in.bin', 'wb').write(struct.pack('<II', len(V), len(I)) + V.tobytes() + I.tobytes())
        subprocess.run([SIMP, '/tmp/opt_in.bin', '/tmp/opt_out.bin', str(want), str(cfg.get('err', 0.02)), str(cfg.get('flags', 32 | 256))], check=True, stderr=subprocess.DEVNULL)
        b = open('/tmp/opt_out.bin', 'rb').read(); vc, ic = struct.unpack('<II', b[:8])
        V = np.frombuffer(b[8:8 + vc * 32], dtype=np.float32).reshape(vc, 8).copy(); I = np.frombuffer(b[8 + vc * 32:], dtype=np.uint32).copy()
    # region split
    T = I.reshape(-1, 3); cen = V[T][:, :, :3].mean(1)
    assigned = np.zeros(len(T), bool)
    for part in cfg.get('parts', []):
        m = np.ones(len(T), bool)
        if 'box' in part:
            b0, b1 = np.array(part['box'][0]), np.array(part['box'][1]); m &= np.all((cen >= b0) & (cen <= b1), axis=1)
        if 'cyl' in part:   # [axis, cx, cy, radius, lo, hi] cylinder along axis through (cx, cy) in the other two coords
            ax, c1, c2, rr, l0, l1 = part['cyl']; k = {'x': 0, 'y': 1, 'z': 2}[ax]; o = [i for i in range(3) if i != k]
            rad = np.hypot(cen[:, o[0]] - c1, cen[:, o[1]] - c2)
            m &= (rad <= rr) & (rad >= part.get('rmin', 0)) & (cen[:, k] >= l0) & (cen[:, k] <= l1)
        if part.get('components'):   # grow to whole connected pieces (welded by position) that are mostly inside
            key = np.round(V[:, :3] / 2e-4).astype(np.int64)
            _, vid = np.unique(key, axis=0, return_inverse=True); vid = vid.ravel()
            par = np.arange(vid.max() + 1)
            def fnd(a):
                while par[a] != a:
                    par[a] = par[par[a]]; a = par[a]
                return a
            for t in vid[T]:
                ra, rb, rc = fnd(t[0]), fnd(t[1]), fnd(t[2]); par[rb] = ra; par[fnd(rc)] = ra
            comp = np.array([fnd(vid[t[0]]) for t in T])
            keep = np.zeros(len(T), bool)
            for c in np.unique(comp[m]):
                cm = comp == c
                if (m & cm).sum() >= part.get('frac', 0.5) * cm.sum(): keep |= cm
            m = keep
        m &= ~assigned; assigned |= m
        if m.any(): parts.setdefault(part['name'], {})[mi] = (V, T[m].ravel())
    rest = ~assigned
    if rest.any(): parts.setdefault('body', {})[mi] = (V, T[rest].ravel())

# ---------------- materials + textures
B = Builder(); G = B.g
G['samplers'] = [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}]
G['textures'] = []; G['materials'] = []
tex_cache = {}
def tex(img_index, size, kind):
    key = (img_index, size, kind)
    if key in tex_cache: return tex_cache[key]
    im = cv2.imdecode(np.frombuffer(g.image(img_index), np.uint8), cv2.IMREAD_UNCHANGED)
    if im is None: return None
    if im.ndim == 2: im = cv2.cvtColor(im, cv2.COLOR_GRAY2BGR)
    h, w = im.shape[:2]; sc = min(1.0, size / max(h, w))
    if sc < 1: im = cv2.resize(im, (max(4, int(w * sc)), max(4, int(h * sc))), interpolation=cv2.INTER_AREA)
    alpha = im.shape[2] == 4 and kind == 'color' and im[:, :, 3].min() < 250
    if kind == 'gloss2rough' and im.shape[2] == 4:   # specGloss: glossiness in alpha -> roughness in G
        rough = 255 - im[:, :, 3]; im = cv2.merge([np.zeros_like(rough), rough, np.full_like(rough, 255)])
    if im.shape[2] == 4 and not alpha: im = im[:, :, :3]
    data = cv2.imencode('.png', im)[1].tobytes() if alpha else cv2.imencode('.jpg', im, [cv2.IMWRITE_JPEG_QUALITY, 85])[1].tobytes()
    src = B.image(data, 'image/png' if alpha else 'image/jpeg')
    G['textures'].append({'sampler': 0, 'source': src}); t = len(G['textures']) - 1
    tex_cache[key] = (t, alpha); return tex_cache[key]
TS = cfg.get('texSize', 1024)
mat_map = {}
def material(mi):
    if mi in mat_map: return mat_map[mi]
    src = J['materials'][mi] if mi >= 0 else {}
    m = {'name': src.get('name', 'mat'), 'pbrMetallicRoughness': {}}
    pbr = src.get('pbrMetallicRoughness', {}); sg = src.get('extensions', {}).get(EXT)
    def timg(info): return J['textures'][info['index']]['source']
    if sg:
        if 'diffuseFactor' in sg: m['pbrMetallicRoughness']['baseColorFactor'] = sg['diffuseFactor']
        if 'diffuseTexture' in sg:
            t = tex(timg(sg['diffuseTexture']), TS, 'color')
            if t: m['pbrMetallicRoughness']['baseColorTexture'] = {'index': t[0]};  m['alphaMode'] = 'MASK' if t[1] else 'OPAQUE'
        m['pbrMetallicRoughness']['metallicFactor'] = 0.15
        m['pbrMetallicRoughness']['roughnessFactor'] = float(1 - sg.get('glossinessFactor', 0.4))
        if 'specularGlossinessTexture' in sg:
            t = tex(timg(sg['specularGlossinessTexture']), TS // 2, 'gloss2rough')
            if t: m['pbrMetallicRoughness']['metallicRoughnessTexture'] = {'index': t[0]}; m['pbrMetallicRoughness']['roughnessFactor'] = 1.0
    else:
        for k in ('baseColorFactor', 'metallicFactor', 'roughnessFactor'):
            if k in pbr: m['pbrMetallicRoughness'][k] = pbr[k]
        if 'baseColorTexture' in pbr:
            t = tex(timg(pbr['baseColorTexture']), TS, 'color')
            if t:
                m['pbrMetallicRoughness']['baseColorTexture'] = {'index': t[0]}
                if t[1]: m['alphaMode'] = src.get('alphaMode', 'MASK') if src.get('alphaMode') in ('MASK', 'BLEND') else 'MASK'
        if 'metallicRoughnessTexture' in pbr:
            t = tex(timg(pbr['metallicRoughnessTexture']), TS // 2, 'mr')
            if t: m['pbrMetallicRoughness']['metallicRoughnessTexture'] = {'index': t[0]}
    if 'normalTexture' in src and cfg.get('normals', True):
        t = tex(timg(src['normalTexture']), TS // 2 if cfg.get('halfNormals', True) else TS, 'normal')
        if t: m['normalTexture'] = {'index': t[0]}
    if 'emissiveTexture' in src:
        t = tex(timg(src['emissiveTexture']), TS // 2, 'emissive')
        if t: m['emissiveTexture'] = {'index': t[0]}; m['emissiveFactor'] = src.get('emissiveFactor', [1, 1, 1])
    elif 'emissiveFactor' in src: m['emissiveFactor'] = src['emissiveFactor']
    if src.get('alphaMode') == 'BLEND' and 'alphaMode' not in m: m['alphaMode'] = 'BLEND'
    if src.get('doubleSided'): m['doubleSided'] = True
    G['materials'].append(m); mat_map[mi] = len(G['materials']) - 1; return mat_map[mi]

# ---------------- meshes per part (pivot at the part's configured pivot)
G['meshes'] = []; G['nodes'] = [{'name': cfg.get('name', 'model'), 'children': []}]
pivots = {p['name']: p.get('pivot') for p in cfg.get('parts', [])}
tris_out = 0
for part, mats in parts.items():
    if part.startswith('drop') or (part == 'body' and cfg.get('dropRest')): continue
    pv = np.array(pivots.get(part) or [0, 0, 0], dtype=np.float32)
    prims = []
    for mi, (V, I) in mats.items():
        used, inv = np.unique(I, return_inverse=True)
        VV = V[used].copy(); VV[:, :3] -= pv; II = inv.astype(np.uint32)
        tris_out += len(II) // 3
        pa = B.accessor(VV[:, :3].copy(), 'VEC3', 34962, minmax=True); na = B.accessor(VV[:, 3:6].copy(), 'VEC3', 34962); ua = B.accessor(VV[:, 6:8].copy(), 'VEC2', 34962)
        ia = B.accessor(II.astype(np.uint16) if len(VV) < 65536 else II, 'SCALAR', 34963)
        prims.append({'attributes': {'POSITION': pa, 'NORMAL': na, 'TEXCOORD_0': ua}, 'indices': ia, 'material': material(mi)})
    G['meshes'].append({'name': part, 'primitives': prims})
    G['nodes'].append({'name': part, 'mesh': len(G['meshes']) - 1, 'translation': [float(x) for x in pv]})
    G['nodes'][0]['children'].append(len(G['nodes']) - 1)
G['scenes'] = [{'nodes': [0]}]; G['scene'] = 0
G['extras'] = {'source': os.path.basename(cfg['src']), 'size': [float(x) for x in size * S]}
B.save(cfg['out'])
print(cfg['out'], os.path.getsize(cfg['out']) // 1024, 'KB', 'tris', total, '->', tris_out, 'parts', list(parts.keys()))
