"""Auto-rig the decimated soldier onto the game's 17-bone enemy skeleton.
Rest pose (all rotations identity) = limbs straight down, the pose the game's clips are authored
against. The mesh is bound in its own A-pose; weights come from geodesic distance on the mesh."""
import sys, struct, json, numpy as np, cv2
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra, connected_components
sys.path.insert(0, '/home/claude/tools3d')
from glb import Builder

SRC, OUT = sys.argv[1], sys.argv[2]
b = open(SRC, 'rb').read(); vc, ic = struct.unpack('<II', b[:8])
V = np.frombuffer(b[8:8 + vc * 32], dtype=np.float32).reshape(vc, 8).copy(); I = np.frombuffer(b[8 + vc * 32:], dtype=np.uint32).copy()
S = 1.8 / 1.9
P = V[:, :3].astype(np.float64); P[:, 1] += 0.95; P *= S
N = V[:, 3:6].astype(np.float64); UV = V[:, 6:8]

# ---- joints (bind pose, metres, facing +Z, left = +X)
def sym(p): return np.array(p, dtype=np.float64)
J = {
  'Hips': sym([0, 0.95, 0.0]), 'Spine': sym([0, 1.07, 0.0]), 'Spine1': sym([0, 1.25, 0.0]),
  'Neck': sym([0, 1.49, 0.0]), 'Head': sym([0, 1.575, 0.01]),
  'LeftArm': sym([0.18, 1.43, -0.01]), 'LeftForeArm': sym([0.379, 1.19, -0.008]), 'LeftHand': sym([0.484, 0.991, 0.1]),
  'LeftUpLeg': sym([0.1, 0.89, 0.01]), 'LeftLeg': sym([0.146, 0.5, 0.01]), 'LeftFoot': sym([0.2, 0.1, -0.03]),
}
for k in list(J):
    if k.startswith('Left'): r = J[k].copy(); r[0] = -r[0]; J['Right' + k[4:]] = r
TIP = {'Head': sym([0, 1.8, 0.03]), 'LeftHand': sym([0.555, 0.855, 0.173]), 'LeftFoot': sym([0.21, 0.03, 0.16])}
TIP['RightHand'] = TIP['LeftHand'] * [-1, 1, 1]; TIP['RightFoot'] = TIP['LeftFoot'] * [-1, 1, 1]

BONES = ['Hips', 'Spine', 'Spine1', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand',
         'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot']
PARENT = {'Hips': None, 'Spine': 'Hips', 'Spine1': 'Spine', 'Neck': 'Spine1', 'Head': 'Neck',
          'LeftArm': 'Spine1', 'LeftForeArm': 'LeftArm', 'LeftHand': 'LeftForeArm', 'RightArm': 'Spine1', 'RightForeArm': 'RightArm', 'RightHand': 'RightForeArm',
          'LeftUpLeg': 'Hips', 'LeftLeg': 'LeftUpLeg', 'LeftFoot': 'LeftLeg', 'RightUpLeg': 'Hips', 'RightLeg': 'RightUpLeg', 'RightFoot': 'RightLeg'}
CHILD = {'Hips': 'Spine', 'Spine': 'Spine1', 'Spine1': 'Neck', 'Neck': 'Head', 'LeftArm': 'LeftForeArm', 'LeftForeArm': 'LeftHand',
         'RightArm': 'RightForeArm', 'RightForeArm': 'RightHand', 'LeftUpLeg': 'LeftLeg', 'LeftLeg': 'LeftFoot', 'RightUpLeg': 'RightLeg', 'RightLeg': 'RightFoot'}
def seg_end(bn): return J[CHILD[bn]] if bn in CHILD else TIP[bn]

# ---- rest (I-pose) offsets: limbs hang straight down with the fitted lengths; trunk keeps its offsets
LIMB = lambda bn: any(bn.startswith(s) for s in ('LeftArm', 'RightArm', 'LeftFore', 'RightFore', 'LeftHand', 'RightHand', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot'))
offset = {}
for bn in BONES:
    p = PARENT[bn]
    if p is None: offset[bn] = J[bn].copy()
    elif bn in ('LeftForeArm', 'LeftHand', 'RightForeArm', 'RightHand', 'LeftLeg', 'LeftFoot', 'RightLeg', 'RightFoot'):
        offset[bn] = np.array([0, -np.linalg.norm(J[bn] - J[p]), 0])
    else: offset[bn] = J[bn] - J[p]

# ---- bind pose: rotate each limb bone so that its rest direction (down) points along the fitted segment
def rot_from_to(a, b):
    a = a / np.linalg.norm(a); b = b / np.linalg.norm(b); v = np.cross(a, b); c = a @ b
    if np.linalg.norm(v) < 1e-9: return np.eye(3)
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + K + K @ K * (1 / (1 + c))
Wb = {}; Rloc = {}
for bn in BONES:
    p = PARENT[bn]
    Rp = Wb[p][:3, :3] if p else np.eye(3); tp = Wb[p][:3, 3] if p else np.zeros(3)
    if LIMB(bn) or bn in ('LeftUpLeg', 'RightUpLeg'):
        Rw = rot_from_to(np.array([0, -1.0, 0]), seg_end(bn) - J[bn])
    else: Rw = Rp.copy()
    Rloc[bn] = Rp.T @ Rw
    M = np.eye(4); M[:3, :3] = Rw; M[:3, 3] = tp + Rp @ offset[bn]
    Wb[bn] = M
for bn in BONES: assert np.allclose(Wb[bn][:3, 3], J[bn], atol=1e-6), bn

# ---- geodesic skin weights
q = 2e-4
key = np.round(P / q).astype(np.int64); _, pid = np.unique(key, axis=0, return_inverse=True); pid = pid.ravel(); npid = pid.max() + 1
PP = np.zeros((npid, 3)); PP[pid] = P
T = pid[I.reshape(-1, 3)]
E = np.r_[T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]
w = np.linalg.norm(PP[E[:, 0]] - PP[E[:, 1]], axis=1) + 1e-6
G = coo_matrix((np.r_[w, w], (np.r_[E[:, 0], E[:, 1]], np.r_[E[:, 1], E[:, 0]])), shape=(npid, npid)).tocsr()
ncomp, comp = connected_components(G, directed=False)
CORE = {'Hips': 0.2, 'Spine': 0.24, 'Spine1': 0.26, 'Neck': 0.1, 'Head': 0.16}
def core_r(bn):
    if bn in CORE: return CORE[bn]
    if 'Hand' in bn: return 0.08
    if 'Arm' in bn: return 0.09
    if 'Foot' in bn: return 0.11
    return 0.12
def seg_dist(X, a, c):
    d = c - a; t = np.clip(((X - a) @ d) / (d @ d), 0, 1)
    return np.linalg.norm(X - (a + t[:, None] * d), axis=1), ((X - a) @ d) / (d @ d)
ED = np.zeros((npid, len(BONES))); TT = np.zeros((npid, len(BONES)))
for k, bn in enumerate(BONES): ED[:, k], TT[:, k] = seg_dist(PP, J[bn], seg_end(bn))
GD = np.full((npid, len(BONES)), np.inf)
nearest = ED.argmin(1)
NN = np.zeros((npid, 3)); NN[pid] = N
def radial(k, bn):
    a = J[bn]; d = seg_end(bn) - a; t = np.clip(((PP - a) @ d) / (d @ d), 0, 1)
    r = PP - (a + t[:, None] * d); return r / (np.linalg.norm(r, axis=1, keepdims=True) + 1e-9)
for k, bn in enumerate(BONES):
    # a seed sits on the bone's own surface: close to the bone and facing away from it
    # (a vest flap next to the elbow faces the other way and is not an arm seed)
    facing = (NN * radial(k, bn)).sum(1) > 0.25
    seeds = np.where((ED[:, k] < core_r(bn)) & (TT[:, k] > 0.12) & (TT[:, k] < 0.88) & (nearest == k) & facing)[0]
    if len(seeds) == 0: print('no seeds for', bn); continue
    GD[:, k] = dijkstra(G, indices=seeds, min_only=True)
# components the seeds never reach (loose pouches): Euclidean fallback
bad = ~np.isfinite(GD).any(1)
# loose pieces of gear (separate shells) move rigidly with the nearest trunk / leg bone
TRUNK = [k for k, bn in enumerate(BONES) if not ('Arm' in bn or 'Hand' in bn)]
for c in np.unique(comp[bad]):
    m = comp == c; cen = PP[m].mean(0)
    k = TRUNK[int(np.argmin([seg_dist(cen[None], J[BONES[t]], seg_end(BONES[t]))[0][0] for t in TRUNK]))]
    GD[m] = np.inf; GD[m, k] = 0
    print('loose piece', int(m.sum()), 'verts ->', BONES[k])
print('components', ncomp, 'unreached verts', bad.sum())
BLEND = 0.07
dmin = GD.min(1, keepdims=True)
Wt = np.nan_to_num(np.clip(1 - (GD - dmin) / BLEND, 0, None), nan=0.0, posinf=0.0) ** 2
# never blend bones that are not neighbours in the hierarchy
adj = np.zeros((len(BONES), len(BONES)), bool)
for i, bn in enumerate(BONES):
    adj[i, i] = True
    for j, cn in enumerate(BONES):
        if PARENT[cn] == bn or PARENT[bn] == cn or (PARENT[bn] and PARENT[bn] == PARENT[cn]): adj[i, j] = True
best = GD.argmin(1)
Wt *= adj[best]
order = np.argsort(-Wt, 1)[:, :4]
J4 = order.astype(np.uint8); W4 = np.take_along_axis(Wt, order, 1); W4 /= W4.sum(1, keepdims=True)
JV = J4[pid]; WV = W4[pid].astype(np.float32)
print('dominant bone counts', {BONES[i]: int((best == i).sum()) for i in range(len(BONES))})

# ---- write the skinned GLB
B = Builder(); g = B.g
def jpg(path, size, qual=88):
    im = cv2.imread(path, cv2.IMREAD_COLOR); im = cv2.resize(im, (size, size), interpolation=cv2.INTER_AREA)
    return cv2.imencode('.jpg', im, [cv2.IMWRITE_JPEG_QUALITY, qual])[1].tobytes()
i0 = B.image(jpg('/tmp/soldier_tex0.png', 1024), 'image/jpeg'); i1 = B.image(jpg('/tmp/soldier_tex1.png', 512), 'image/jpeg'); i2 = B.image(jpg('/tmp/soldier_tex2.png', 1024, 92), 'image/jpeg')
g['samplers'] = [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}]
g['textures'] = [{'sampler': 0, 'source': i0}, {'sampler': 0, 'source': i1}, {'sampler': 0, 'source': i2}]
g['materials'] = [{'name': 'soldier', 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicRoughnessTexture': {'index': 1}}, 'normalTexture': {'index': 2}}]
pa = B.accessor(P.astype(np.float32), 'VEC3', 34962, minmax=True); na = B.accessor(N.astype(np.float32), 'VEC3', 34962); ua = B.accessor(UV.astype(np.float32), 'VEC2', 34962)
ja = B.accessor(JV, 'VEC4', 34962); wa = B.accessor(WV, 'VEC4', 34962)
ia = B.accessor(I.astype(np.uint16) if vc < 65536 else I, 'SCALAR', 34963)
IBM = np.stack([np.linalg.inv(Wb[bn]).T.ravel() for bn in BONES]).astype(np.float32)  # column-major
ba = B.accessor(IBM, 'MAT4')
g['meshes'] = [{'name': 'soldier', 'primitives': [{'attributes': {'POSITION': pa, 'NORMAL': na, 'TEXCOORD_0': ua, 'JOINTS_0': ja, 'WEIGHTS_0': wa}, 'indices': ia, 'material': 0}]}]
nodes = [{'name': 'soldier', 'mesh': 0, 'skin': 0}]
idx = {bn: i + 1 for i, bn in enumerate(BONES)}
for bn in BONES:
    nd = {'name': bn, 'translation': [float(x) for x in offset[bn]]}
    kids = [idx[c] for c in BONES if PARENT[c] == bn]
    if kids: nd['children'] = kids
    nodes.append(nd)
g['nodes'] = nodes
g['skins'] = [{'joints': [idx[bn] for bn in BONES], 'inverseBindMatrices': ba, 'skeleton': idx['Hips']}]
g['scenes'] = [{'nodes': [0, idx['Hips']]}]; g['scene'] = 0
g['extras'] = {'rig': 'gun-down-17', 'height': 1.8, 'hipY': float(J['Hips'][1]),
               'source': 'us_military_special_forces_soldier.glb (Sketchfab), decimated 500k->12k tris'}
B.save(OUT)
import os; print(OUT, os.path.getsize(OUT) // 1024, 'KB', 'verts', vc, 'tris', ic // 3)
json.dump({bn: [float(x) for x in offset[bn]] for bn in BONES}, open('/tmp/soldier_offsets.json', 'w'))
if '--debug' in sys.argv:
    v = np.argmin(np.linalg.norm(PP - np.array([-0.238, 1.051, -0.092]), axis=1))
    c = comp[v]; print('vertex comp', c, 'comp size', (comp == c).sum(), 'sizes', np.bincount(comp))
    print('GD', {BONES[k]: round(float(GD[v, k]), 3) for k in range(len(BONES))})
    print('ED', {BONES[k]: round(float(ED[v, k]), 3) for k in range(len(BONES))})
