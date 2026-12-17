"""Replace one image's bytes inside a GLB (relayouts the binary chunk)."""
import sys, json, struct
sys.path.insert(0, '/home/claude/tools3d')
import glb

def replace_image(path_in, path_out, image_index, new_bytes):
    G = glb.GLB(path_in); j = G.j
    target = j['images'][image_index]['bufferView']
    views = j['bufferViews']
    out = bytearray(); 
    for i, v in enumerate(views):
        o = v.get('byteOffset', 0)
        data = new_bytes if i == target else G.bin[o:o + v['byteLength']]
        while len(out) % 4: out.append(0)
        v['byteOffset'] = len(out); v['byteLength'] = len(data)
        out += data
    while len(out) % 4: out.append(0)
    j['buffers'][0]['byteLength'] = len(out)
    glb.write_glb(path_out, j, [bytes(out)])
