"""y -= terrain height under each vertex (terrain from a second GLB's named material).
usage: flatten2.py scene.glb terrain.glb material out.glb"""
import sys, json, struct, numpy as np, cv2
sys.path.insert(0, '/home/claude/tools3d')
from glb import GLB, world_mats
t = GLB(sys.argv[2]); W = world_mats(t.j)
tris = []
for ni, M in W.items():
    nd = t.j['nodes'][ni]
    if 'mesh' not in nd: continue
    for pr in t.j['meshes'][nd['mesh']]['primitives']:
        if t.j['materials'][pr['material']].get('name') != sys.argv[3]: continue
        p = t.acc(pr['attributes']['POSITION']).astype(np.float64); p = (np.c_[p, np.ones(len(p))] @ M.T)[:, :3]
        tris.append(p[t.acc(pr['indices']).reshape(-1, 3)])
T = np.concatenate(tris); lo = T.reshape(-1, 3).min(0); hi = T.reshape(-1, 3).max(0)
R = 4.0   # cells per metre
w, h = int((hi[0] - lo[0]) * R) + 2, int((hi[2] - lo[2]) * R) + 2
Hm = np.full((h, w), np.nan, np.float32)
# rasterise each triangle's plane into the grid (z-buffer max)
for tr in T:
    xs = (tr[:, 0] - lo[0]) * R; zs = (tr[:, 2] - lo[2]) * R
    x0, x1 = int(np.floor(xs.min())), int(np.ceil(xs.max())); z0, z1 = int(np.floor(zs.min())), int(np.ceil(zs.max()))
    gx, gz = np.meshgrid(np.arange(x0, x1 + 1), np.arange(z0, z1 + 1))
    a, b, c = np.stack([xs, zs], 1)
    v0, v1 = b - a, c - a; den = v0[0] * v1[1] - v1[0] * v0[1]
    if abs(den) < 1e-9: continue
    px, pz = gx - a[0], gz - a[1]
    u = (px * v1[1] - v1[0] * pz) / den; v = (v0[0] * pz - px * v0[1]) / den
    m = (u >= -0.02) & (v >= -0.02) & (u + v <= 1.02)
    y = tr[0, 1] + u * (tr[1, 1] - tr[0, 1]) + v * (tr[2, 1] - tr[0, 1])
    sub = Hm[gz[m].clip(0, h - 1), gx[m].clip(0, w - 1)]
    Hm[gz[m].clip(0, h - 1), gx[m].clip(0, w - 1)] = np.fmax(sub, y[m])
# fill holes outside the terrain with the nearest edge height
mask = np.isnan(Hm).astype(np.uint8)
Hf = np.nan_to_num(Hm, nan=0).astype(np.float32)
Hf = cv2.inpaint(((Hf - np.nanmin(Hm)) * 1000).astype(np.uint16).astype(np.float32).astype(np.uint8) if False else Hf, mask, 5, cv2.INPAINT_TELEA) if False else Hf
if mask.any():
    from scipy import ndimage
    idx = ndimage.distance_transform_edt(mask, return_distances=False, return_indices=True)
    Hf = Hf[idx[0], idx[1]]
Hf = cv2.GaussianBlur(Hf, (0, 0), 1.5)
g = GLB(sys.argv[1]); g.bin = bytearray(g.bin); J = g.j
node_t = {nd['mesh']: np.array(nd.get('translation', [0, 0, 0])) for nd in J['nodes'] if 'mesh' in nd}
for mi, me in enumerate(J['meshes']):
    off = node_t.get(mi, np.zeros(3))
    for pr in me['primitives']:
        p = g.acc(pr['attributes']['POSITION']).astype(np.float64)
        wpos = p + off
        cx = ((wpos[:, 0] - lo[0]) * R).clip(0, w - 1); cz = ((wpos[:, 2] - lo[2]) * R).clip(0, h - 1)
        p[:, 1] -= Hf[cz.astype(int), cx.astype(int)]
        acc = J['accessors'][pr['attributes']['POSITION']]; bv = J['bufferViews'][acc['bufferView']]
        o = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
        g.bin[o:o + len(p) * 12] = p.astype(np.float32).tobytes()
        acc['min'] = p.min(0).tolist(); acc['max'] = p.max(0).tolist()
js = json.dumps(J).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
b = bytes(g.bin); b += b'\0' * ((4 - len(b) % 4) % 4)
open(sys.argv[4], 'wb').write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(b)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(b), 0x004E4942) + b)
print('terrain', np.nanmin(Hm).round(2), np.nanmax(Hm).round(2))
