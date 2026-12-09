#!/usr/bin/env python3
"""Add the films that build_films.py doesn't make to data/films.png and data/films.json.

    python3 tools/build_extra_films.py PICTUREFX_DIR

Run it after build_films.py (which rewrites both files). Running it again replaces
what it added before.

1. Kodak cinema films from spektrafilm (https://github.com/andreavolpato/spektrafilm,
   profiles CC BY-SA 4.0): each Vision3 camera negative printed on Kodak 2383 and on
   Kodak 2393 print film, rendered by spektrafilm's own pipeline in its LUT mode
   (as its LUT creator does), on the same 33^3 grid over Cineon code as the other
   films. Needs spektrafilm installed (pip install -e <checkout>) in this Python.
2. PictureFX looks (https://marcrphoto.wordpress.com/picturefx-pro-2024/, "free to
   use"; G'MIC ships other looks from it): .cube files from PICTUREFX_DIR, baked with the
   app's own custom-LUT code (js/customlut.js, run in Node), the way a .cube you add
   in the app is baked. Download them from https://picturefx.itch.io:
     PictureFX-Kodak-Aerochrome.cube    (picturefx-kodak-aerochrome)
     CineStill-800-T-V2.0.cube          (picturefx-cinestill-800t-v20)
"""

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

GRID = 33
ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SOURCES = ("spektrafilm", "picturefx")
CIN_BLACK = 10 ** ((95 - 685) * 0.002 / 0.6)

VISION3 = [  # profile, name, iso, grain, grain size, halation (as M-Film's CineStill 800T/400T, without the remjet glow)
    ("kodak_vision3_50d", "Kodak Vision3 50D", 50, 0.009, 0.8, 0.15),
    ("kodak_vision3_250d", "Kodak Vision3 250D", 250, 0.016, 1.05, 0.15),
    ("kodak_vision3_200t", "Kodak Vision3 200T", 200, 0.015, 1.0, 0.15),
    ("kodak_vision3_500t", "Kodak Vision3 500T", 500, 0.022, 1.25, 0.15),
]
PRINTS = [("kodak_2383", "2383"), ("kodak_2393", "2393")]
PICTUREFX = [  # file, key, name, kind, iso, grain, grain size, halation
    ("PictureFX-Kodak-Aerochrome.cube", "pfx-aerochrome", "Kodak Aerochrome III (PictureFX)", "slide", 400, 0.02, 1.1, 0.15),
    ("CineStill-800-T-V2.0.cube", "pfx-cinestill800t-v2", "CineStill 800T v2 (PictureFX)", "cine", 800, 0.026, 1.4, 0.4),
]


def from_cineon(v):
    return (10 ** ((v * 1023 - 685) / 300) - CIN_BLACK) / (1 - CIN_BLACK)


def spektrafilm_table(film, prnt):
    """33^3 x 3 bytes, red fastest, then green, then blue."""
    import colour
    from spektrafilm.runtime.params_builder import digest_params, init_params
    from spektrafilm.runtime.pipeline import SimulationPipeline
    p = init_params(film_profile=film, print_profile=prnt)
    p.debug.lut_mode = True                      # per pixel, no grain/halation/blur: the app adds its own
    p.io.input_color_space = p.io.output_color_space = "sRGB"
    p.io.input_cctf_decoding = p.io.output_cctf_encoding = False
    pipe = SimulationPipeline(digest_params(p))
    c = from_cineon(np.arange(GRID) / (GRID - 1))
    b, g, r = np.meshgrid(c, c, c, indexing="ij")
    img = np.stack([r, g, b], -1).reshape(GRID * GRID, GRID, 3).astype(np.float32)
    out = np.clip(np.asarray(pipe.process(img)), 0, 1)
    enc = np.clip(colour.cctf_encoding(out, function="sRGB"), 0, 1)
    return (enc * 255 + 0.5).astype(np.uint8).tobytes()


def cube_table(path):
    js = ("import { parseCube, bake } from %s; import { readFileSync } from 'fs';"
          "process.stdout.write(Buffer.from(bake(parseCube(readFileSync(process.argv[1], 'utf8')))));"
          % json.dumps((ROOT / "js/customlut.js").as_uri()))
    data = subprocess.run(["node", "--input-type=module", "-e", js, str(path)], check=True, capture_output=True).stdout
    assert len(data) == GRID ** 3 * 3, path
    return data


def main():
    pfx = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    meta = json.loads((DATA / "films.json").read_text())
    cols = meta["cols"]
    atlas = np.asarray(Image.open(DATA / "films.png").convert("RGB"))

    def old_table(i):   # atlas block [g][b][r] -> bytes [b][g][r]
        x0, y0 = (i % cols) * GRID * GRID, (i // cols) * GRID
        return atlas[y0:y0 + GRID, x0:x0 + GRID * GRID].reshape(GRID, GRID, GRID, 3).transpose(1, 0, 2, 3).tobytes()

    films, blocks = [], []
    for f in meta["films"]:
        if f["source"] not in SOURCES:
            blocks.append(old_table(f["index"]))
            f["index"] = len(films)
            films.append(f)

    def add(table, **m):
        m.setdefault("mono", False)
        m.setdefault("hal_thr", 0.95)
        m.setdefault("hal_tint", [1.0, 0.28, 0.06])
        m["index"] = len(films)
        films.append(m)
        blocks.append(table)

    for film, name, iso, grain, size, hal in VISION3:
        for prnt, pname in PRINTS:
            print(name, pname, flush=True)
            add(spektrafilm_table(film, prnt), key=f"spk-{film}-{prnt}", name=f"{name} → {pname} print", iso=iso,
                kind="cine", source="spektrafilm", ev=0.3, halation=hal, grain=grain, grain_size=size)
    if pfx:
        for file, key, name, kind, iso, grain, size, hal in PICTUREFX:
            print(name, flush=True)
            add(cube_table(pfx / file), key=key, name=name, iso=iso, kind=kind, source="picturefx", ev=0.0,
                halation=hal, grain=grain, grain_size=size)

    n = len(blocks)
    rows = -(-n // cols)
    out = np.zeros((GRID * rows, GRID * GRID * cols, 3), np.uint8)
    for i, t in enumerate(blocks):
        x0, y0 = (i % cols) * GRID * GRID, (i // cols) * GRID
        out[y0:y0 + GRID, x0:x0 + GRID * GRID] = np.frombuffer(t, np.uint8).reshape(GRID, GRID, GRID, 3).transpose(1, 0, 2, 3).reshape(GRID, GRID * GRID, 3)
    Image.fromarray(out).save(DATA / "films.png", optimize=True)
    meta["films"] = films
    (DATA / "films.json").write_text(json.dumps(meta, indent=1))
    print(f"{n} films -> {DATA / 'films.png'} ({(DATA / 'films.png').stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
