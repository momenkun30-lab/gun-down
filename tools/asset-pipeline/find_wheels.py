"""Finds wheels in a converted vehicle GLB: connected pieces shaped like a disc (narrow in X, round in
Y/Z), touching the ground, out at the sides; pieces at the same hub are merged.
usage: find_wheels.py model.glb  -> JSON list of wheels {x,y,z,r,w}"""
import sys, json, numpy as np
sys.path.insert(0, '/home/claude/tools3d')
from glb import GLB, world_mats
g = GLB(sys.argv[1]); J = g.j; W = world_mats(J)
P = []; T = []; base = 0
for ni, M in W.items():
    nd = J['nodes'][ni]
    if 'mesh' not in nd: continue
    for pr in J['meshes'][nd['mesh']]['primitives']:
        p = g.acc(pr['attributes']['POSITION']).astype(np.float64); p = (np.c_[p, np.ones(len(p))] @ M.T)[:, :3]
        i = g.acc(pr['indices']).reshape(-1, 3).astype(np.int64)
        P.append(p); T.append(i + base); base += len(p)
P = np.concatenate(P); T = np.concatenate(T)
key = np.round(P / 2e-3).astype(np.int64)
_, vid = np.unique(key, axis=0, return_inverse=True); vid = vid.ravel()
par = np.arange(vid.max() + 1)
def f(a):
    while par[a] != a: par[a] = par[par[a]]; a = par[a]
    return a
for t in vid[T]:
    a, b, c = f(t[0]), f(t[1]), f(t[2]); par[b] = a; par[f(c)] = a
comp = np.array([f(v) for v in vid])
lo, hi = P.min(0), P.max(0); half = (hi[0] - lo[0]) / 2; cx = (hi[0] + lo[0]) / 2
cands = []
for c in np.unique(comp):
    q = P[comp == c]
    if len(q) < 12: continue
    a, b = q.min(0), q.max(0); d = b - a
    dia = (d[1] + d[2]) / 2
    if dia < 0.45 or dia > 2.2: continue
    if abs(d[1] - d[2]) > 0.18 * dia: continue              # round side profile
    if d[0] > 0.75 * dia: continue                         # a disc, not a ball
    yc = (a[1] + b[1]) / 2
    if yc > dia * 0.75 + 0.15: continue                    # hub near wheel height (touching the ground)
    xc = (a[0] + b[0]) / 2
    if abs(xc - cx) < half * 0.35: continue                # out at the sides
    cands.append([xc, yc, (a[2] + b[2]) / 2, dia / 2, a[0], b[0]])
# merge pieces sharing a hub
wheels = []
for c in sorted(cands, key=lambda c: -c[3]):
    for w in wheels:
        if abs(w['z'] - c[2]) < w['r'] * 0.5 and abs(w['y'] - c[1]) < w['r'] * 0.5 and np.sign(w['x'] - cx) == np.sign(c[0] - cx):
            w['x0'] = min(w['x0'], c[4]); w['x1'] = max(w['x1'], c[5]); break
    else:
        wheels.append({'x': c[0], 'y': c[1], 'z': c[2], 'r': c[3], 'x0': c[4], 'x1': c[5]})
for w in wheels:
    w['x'] = (w['x0'] + w['x1']) / 2
# a wheel the decimation broke up on one side: mirror its twin
for w in list(wheels):
    if not any(abs(o['z'] - w['z']) < 0.3 and np.sign(o['x'] - cx) != np.sign(w['x'] - cx) for o in wheels):
        wheels.append({'x': 2 * cx - w['x'], 'y': w['y'], 'z': w['z'], 'r': w['r'], 'x0': 2 * cx - w['x1'], 'x1': 2 * cx - w['x0']})
out = [{k: round(float(v), 3) for k, v in w.items()} for w in sorted(wheels, key=lambda w: (-w['z'], w['x']))]
print(json.dumps({'size': (hi - lo).round(3).tolist(), 'wheels': out}))
