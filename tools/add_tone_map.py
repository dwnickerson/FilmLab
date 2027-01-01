# Makes tests/fixtures/tonemap-jxl.dng: a DNG with Apple's ProRAW tone tags added, laid out as the DNG specification 1.6 and
# an iPhone file have them: ProfileGainTableMap (52525, UNDEFINED) in the raw picture's SubIFD, ProfileToneCurve (50940, FLOAT)
# in IFD0. The old IFDs stay where they are; new copies with the tags are added at the end and pointed to.
#   python3 tools/add_tone_map.py tests/fixtures/linear-sub-jxl.dng tests/fixtures/tonemap-jxl.dng
# The map: 2 × 2 points over the picture, 2 brightness steps, weight = green; gain 2 on the left, 1 on the right.
# The curve: a straight line (0,0)–(1,1), so the map's effect can be measured on its own; with `bent` as a third argument
# (tonemap-curve-jxl.dng) (0,0)–(0.5,0.25)–(1,1) instead.
#   python3 tools/add_tone_map.py tests/fixtures/linear-sub-jxl.dng tests/fixtures/tonemap-curve-jxl.dng bent
import struct, sys
src = bytearray(open(sys.argv[1], 'rb').read())
le = src[:2] == b'II'; E = '<' if le else '>'
u16 = lambda o: struct.unpack_from(E + 'H', src, o)[0]
u32 = lambda o: struct.unpack_from(E + 'I', src, o)[0]

def entries(off):
    n = u16(off)
    return [bytes(src[off + 2 + i * 12: off + 14 + i * 12]) for i in range(n)], u32(off + 2 + n * 12)

out = bytearray(src)
def put(data):                       # appended on a word boundary; returns its offset
    while len(out) % 4: out.append(0)
    at = len(out); out.extend(data); return at

def entry(tag, typ, count, value_bytes):
    if len(value_bytes) <= 4: return struct.pack(E + 'HHI', tag, typ, count) + value_bytes.ljust(4, b'\0')
    return struct.pack(E + 'HHII', tag, typ, count, put(value_bytes))

def ifd(ents, nxt):
    ents = sorted(ents, key=lambda e: struct.unpack_from(E + 'H', e, 0)[0])
    return put(struct.pack(E + 'H', len(ents)) + b''.join(ents) + struct.pack(E + 'I', nxt))

gains = []
for v in range(2):
    for h in range(2):
        g = 2.0 if h == 0 else 1.0
        gains += [g, g]
# the layout: points V, H (uint32), spacing V, H, origin V, H (double), points N (uint32) at 40, the 5 weights (float) at 44,
# the gains (float) from 64
gtm = struct.pack(E + 'II4dI5f', 2, 2, 1.0, 1.0, 0.0, 0.0, 2, 0, 1, 0, 0, 0) + struct.pack(E + '%df' % len(gains), *gains)
curve = struct.pack(E + '6f', 0, 0, 0.5, 0.25, 1, 1) if sys.argv[3:] == ['bent'] else struct.pack(E + '4f', 0, 0, 1, 1)

ifd0 = u32(4)
e0, nxt0 = entries(ifd0)
sub_at = [e for e in e0 if struct.unpack_from(E + 'H', e, 0)[0] == 330][0]
sub = struct.unpack_from(E + 'I', sub_at, 8)[0]
es, nxts = entries(sub)
new_sub = ifd(es + [entry(52525, 7, len(gtm), gtm)], nxts)
e0 = [e for e in e0 if struct.unpack_from(E + 'H', e, 0)[0] != 330] + [struct.pack(E + 'HHII', 330, 4, 1, new_sub)]
new0 = ifd(e0 + [entry(50940, 11, len(curve) // 4, curve)], nxt0)
struct.pack_into(E + 'I', out, 4, new0)
open(sys.argv[2], 'wb').write(out)
