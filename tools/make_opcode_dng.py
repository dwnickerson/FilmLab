# Makes tests/fixtures/opcodes.dng: tests/fixtures/linear.dng with an OpcodeList3 (FixVignetteRadial, then a three-plane
# WarpRectilinear), laid out as the DNG specification 1.4 describes. Needs tifffile.
#   python3 tools/make_opcode_dng.py tests/fixtures/linear.dng tests/fixtures/opcodes.dng
import struct, sys, tifffile
src = tifffile.TiffFile(sys.argv[1]); pg = src.pages[0]; img = pg.asarray()
T = {t.code: t for t in pg.tags.values()}
warp = [(1.0, -0.06, 0.01, 0.0, 0, 0), (1.0, -0.05, 0.01, 0.0, 0, 0), (1.0, -0.04, 0.01, 0.0, 0, 0)]   # barrel, red / blue apart
body1 = struct.pack('>I', 3) + b''.join(struct.pack('>6d', *p) for p in warp) + struct.pack('>2d', 0.5, 0.5)
body3 = struct.pack('>7d', 0.5, 0.1, 0, 0, 0, 0.5, 0.5)                                             # corners lifted ×1.6
ops = struct.pack('>I', 2)
ops += struct.pack('>4I', 3, 0x01040000, 0, len(body3)) + body3
ops += struct.pack('>4I', 1, 0x01040000, 0, len(body1)) + body1
keep = [50706, 50708, 50714, 50717, 50721, 50722, 50728, 50730, 50778, 50779, 271, 272, 274, 305]
extra = []
for c in keep:
    t = T[c]; v = t.value
    if c == 50706: extra.append((c, 1, 4, bytes(v), True)); continue
    if t.dtype in (5, 10): extra.append((c, int(t.dtype), len(v) // 2, tuple(v), True)); continue
    if t.dtype == 2: extra.append((c, 2, 0, v, True)); continue
    vv = v if isinstance(v, tuple) else (int(v),)
    extra.append((c, int(t.dtype), len(vv), tuple(int(x) for x in vv), True))
extra.append((51022, 7, len(ops), ops, True))
tifffile.imwrite(sys.argv[2], img, photometric=34892, planarconfig='contig', tile=(256, 256), subfiletype=0, extratags=[e for e in extra if e[0] not in (305,)],
                 metadata=None, software='tests', description=None,
                 **{})
# tifffile writes Make/Model/Orientation only through extratags too
