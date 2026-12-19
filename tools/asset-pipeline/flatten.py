"""Sets every object of a scene (connected pieces grouped by overlapping footprints) down on y = 0:
for scenes whose terrain was removed. usage: flatten.py in.glb out.glb"""
import sys, numpy as np
sys.path.insert(0, '/home/claude/tools3d')
from glb import GLB, Builder
g = GLB(sys.argv[1]); J = g.j; g.bin = bytearray(g.bin)
prims = []
for mi_, me in enumerate(J['meshes']):
    for pr in me['primitives']:
        p = g.acc(pr['attributes']['POSITION']).astype(np.float64)
        i = g.acc(pr['indices']).ravel().astype(np.int64)
        prims.append((me, pr, p, i))
# global vertex list (nodes have translations only from optimize: pivots)
node_of = {}
for ni, nd in enumerate(J['nodes']):
    if 'mesh' in nd: node_of[nd['mesh']] = np.array(nd.get('translation', [0, 0, 0]))
P = []; T = []; base = 0; owner = []
for k, (me, pr, p, i) in enumerate(prims):
    off = node_of.get(J['meshes'].index(me), np.zeros(3))
    P.append(p + off); T.append(i.reshape(-1, 3) + base); owner += [k] * len(p); base += len(p)
P = np.concatenate(P); T = np.concatenate(T); owner = np.array(owner)
key = np.round(P / 1e-3).astype(np.int64)
_, vid = np.unique(key, axis=0, return_inverse=True); vid = vid.ravel()
par = np.arange(vid.max() + 1)
def f(a):
    while par[a] != a: par[a] = par[par[a]]; a = par[a]
    return a
for t in vid[T]:
    a, b, c = f(t[0]), f(t[1]), f(t[2]); par[b] = a; par[f(c)] = a
comp = np.array([f(v) for v in vid])
cids = np.unique(comp)
box = {c: (P[comp == c].min(0), P[comp == c].max(0)) for c in cids}
# group components whose footprints overlap (a roof over its walls, a crate on a pallet)
gp = {c: c for c in cids}
def gf(a):
    while gp[a] != a: gp[a] = gp[gp[a]]; a = gp[a]
    return a
L = list(cids)
lo = np.array([box[c][0] for c in L]); hi = np.array([box[c][1] for c in L])
for a in range(len(L)):
    ov = (lo[:, 0] <= hi[a, 0]) & (hi[:, 0] >= lo[a, 0]) & (lo[:, 2] <= hi[a, 2]) & (hi[:, 2] >= lo[a, 2])
    for b in np.nonzero(ov)[0]:
        if b != a: gp[gf(L[b])] = gf(L[a])
grp = np.array([gf(c) for c in comp])
shift = {}
for gid in np.unique(grp): shift[gid] = P[grp == gid][:, 1].min()
dy = np.array([shift[x] for x in grp])
start = 0
for k, (me, pr, p, i) in enumerate(prims):
    n = len(p); p2 = p.copy(); p2[:, 1] -= dy[start:start + n]; start += n
    acc = J['accessors'][pr['attributes']['POSITION']]
    # write back in place (same length)
    bv = J['bufferViews'][acc['bufferView']]
    o = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
    g.bin[o:o + n * 12] = p2.astype(np.float32).tobytes()
    acc['min'] = p2.min(0).tolist(); acc['max'] = p2.max(0).tolist()
import json, struct
js = json.dumps(J).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
b = bytes(g.bin); b += b'\0' * ((4 - len(b) % 4) % 4)
out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(b)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(b), 0x004E4942) + b
open(sys.argv[2], 'wb').write(out)
print('groups', len(np.unique(grp)), 'max drop', round(float(dy.max()), 2))
