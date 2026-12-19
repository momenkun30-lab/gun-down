"""Box colliders for a static scene GLB: the top-down footprint of everything standing on the
ground (taller than `minH`) rasterised at `cell` metres, heights quantised, then merged greedily
into rectangles. usage: make_colliders.py scene.glb out.json [cell=0.5] [minH=0.6] [skipMaterials,...]"""
import sys, json, numpy as np
sys.path.insert(0, '/home/claude/tools3d')
from glb import GLB, world_mats
g = GLB(sys.argv[1]); J = g.j; W = world_mats(J)
cell = float(sys.argv[3]) if len(sys.argv) > 3 else 0.5
minH = float(sys.argv[4]) if len(sys.argv) > 4 else 0.6
skip = set(sys.argv[5].split(',')) if len(sys.argv) > 5 and sys.argv[5] else set()
tris = []
for ni, M in W.items():
    nd = J['nodes'][ni]
    if 'mesh' not in nd: continue
    for pr in J['meshes'][nd['mesh']]['primitives']:
        if J['materials'][pr['material']].get('name') in skip: continue
        p = g.acc(pr['attributes']['POSITION']).astype(np.float64); p = (np.c_[p, np.ones(len(p))] @ M.T)[:, :3]
        tris.append(p[g.acc(pr['indices']).reshape(-1, 3)])
T = np.concatenate(tris)
lo = T.reshape(-1, 3).min(0); hi = T.reshape(-1, 3).max(0)
w, h = int((hi[0] - lo[0]) / cell) + 2, int((hi[2] - lo[2]) / cell) + 2
top = np.zeros((h, w), np.float32); bot = np.full((h, w), 1e9, np.float32)
for tr in T:
    if tr[:, 1].max() < minH: continue       # flat ground dressing (roads, pads, decals)
    xs = (tr[:, 0] - lo[0]) / cell; zs = (tr[:, 2] - lo[2]) / cell
    x0, x1 = int(xs.min()), int(xs.max()); z0, z1 = int(zs.min()), int(zs.max())
    if (x1 - x0 + 1) * (z1 - z0 + 1) <= 4:
        top[z0:z1 + 1, x0:x1 + 1] = np.maximum(top[z0:z1 + 1, x0:x1 + 1], tr[:, 1].max()); bot[z0:z1 + 1, x0:x1 + 1] = np.minimum(bot[z0:z1 + 1, x0:x1 + 1], tr[:, 1].min()); continue
    gx, gz = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(z0, z1 + 1) + 0.5)
    a, b, c = np.stack([xs, zs], 1); v0, v1 = b - a, c - a; den = v0[0] * v1[1] - v1[0] * v0[1]
    if abs(den) < 1e-9:   # vertical triangle: its footprint is a line, mark the cells along it
        n = int(max(abs(xs.max() - xs.min()), abs(zs.max() - zs.min())) * 2) + 2
        for s in np.linspace(0, 1, n):
            for q0, q1 in ((0, 1), (1, 2), (0, 2)):
                x = int(xs[q0] + (xs[q1] - xs[q0]) * s); z = int(zs[q0] + (zs[q1] - zs[q0]) * s)
                top[z, x] = max(top[z, x], tr[:, 1].max()); bot[z, x] = min(bot[z, x], tr[:, 1].min())
        continue
    px, pz = gx - a[0], gz - a[1]
    u = (px * v1[1] - v1[0] * pz) / den; v = (v0[0] * pz - px * v0[1]) / den
    m = (u >= -0.05) & (v >= -0.05) & (u + v <= 1.05)
    zi, xi = (gz[m] - 0.5).astype(int), (gx[m] - 0.5).astype(int)
    np.maximum.at(top, (zi, xi), tr[:, 1].max()); np.minimum.at(bot, (zi, xi), tr[:, 1].min())
solid = (top >= minH) & (bot < 2.2)          # standing on the ground (not an overhead wire or a roof edge alone)
# heights in 1 m steps up to 4 m (things you could stand on); anything taller is just 'a wall'
q = np.where(solid, np.where(top <= 4, np.ceil(top), 5), 0).astype(np.int32)
used = np.zeros_like(solid)
boxes = []
for z in range(h):
    for x in range(w):
        if not solid[z, x] or used[z, x]: continue
        hq = q[z, x]
        x2 = x
        while x2 + 1 < w and solid[z, x2 + 1] and not used[z, x2 + 1] and q[z, x2 + 1] == hq: x2 += 1
        z2 = z
        while z2 + 1 < h and all(solid[z2 + 1, x:x2 + 1]) and not used[z2 + 1, x:x2 + 1].any() and (q[z2 + 1, x:x2 + 1] == hq).all(): z2 += 1
        used[z:z2 + 1, x:x2 + 1] = True
        ht = float(top[z:z2 + 1, x:x2 + 1].max())
        cx = lo[0] + (x + x2 + 1) / 2 * cell; cz = lo[2] + (z + z2 + 1) / 2 * cell
        boxes.append([round(cx, 2), round(cz, 2), round((x2 - x + 1) * cell / 2, 2), round((z2 - z + 1) * cell / 2, 2), round(ht, 2)])
json.dump(boxes, open(sys.argv[2], 'w'))
print(sys.argv[1], 'boxes', len(boxes), 'solid cells', int(solid.sum()))
