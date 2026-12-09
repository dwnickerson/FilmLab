#!/usr/bin/env python3
"""Pack the film colour tables for the browser.

    python3 tools/build_films.py MFILM_REPO FILM_LUTS_REPO

MFILM_REPO is a checkout of https://github.com/HNGSeries/mfilm-canon-film-simulation
in which the tables have been built with the repo's own Makefile:

    (cd ml-dev/films && python3 getluts.py --from FILM_LUTS_REPO)
    make -C ml-dev/filmos/sim out/tables/TABLES.txt

FILM_LUTS_REPO is https://github.com/YahiaAngelo/Film-Luts (G'MIC's film colour
presets as .cube files) at M-Film's pinned commit.

1. M-Film's 68 film stocks: each LOOKnn.LUT copied byte for byte.
2. The rest of G'MIC's film presets that M-Film doesn't use (Fujifilm's camera
   simulations, instant films, other versions of stocks), baked into the same
   kind of table by M-Film's own code: the LUT is fed a finished photo's tone
   curve ("photo", lut.py) and sampled on a 33^3 grid over Cineon code
   (as genfilms.bake does). Exposure variants (_+, _--, ...) are left out: the
   Exposure slider does that. So are the cinema print stocks (no stated licence,
   and they expect a log scan, not a photo).

Writes data/films.png (all tables, tiled) and data/films.json.
"""

import json
import re
import struct
import sys
import zlib
from pathlib import Path

GRID = 33
COLS = 3                       # films per atlas row: keeps the image under 4096 px tall for ~350 films
OUT = Path(__file__).resolve().parent.parent / "data"


def png(path, width, height, rgb):
    raw = b"".join(b"\0" + rgb[y * width * 3:(y + 1) * width * 3] for y in range(height))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def pretty(stem):
    s = stem.replace("fuji_xtrans_iii_", "fujifilm_").replace("+ye", " + yellow filter").replace("+r", " + red filter") \
        .replace("+g", " + green filter")
    words = []
    for w in re.split(r"[_]+", s):
        lw = w.lower()
        if lw in ("fuji", "fujifilm"): words.append("Fujifilm")
        elif lw in ("hg", "hc", "nc", "vc", "uc", "vs", "cn", "fp"): words.append(w.upper())
        elif re.match(r"^(px|fp)-", lw): words.append(w.upper())
        elif lw == "tmax": words.append("T-MAX")
        elif lw == "alt": words.append("(alt)")
        elif lw == "generic": continue
        else: words.append(w[:1].upper() + w[1:])
    name = " ".join(words)
    return name.replace("Pro Neg Hi", "Pro Neg Hi").replace("Classic Chrome", "Classic Chrome").replace("Hp 5", "HP5") \
        .replace("Tri-x", "Tri-X").replace("100c", "100C").replace("3000b", "3000B")


def main():
    mfilm, filmluts_repo = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    tables = mfilm / "ml-dev/filmos/sim/out/tables"
    sys.path.insert(0, str(mfilm / "ml-dev/filmos/tools"))
    import genfilms  # noqa: E402  (puts ml-dev/films on the path too)
    import filmluts  # noqa: E402
    import lut as luts  # noqa: E402
    import numpy as np  # noqa: E402

    blocks, films = [], []

    def add(table_rgb, meta):
        """table_rgb: 33^3 x 3 bytes, red fastest then green then blue."""
        meta["index"] = len(films)
        films.append(meta)
        blocks.append(table_rgb)

    # 1. M-Film's own 68
    rows = []
    for line in (tables / "TABLES.txt").read_text().splitlines():
        if line and not line.startswith("#"):
            parts = line.split()
            rows.append((parts[0], parts[1], " ".join(parts[2:-1])))
    names = set()
    for file, key, source in rows:
        data = (tables / file).read_bytes()
        assert data[:4] == b"FOL1" and len(data) == 8 + GRID ** 3 * 3, file
        f = genfilms.FILMS[key]
        names.add(f["name"].lower())
        add(data[8:], dict(
            key=key, name=f["name"], iso=f.get("iso"), kind=f["kind"], source="mfilm-" + source.split(" ")[0],
            ev=f.get("ev", 0.0), mono=f["kind"] == "bw",
            halation=f.get("halation", 0.0), hal_thr=f.get("hal_thr", 0.75),
            hal_tint=list(f.get("hal_tint", (1.0, 0.28, 0.06))),
            grain=f.get("grain", 0.0), grain_size=f.get("grain_size", 1.0)))

    # 2. the rest of the G'MIC film presets
    used = {p for _, p, *_ in filmluts.STOCKS}
    root = filmluts_repo / "luts"
    g = np.arange(GRID, dtype=np.float32) / (GRID - 1)
    b, gg, r = np.meshgrid(g, g, g, indexing="ij")
    lin = luts.decode(np.stack([r, gg, b], -1).reshape(-1, 3), "cineon")
    speeds = sorted([25, 50, 64, 80, 100, 125, 160, 200, 400, 800, 1600, 3200])
    import hashlib
    seen = set()
    for path in sorted(root.rglob("*.cube")):
        rel = str(path.relative_to(root))[:-5]
        folder, stem = rel.split("/")[0], path.stem
        if rel in used or folder == "print" or re.search(r"_(\+|-)+(_alt)?$", stem):
            continue
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest in seen:              # the same table filed under two folders
            continue
        seen.add(digest)
        table = luts.Lut(str(path), "photo")
        rgb = np.clip(table.apply(lin), 0, 1)
        data = (rgb * 255 + 0.5).astype(np.uint8).tobytes()
        name = pretty(stem)
        mono = bool(re.search(r"acros|mono|sepia|hp_?5|tri-x|tmax|neopan|delta|664|667|672|3000b", stem))
        digital = folder == "fujixtransiii"     # Fujifilm cameras' own colour modes, sorted by look like the rest
        if digital and not mono:
            kind = "slide" if re.search(r"provia|velvia|astia", stem) else "neg"
        elif folder.startswith("instant") or "polaroid" in stem or "fp_100c" in stem:
            kind = "instant"
        elif mono:
            kind = "bw"
        elif folder == "colorslide":
            kind = "slide"
        else:
            kind = "neg"
        m = re.findall(r"(?<![\d-])(\d{2,4})(?!\d)", stem)
        iso = min(speeds, key=lambda s: abs(s - int(m[-1]))) if m and kind in ("neg", "slide", "bw") else None
        if digital:
            grain, size, hal = 0.0, 1.0, 0.0           # a digital camera's own looks: no grain, no glow
        else:
            grain, size = filmluts.grain_for(iso or 100, "slide" if kind == "slide" else "neg")
            hal = 0.15 if kind in ("slide", "bw", "instant") else 0.3
        if name.lower() in names:
            base, k = name + " (G'MIC)", 2
            name = base
            while name.lower() in names:
                name, k = f"{base[:-1]} {k})", k + 1
        names.add(name.lower())
        add(data, dict(key="gmic-" + re.sub(r"[^a-z0-9]+", "-", rel.lower()).strip("-"), name=name, iso=None if digital else iso, kind=kind,
                       source="gmic", ev=0.2 if kind == "neg" else 0.0, mono=mono,
                       halation=hal, hal_thr=0.93, hal_tint=[1.0, 0.28, 0.06], grain=grain, grain_size=size))

    # atlas: COLS films side by side; one film = 33 rows (green) x 33*33 columns (blue*33 + red)
    n = len(blocks)
    nrows = -(-n // COLS)
    W, H = GRID * GRID * COLS, GRID * nrows
    atlas = bytearray(W * H * 3)
    for i, t in enumerate(blocks):
        x0, y0 = (i % COLS) * GRID * GRID, (i // COLS) * GRID
        for gi in range(GRID):
            row = bytearray()
            for bi in range(GRID):
                o = ((bi * GRID + gi) * GRID) * 3
                row += t[o:o + GRID * 3]
            p = ((y0 + gi) * W + x0) * 3
            atlas[p:p + len(row)] = row
    OUT.mkdir(exist_ok=True)
    png(OUT / "films.png", W, H, bytes(atlas))
    (OUT / "films.json").write_text(json.dumps(dict(grid=GRID, cols=COLS, films=films), indent=1))
    print(f"{n} films ({W}x{H}) -> {OUT/'films.png'} ({(OUT/'films.png').stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()

