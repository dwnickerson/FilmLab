#!/usr/bin/env python3
"""Pack M-Film's 68 film colour tables for the browser.

    python3 tools/build_films.py MFILM_REPO

MFILM_REPO is a checkout of https://github.com/HNGSeries/mfilm-canon-film-simulation
in which the tables have been built with the repo's own Makefile:

    (cd ml-dev/films && python3 getluts.py)          # Film-Luts LUTs, pinned + checksummed
    make -C ml-dev/filmos/sim out/tables/TABLES.txt  # every LOOKnn.LUT

Writes data/films.png (all tables in one lossless image) and data/films.json
(each film's name, kind, exposure offset, halation and grain, from the repo's
films.py). Nothing here changes a table: each LOOKnn.LUT's 33x33x33 RGB bytes
are copied as they are, so the browser applies exactly the camera's colour.
"""

import json
import struct
import sys
import zlib
from pathlib import Path

GRID = 33
OUT = Path(__file__).resolve().parent.parent / "data"


def png(path, width, height, rgb):
    raw = b"".join(b"\0" + rgb[y * width * 3:(y + 1) * width * 3] for y in range(height))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def main():
    repo = Path(sys.argv[1]).resolve()
    tables = repo / "ml-dev/filmos/sim/out/tables"
    sys.path.insert(0, str(repo / "ml-dev/filmos/tools"))
    import genfilms  # noqa: E402  (puts ml-dev/films on the path too)

    rows = []
    for line in (tables / "TABLES.txt").read_text().splitlines():
        if line and not line.startswith("#"):
            parts = line.split()
            rows.append((parts[0], parts[1], " ".join(parts[2:-1])))

    films, atlas = [], bytearray()
    for i, (file, key, source) in enumerate(rows):
        data = (tables / file).read_bytes()
        assert data[:4] == b"FOL1" and len(data) == 8 + GRID ** 3 * 3, file
        # LOOKnn.LUT: red fastest, then green, then blue. Atlas row = film*33 + green, column = blue*33 + red.
        t = data[8:]
        for g in range(GRID):
            for b in range(GRID):
                o = ((b * GRID + g) * GRID) * 3
                atlas += t[o:o + GRID * 3]
        f = genfilms.FILMS[key]
        films.append(dict(
            key=key, name=f["name"], iso=f.get("iso"), kind=f["kind"], index=i,
            source=source.split(" ")[0],
            ev=f.get("ev", 0.0), slide=bool(f.get("slide") or f["kind"] == "slide"),
            mono=f["kind"] == "bw",
            halation=f.get("halation", 0.0), hal_thr=f.get("hal_thr", 0.75),
            hal_tint=list(f.get("hal_tint", (1.0, 0.28, 0.06))),
            grain=f.get("grain", 0.0), grain_size=f.get("grain_size", 1.0),
        ))

    OUT.mkdir(exist_ok=True)
    png(OUT / "films.png", GRID * GRID, GRID * len(rows), bytes(atlas))
    (OUT / "films.json").write_text(json.dumps(dict(grid=GRID, films=films), indent=1))
    print(f"{len(films)} films -> {OUT/'films.png'} ({(OUT/'films.png').stat().st_size // 1024} KB), films.json")


if __name__ == "__main__":
    main()
