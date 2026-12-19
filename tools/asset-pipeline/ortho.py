"""Orthographic side (Z-Y) and top (Z-X) drawings of a GLB with a 0.5 m grid, for picking part boxes.
usage: ortho.py model.glb out.png [px_per_m]"""
import sys, numpy as np, cv2
sys.path.insert(0, '/home/claude/tools3d')
from glb import GLB, world_mats
g = GLB(sys.argv[1]); J = g.j; W = world_mats(J); S = float(sys.argv[3]) if len(sys.argv) > 3 else 60
tris = []
for ni, M in W.items():
    nd = J['nodes'][ni]
    if 'mesh' not in nd: continue
    for pr in J['meshes'][nd['mesh']]['primitives']:
        p = g.acc(pr['attributes']['POSITION']).astype(np.float64); p = (np.c_[p, np.ones(len(p))] @ M.T)[:, :3]
        tris.append(p[g.acc(pr['indices']).reshape(-1, 3)])
T = np.concatenate(tris); lo = T.reshape(-1, 3).min(0) - 0.5; hi = T.reshape(-1, 3).max(0) + 0.5
def view(a, b, flip_b):
    w = int((hi[a] - lo[a]) * S); h = int((hi[b] - lo[b]) * S)
    img = np.full((h, w, 3), 255, np.uint8)
    for x in np.arange(np.ceil(lo[a] * 2) / 2, hi[a], 0.5):
        X = int((x - lo[a]) * S); cv2.line(img, (X, 0), (X, h), (200, 200, 200) if x % 1 else (150, 150, 150), 1)
        if x % 1 == 0: cv2.putText(img, f'{x:g}', (X + 2, 12), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (0, 0, 200), 1)
    for y in np.arange(np.ceil(lo[b] * 2) / 2, hi[b], 0.5):
        Y = int((hi[b] - y) * S) if flip_b else int((y - lo[b]) * S); cv2.line(img, (0, Y), (w, Y), (200, 200, 200) if y % 1 else (150, 150, 150), 1)
        if y % 1 == 0: cv2.putText(img, f'{y:g}', (2, Y - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (0, 0, 200), 1)
    d = 3 - a - b
    order = np.argsort(T[:, :, d].mean(1))
    for t in T[order]:
        pts = np.stack([(t[:, a] - lo[a]) * S, ((hi[b] - t[:, b]) if flip_b else (t[:, b] - lo[b])) * S], 1).astype(np.int32)
        shade = int(60 + 150 * (t[:, d].mean() - lo[d]) / (hi[d] - lo[d]))
        cv2.fillConvexPoly(img, pts, (shade, shade, 40))
    return img
side = view(2, 1, True); top = view(2, 0, True)
w = max(side.shape[1], top.shape[1])
pad = lambda im: np.pad(im, ((0, 4), (0, w - im.shape[1]), (0, 0)), constant_values=255)
cv2.imwrite(sys.argv[2], np.vstack([pad(side), pad(top)]))
