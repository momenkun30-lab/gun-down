import struct, numpy as np
from nrbf import *
def load(path):
    d=open(path,'rb').read()
    p=0; model=None; vdata=None
    while p < len(d):
        if d[p]!=0: p+=4; continue
        r=Reader(d,p); top=[t for t in r.stream() if t is not None]; p=r.p
        if top and getattr(top[0],'cls','')=='ModelFile.MFModel': model=(r,top[0])
        if top and getattr(top[0],'cls','')=='VehicleData': vdata=(r,top[0])
    return model, vdata
def kv(r,dic):
    D=r.deref; out={}
    kp=D(D(dic)['KeyValuePairs'])
    for p in kp or []:
        p=D(p); out[D(p['key'])]=D(p['value'])
    return out
def ktx_info(b):
    b=bytes(b[:64]); f=struct.unpack_from('<13I',b,12)
    names=['endian','glType','glTypeSize','glFormat','glInternalFormat','glBaseInternalFormat','w','h','depth','arr','faces','mips','kvbytes']
    return dict(zip(names,f))
