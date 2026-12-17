"""Minimal glTF-binary reader/writer for the asset pipeline (numpy)."""
import json, struct
import numpy as np

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}

class GLB:
    def __init__(self, path):
        b = open(path, 'rb').read()
        n = struct.unpack('<I', b[12:16])[0]
        self.j = json.loads(b[20:20 + n])
        o = 20 + n
        ln = struct.unpack('<I', b[o:o + 4])[0]
        self.bin = b[o + 8:o + 8 + ln]

    def view(self, i):
        bv = self.j['bufferViews'][i]
        s = bv.get('byteOffset', 0)
        return self.bin[s:s + bv['byteLength']]

    def acc(self, i):
        a = self.j['accessors'][i]
        bv = self.j['bufferViews'][a['bufferView']]
        dt = np.dtype(CT[a['componentType']]); nc = NC[a['type']]
        stride = bv.get('byteStride', 0) or dt.itemsize * nc
        base = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        cnt = a['count']
        raw = np.frombuffer(self.bin, dtype=np.uint8, count=stride * (cnt - 1) + dt.itemsize * nc, offset=base)
        if stride == dt.itemsize * nc:
            arr = np.frombuffer(raw.tobytes(), dtype=dt).reshape(cnt, nc)
        else:
            arr = np.lib.stride_tricks.as_strided(raw, (cnt, dt.itemsize * nc), (stride, 1)).copy().view(dt).reshape(cnt, nc)
        if a.get('normalized'):
            arr = arr.astype(np.float32) / np.iinfo(dt).max
        return arr

    def image(self, i):
        return self.view(self.j['images'][i]['bufferView'])

def node_matrix(nd):
    if 'matrix' in nd:
        return np.array(nd['matrix'], dtype=np.float64).reshape(4, 4).T
    t = nd.get('translation', [0, 0, 0]); r = nd.get('rotation', [0, 0, 0, 1]); s = nd.get('scale', [1, 1, 1])
    x, y, z, w = r
    R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                  [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                  [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    M = np.eye(4); M[:3, :3] = R * np.array(s)[None, :]; M[:3, 3] = t
    return M

def world_mats(j):
    W = {}
    def walk(i, P):
        M = P @ node_matrix(j['nodes'][i]); W[i] = M
        for c in j['nodes'][i].get('children', []): walk(c, M)
    for r in j['scenes'][j.get('scene', 0)]['nodes']: walk(r, np.eye(4))
    return W

def write_glb(path, gltf, bin_chunks):
    """bin_chunks: list of (bytes) appended in order; bufferViews must already reference offsets."""
    blob = b''.join(bin_chunks)
    while len(blob) % 4: blob += b'\0'
    gltf['buffers'] = [{'byteLength': len(blob)}]
    js = json.dumps(gltf, separators=(',', ':')).encode()
    while len(js) % 4: js += b' '
    total = 12 + 8 + len(js) + 8 + len(blob)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
        f.write(struct.pack('<II', len(blob), 0x004E4942)); f.write(blob)

class Builder:
    """Accumulates buffer views/accessors for write_glb."""
    def __init__(self):
        self.g = {'asset': {'version': '2.0', 'generator': 'GUN DOWN asset pipeline'}, 'bufferViews': [], 'accessors': []}
        self.chunks = []; self.off = 0
    def _view(self, data, target=None):
        while self.off % 4: self.chunks.append(b'\0'); self.off += 1
        bv = {'buffer': 0, 'byteOffset': self.off, 'byteLength': len(data)}
        if target: bv['target'] = target
        self.g['bufferViews'].append(bv); self.chunks.append(data); self.off += len(data)
        return len(self.g['bufferViews']) - 1
    def accessor(self, arr, typ, target=None, minmax=False, normalized=False):
        arr = np.ascontiguousarray(arr)
        ct = {np.dtype(np.float32): 5126, np.dtype(np.uint16): 5123, np.dtype(np.uint32): 5125, np.dtype(np.uint8): 5121}[arr.dtype]
        v = self._view(arr.tobytes(), target)
        a = {'bufferView': v, 'componentType': ct, 'count': int(arr.shape[0]), 'type': typ}
        if normalized: a['normalized'] = True
        if minmax:
            a['min'] = [float(x) for x in arr.reshape(arr.shape[0], -1).min(0)]
            a['max'] = [float(x) for x in arr.reshape(arr.shape[0], -1).max(0)]
        self.g['accessors'].append(a)
        return len(self.g['accessors']) - 1
    def image(self, data, mime):
        v = self._view(data)
        self.g.setdefault('images', []).append({'bufferView': v, 'mimeType': mime})
        return len(self.g['images']) - 1
    def save(self, path):
        write_glb(path, self.g, self.chunks)
