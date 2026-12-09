#!/usr/bin/env python3
"""Add the films that build_films.py doesn't make to data/films.png and data/films.json.

    python3 tools/build_extra_films.py PICTUREFX_DIR SPEKTRALAB_DIR SFL_PYTHON

Run it after build_films.py (which rewrites both files). Running it again replaces
what it added before.

1. Films from spektrafilm (https://github.com/andreavolpato/spektrafilm, profiles
   CC BY-SA 4.0): each Vision3 camera negative printed on Kodak 2383 and on Kodak 2393
   print film; the stocks the other sources lack (Kodak paper for Kodak film, Fujifilm
   paper for Fujifilm film, slides scanned); and darkroom prints (other papers, warm/cool
   enlarger filtration, pre-flash). Rendered by spektrafilm's own pipeline in its LUT mode
   (as its LUT creator does), on the same 33^3 grid over Cineon code as the other
   films. Needs spektrafilm installed (pip install -e <checkout>) in this Python.
2. PictureFX looks (https://marcrphoto.wordpress.com/picturefx-pro-2024/, "free to
   use"; G'MIC ships other looks from it): .cube files from PICTUREFX_DIR, baked with the
   app's own custom-LUT code (js/customlut.js, run in Node), the way a .cube you add
   in the app is baked. Download them from https://picturefx.itch.io:
     PictureFX-Kodak-Aerochrome.cube    (picturefx-kodak-aerochrome)
     CineStill-800-T-V2.0.cube          (picturefx-cinestill-800t-v20)
3. Black-and-white films from SpektraLab's own profiles (SPEKTRALAB_DIR is a checkout of
   https://github.com/jegly/Develop, GPL-3.0; the profiles are in
   engine/resources_product/, built from Kodak's datasheets: Plus-X 125 from F-4018,
   Double-X 5222 from H-1-5222). They are in spektrafilm's profile format, so spektrafilm
   renders them, printed on SpektraLab's Ilford Multigrade IV RC profile at filter grade 2
   (SpektraLab's own filter pack). Read from the checkout; the installed spektrafilm is
   not changed. Also Tri-X 400 (F-4017) and T-Max 100, 400 and P3200 (F-4016, F-4043), as
   "(datasheet)" versions next to the existing looks of those films.
4. Eastman Double-X 5222 printed on Eastman Fine Grain Release Positive 2302, by Spectral
   Film LUT (https://github.com/JanLohse/spectral_film_lut, MIT; both stocks digitised from
   Kodak's datasheets). SFL_PYTHON is a Python that has it installed (it needs newer
   packages than spektrafilm, so it usually lives in its own venv):
     pip install colour-science numba scipy opencv-python-headless imageio matplotlib networkx
     pip install --no-deps -e spectral_film_lut
   The negative gets 3 stops more exposure and the print light is set so 18% grey prints
   where the other films put it (spectral_film_lut's own default prints it near black).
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
SOURCES = ("spektrafilm", "picturefx", "spektralab", "spectral_film_lut")
CIN_BLACK = 10 ** ((95 - 685) * 0.002 / 0.6)

VISION3 = [  # profile, name, iso, grain, grain size, halation (as M-Film's CineStill 800T/400T, without the remjet glow)
    ("kodak_vision3_50d", "Kodak Vision3 50D", 50, 0.009, 0.8, 0.15),
    ("kodak_vision3_250d", "Kodak Vision3 250D", 250, 0.016, 1.05, 0.15),
    ("kodak_vision3_200t", "Kodak Vision3 200T", 200, 0.015, 1.0, 0.15),
    ("kodak_vision3_500t", "Kodak Vision3 500T", 500, 0.022, 1.25, 0.15),
]
PRINTS = [("kodak_2383", "2383"), ("kodak_2393", "2393")]

KODAK_PAPER, FUJI_PAPER = "kodak_portra_endura", "fujifilm_crystal_archive_typeii"
PAPERS = {"kodak_portra_endura": "Kodak Portra Endura", "fujifilm_crystal_archive_typeii": "Fujifilm Crystal Archive",
          "kodak_supra_endura": "Kodak Supra Endura", "kodak_endura_premier": "Kodak Endura Premier",
          "kodak_ektacolor_edge": "Kodak Ektacolor Edge"}
MORE = [  # profile, name, kind, iso, paper (None: the slide itself is scanned), grain, grain size, halation, ev
    ("kodak_ultramax_400", "Kodak Ultramax 400", "neg", 400, KODAK_PAPER, 0.02, 1.15, 0.3, 0.3),
    ("kodak_verita_200d", "Kodak Verita 200D", "neg", 200, KODAK_PAPER, 0.015, 1.0, 0.3, 0.3),
    ("fujifilm_c200", "Fujifilm C200", "neg", 200, FUJI_PAPER, 0.017, 1.1, 0.3, 0.3),
    ("fujifilm_xtra_400", "Fujifilm Superia X-TRA 400", "neg", 400, FUJI_PAPER, 0.02, 1.15, 0.3, 0.3),
    ("kodak_ektachrome_100", "Kodak Ektachrome 100", "slide", 100, None, 0.0105, 0.92, 0.15, 0.0),
    ("kodak_portra_800_push1", "Kodak Portra 800 pushed 1 stop", "neg", 1600, KODAK_PAPER, 0.033, 1.35, 0.3, 0.3),
    ("kodak_portra_800_push2", "Kodak Portra 800 pushed 2 stops", "neg", 3200, KODAK_PAPER, 0.04, 1.45, 0.3, 0.3),
]
# Darkroom prints: a film on another paper, or printed with the enlarger's filters moved off neutral
# (Kodak CC: less yellow filtration warms the print, more cools it) or with a pre-flash of the paper,
# which greys its highlights and softens them (given a little more exposure to keep the mid-tones).
DARKROOM_FILMS = [("kodak_portra_400", "Kodak Portra 400", 400, 0.014, 0.95),
                  ("kodak_ektar_100", "Kodak Ektar 100", 100, 0.009, 0.8),
                  ("kodak_gold_200", "Kodak Gold 200", 200, 0.016, 1.1)]
DARKROOM = [("warm", "warm print", {"y_filter_shift": -5}, 0.3),
            ("cool", "cool print", {"y_filter_shift": 5}, 0.3),
            ("soft", "soft print (pre-flashed)", {"preflash_exposure": 0.02}, 0.6)]
PAIRINGS = [("kodak_portra_400", "kodak_supra_endura"), ("kodak_portra_400", "fujifilm_crystal_archive_typeii"),
            ("kodak_ektar_100", "kodak_endura_premier"), ("kodak_gold_200", "kodak_ektacolor_edge")]
SPEKTRALAB_PAPER = "ilford_multigrade_iv_rc"
SPEKTRALAB_BW = [  # profile, key, name, iso, grain, grain size (as the other B&W films of that speed)
    ("kodak_plus_x_125", "spl-plus-x-125", "Kodak Plus-X 125", 125, 0.02, 1.0),
    ("kodak_double_x_5222", "spl-double-x-5222", "Eastman Double-X 5222", 250, 0.03, 1.2),
    ("kodak_tri_x_400", "spl-tri-x-400", "Kodak Tri-X 400 (datasheet)", 400, 0.036, 1.3),
    ("kodak_tmax_100", "spl-tmax-100", "Kodak T-Max 100 (datasheet)", 100, 0.015, 0.92),
    ("kodak_tmax_400", "spl-tmax-400", "Kodak T-Max 400 (datasheet)", 400, 0.024, 1.14),
    ("kodak_tmax_p3200", "spl-tmax-p3200", "Kodak T-Max P3200 (datasheet)", 3200, 0.0375, 1.47),
]

# Spectral Film LUT: negative, print, exposure compensation (stops), green printer light
SFL = [("KODAK_5222", "KODAK_2302", 3.0, -0.082, "sfl-double-x-2302", "Eastman Double-X 5222 → 2302 print", 250, 0.03, 1.2)]

PICTUREFX = [  # file, key, name, kind, iso, grain, grain size, halation
    ("PictureFX-Kodak-Aerochrome.cube", "pfx-aerochrome", "Kodak Aerochrome III (PictureFX)", "slide", 400, 0.02, 1.1, 0.15),
    ("CineStill-800-T-V2.0.cube", "pfx-cinestill800t-v2", "CineStill 800T v2 (PictureFX)", "cine", 800, 0.026, 1.4, 0.4),
]


def from_cineon(v):
    return (10 ** ((v * 1023 - 685) / 300) - CIN_BLACK) / (1 - CIN_BLACK)


def spektrafilm_table(film, prnt, enlarger=None, scan=False, settings=None):
    """33^3 x 3 bytes, red fastest, then green, then blue. enlarger: EnlargerParams to change
    (filter shifts in Kodak CC, preflash); scan: scan the film itself (slides), no print;
    settings: SettingsParams to change."""
    import colour
    from spektrafilm.runtime.params_builder import digest_params, init_params
    from spektrafilm.runtime.pipeline import SimulationPipeline
    p = init_params(film_profile=film, print_profile=prnt)
    p.debug.lut_mode = True                      # per pixel, no grain/halation/blur: the app adds its own
    p.io.input_color_space = p.io.output_color_space = "sRGB"
    p.io.input_cctf_decoding = p.io.output_cctf_encoding = False
    p.io.scan_film = scan
    for k, v in (enlarger or {}).items():
        setattr(p.enlarger, k, v)
    for k, v in (settings or {}).items():
        setattr(p.settings, k, v)
    pipe = SimulationPipeline(digest_params(p))
    c = from_cineon(np.arange(GRID) / (GRID - 1))
    b, g, r = np.meshgrid(c, c, c, indexing="ij")
    img = np.stack([r, g, b], -1).reshape(GRID * GRID, GRID, 3).astype(np.float32)
    out = np.clip(np.asarray(pipe.process(img)), 0, 1)
    enc = np.clip(colour.cctf_encoding(out, function="sRGB"), 0, 1)
    return (enc * 255 + 0.5).astype(np.uint8).tobytes()


def use_spektralab(checkout):
    """Let spektrafilm load SpektraLab's profiles and filter packs from the checkout too.
    Their metadata has a few descriptive keys this spektrafilm doesn't know: those are left
    out. Their B&W profiles have no spectral-upsampling window: render them without one."""
    import dataclasses
    from spektrafilm.profiles import io as pio
    from spektrafilm.runtime import params_builder as pb
    from spektrafilm.utils import io as uio
    res = Path(checkout) / "engine" / "resources_product"
    known = {k: {f.name for f in dataclasses.fields(c)} for k, c in (("metadata", pio.ProfileMetadata), ("info", pio.ProfileInfo))}
    stock_load = pio.load_profile

    def load(stock):
        f = res / "profiles" / f"{stock}.json"
        if not f.exists():
            return stock_load(stock)
        d = json.loads(f.read_text())
        for k in known:
            d[k] = {a: b for a, b in d[k].items() if a in known[k]}
        return pio.profile_from_dict(d)

    stock_filters = uio.read_neutral_print_filters

    def filters():
        d = stock_filters()
        for paper, v in json.loads((res / "neutral_print_filters.json").read_text()).items():
            for illuminant, films in v.items():
                d.setdefault(paper, {}).setdefault(illuminant, {}).update(films)
        return d

    pio.load_profile = pb.load_profile = load
    uio.read_neutral_print_filters = pb.read_neutral_print_filters = filters
    if hasattr(pb, "_get_neutral_print_filters") and hasattr(pb._get_neutral_print_filters, "cache_clear"):
        pb._get_neutral_print_filters.cache_clear()


def sfl_table(python, neg, prnt, exp_comp, green_light):
    """33^3 x 3 bytes from spectral_film_lut, run in its own Python, on the same grid."""
    code = f"""
import sys, numpy as np, spectral_film_lut as S
from spectral_film_lut.film_spectral import FilmSpectral
from spectral_film_lut.core.utils import film_conversion
G, black = {GRID}, {CIN_BLACK!r}
c = (10 ** ((np.arange(G) / (G - 1) * 1023 - 685) / 300) - black) / (1 - black)
b, g, r = np.meshgrid(c, c, c, indexing="ij")
neg, prn = FilmSpectral(S.{neg}), FilmSpectral(S.{prnt})
neg.set_color_checker(); prn.set_color_checker()
out = film_conversion(np.stack([r, g, b], -1).astype(np.float32), neg, prn, input_colorspace="sRGB",
                      output_gamut="Rec. 709", gamma_func="sRGB", exp_comp={exp_comp}, green_light={green_light})
out = np.clip(np.asarray(out), 0, 1)
out = np.repeat(out, 3, -1) if out.shape[-1] == 1 else out
sys.stdout.buffer.write((out * 255 + 0.5).astype(np.uint8).tobytes())
"""
    data = subprocess.run([str(python), "-c", code], check=True, capture_output=True).stdout
    assert len(data) == GRID ** 3 * 3, (neg, prnt)
    return data


def cube_table(path):
    js = ("import { parseCube, bake } from %s; import { readFileSync } from 'fs';"
          "process.stdout.write(Buffer.from(bake(parseCube(readFileSync(process.argv[1], 'utf8')))));"
          % json.dumps((ROOT / "js/customlut.js").as_uri()))
    data = subprocess.run(["node", "--input-type=module", "-e", js, str(path)], check=True, capture_output=True).stdout
    assert len(data) == GRID ** 3 * 3, path
    return data


def main():
    pfx = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    spl = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    sfl = Path(sys.argv[3]) if len(sys.argv) > 3 else None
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
    for film, name, kind, iso, paper, grain, size, hal, ev in MORE:
        print(name, flush=True)
        add(spektrafilm_table(film, paper or KODAK_PAPER, scan=paper is None), key=f"spk-{film}", name=name, iso=iso,
            kind=kind, source="spektrafilm", ev=ev, halation=hal, grain=grain, grain_size=size)
    films_by = {f: (n, iso, g, sz) for f, n, iso, g, sz in DARKROOM_FILMS}
    for film, name, iso, grain, size in DARKROOM_FILMS:
        for key, label, enl, ev in DARKROOM:
            print(name, label, flush=True)
            add(spektrafilm_table(film, KODAK_PAPER, enl), key=f"spk-{film}-{key}", name=f"{name} · {label}", iso=iso,
                kind="print", source="spektrafilm", ev=ev, halation=0.3, grain=grain, grain_size=size)
    for film, paper in PAIRINGS:
        name, iso, grain, size = films_by[film]
        print(name, paper, flush=True)
        add(spektrafilm_table(film, paper), key=f"spk-{film}-{paper}", name=f"{name} on {PAPERS[paper]}", iso=iso,
            kind="print", source="spektrafilm", ev=0.3, halation=0.3, grain=grain, grain_size=size)
    if pfx:
        for file, key, name, kind, iso, grain, size, hal in PICTUREFX:
            print(name, flush=True)
            add(cube_table(pfx / file), key=key, name=name, iso=iso, kind=kind, source="picturefx", ev=0.0,
                halation=hal, grain=grain, grain_size=size)

    if spl:
        use_spektralab(spl)
        for film, key, name, iso, grain, size in SPEKTRALAB_BW:
            print(name, flush=True)
            add(spektrafilm_table(film, SPEKTRALAB_PAPER, settings={"apply_hanatos2025_adaptation_window": False}),
                key=key, name=name, iso=iso, kind="bw", source="spektralab", ev=0.0, mono=True,
                halation=0.15, hal_thr=0.93, grain=grain, grain_size=size)
    if sfl:
        for neg, prnt, ec, gl, key, name, iso, grain, size in SFL:
            print(name, flush=True)
            add(sfl_table(sfl, neg, prnt, ec, gl), key=key, name=name, iso=iso, kind="bw cine",
                source="spectral_film_lut", ev=0.0, mono=True, halation=0.15, hal_thr=0.93, grain=grain, grain_size=size)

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
