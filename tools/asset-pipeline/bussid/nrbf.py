"""Minimal MS-NRBF (.NET BinaryFormatter) reader."""
import struct

PRIM = {1:('?',1),2:('B',1),3:('c',2),5:('d',8),6:('d',8),7:('h',2),8:('i',4),9:('q',8),10:('b',1),11:('f',4),12:('q',8),13:('q',8),14:('H',2),15:('I',4),16:('Q',8)}
class Ref:
    def __init__(s, i): s.id = i
    def __repr__(s): return f'Ref({s.id})'
class Obj(dict):
    cls = ''
class Reader:
    def __init__(s, d, pos=0):
        s.d = d; s.p = pos; s.objs = {}; s.classes = {}
    def u8(s): v = s.d[s.p]; s.p += 1; return v
    def i32(s): v = struct.unpack_from('<i', s.d, s.p)[0]; s.p += 4; return v
    def string(s):
        n = 0; sh = 0
        while True:
            b = s.u8(); n |= (b & 0x7f) << sh; sh += 7
            if b < 0x80: break
        v = s.d[s.p:s.p+n].decode('utf8', 'replace'); s.p += n; return v
    def prim(s, t):
        if t == 18: return s.string()
        if t == 3:  # char (utf8, variable)
            b = s.d[s.p]; n = 1 if b < 0x80 else 2 if b < 0xe0 else 3; v = s.d[s.p:s.p+n].decode('utf8','replace'); s.p += n; return v
        if t == 5: return s.string()  # decimal as string
        f, n = PRIM[t]; v = struct.unpack_from('<' + f, s.d, s.p)[0]; s.p += n; return v
    def classinfo(s):
        oid = s.i32(); name = s.string(); n = s.i32(); names = [s.string() for _ in range(n)]
        return oid, name, names
    def memtypes(s, n):
        bt = [s.u8() for _ in range(n)]; extra = []
        for b in bt:
            if b == 0 or b == 7: extra.append(s.u8())
            elif b == 3: extra.append(s.string())
            elif b == 4: extra.append((s.string(), s.i32()))
            else: extra.append(None)
        return bt, extra
    def values(s, oid, name, names, bt, extra):
        o = Obj(); o.cls = name; s.objs[oid] = o
        for nm, b, e in zip(names, bt, extra):
            o[nm] = s.prim(e) if b == 0 else s.record()
        return o
    def record(s):
        t = s.u8()
        if t == 0: s.p += 16; return None
        if t == 12: s.i32(); s.string(); return s.record()
        if t == 5 or t == 4:
            oid, name, names = s.classinfo(); bt, extra = s.memtypes(len(names))
            if t == 5: s.i32()
            s.classes[oid] = (name, names, bt, extra); return s.values(oid, name, names, bt, extra)
        if t == 3 or t == 2:
            oid, name, names = s.classinfo()
            if t == 3: s.i32()
            bt = [2] * len(names); extra = [None] * len(names)
            s.classes[oid] = (name, names, bt, extra); return s.values(oid, name, names, bt, extra)
        if t == 1:
            oid = s.i32(); meta = s.i32(); name, names, bt, extra = s.classes[meta]
            s.classes[oid] = (name, names, bt, extra); return s.values(oid, name, names, bt, extra)
        if t == 6: oid = s.i32(); v = s.string(); s.objs[oid] = v; return v
        if t == 8: return s.prim(s.u8())
        if t == 9: return Ref(s.i32())
        if t == 10: return None
        if t == 13: s.u8(); return None
        if t == 14: s.i32(); return None
        if t == 15:
            oid = s.i32(); n = s.i32(); pt = s.u8()
            if pt in PRIM and pt not in (3, 5):
                f, sz = PRIM[pt]
                import numpy as np
                dt = {'?':'?','B':'u1','d':'<f8','h':'<i2','i':'<i4','q':'<i8','b':'i1','f':'<f4','H':'<u2','I':'<u4','Q':'<u8'}[f]
                v = np.frombuffer(s.d, dt, n, s.p).copy(); s.p += n * sz
            else: v = [s.prim(pt) for _ in range(n)]
            s.objs[oid] = v; return v
        if t in (16, 17):
            oid = s.i32(); n = s.i32(); arr = []
            s.objs[oid] = arr
            while len(arr) < n:
                r0 = s.d[s.p]
                if r0 == 13: s.p += 1; arr.extend([None] * s.u8()); continue
                if r0 == 14: s.p += 1; arr.extend([None] * s.i32()); continue
                arr.append(s.record())
            return arr
        if t == 7:
            oid = s.i32(); at = s.u8(); rank = s.i32(); lens = [s.i32() for _ in range(rank)]
            if at in (3, 4, 5): [s.i32() for _ in range(rank)]
            bt = s.u8(); e = None
            if bt in (0, 7): e = s.u8()
            elif bt == 3: e = s.string()
            elif bt == 4: e = (s.string(), s.i32())
            n = 1
            for l in lens: n *= l
            arr = []; s.objs[oid] = arr
            while len(arr) < n:
                if bt == 0: arr.append(s.prim(e)); continue
                r0 = s.d[s.p]
                if r0 == 13: s.p += 1; arr.extend([None] * s.u8()); continue
                if r0 == 14: s.p += 1; arr.extend([None] * s.i32()); continue
                arr.append(s.record())
            return arr
        if t == 11: return StopIteration
        raise ValueError(f'record {t} at {s.p-1}')
    def stream(s):
        out = []
        while s.p < len(s.d):
            r = s.record()
            if r is StopIteration: break
            out.append(r)
        return out
    def deref(s, v):
        while isinstance(v, Ref): v = s.objs.get(v.id)
        return v
