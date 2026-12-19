"""Moves a GLB's geometry down by dy metres (in place). usage: shift_y.py model.glb dy"""
import sys, json, struct, numpy as np
sys.path.insert(0, '/home/claude/tools3d')
from glb import GLB
g = GLB(sys.argv[1]); g.bin = bytearray(g.bin); J = g.j; dy = float(sys.argv[2])
for me in J['meshes']:
    for pr in me['primitives']:
        a = J['accessors'][pr['attributes']['POSITION']]; p = g.acc(pr['attributes']['POSITION']).astype(np.float32).copy(); p[:, 1] -= dy
        bv = J['bufferViews'][a['bufferView']]; o = bv.get('byteOffset', 0) + a.get('byteOffset', 0); g.bin[o:o + len(p) * 12] = p.tobytes(); a['min'] = p.min(0).tolist(); a['max'] = p.max(0).tolist()
js = json.dumps(J).encode(); js += b' ' * ((4 - len(js) % 4) % 4); b = bytes(g.bin); b += b'\0' * ((4 - len(b) % 4) % 4)
open(sys.argv[1], 'wb').write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(b)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(b), 0x004E4942) + b)
