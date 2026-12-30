#!/usr/bin/env python3
"""Add the films that build_films.py doesn't make to data/films.png and data/films.json.

    python3 tools/build_extra_films.py PICTUREFX_DIR SPEKTRALAB_DIR SFL_PYTHON EMULSIONPRESETS_DIR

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
   the only looks of those films (since v1.21.1; v1.21.2 dropped the "(datasheet)" from their names).
4. Kodak Double-X 5222 printed on Eastman Fine Grain Release Positive 2302, by Spectral
   Film LUT (https://github.com/JanLohse/spectral_film_lut, MIT; both stocks digitised from
   Kodak's datasheets). SFL_PYTHON is a Python that has it installed (it needs newer
   packages than spektrafilm, so it usually lives in its own venv):
     pip install colour-science numba scipy opencv-python-headless imageio matplotlib networkx
     pip install --no-deps -e spectral_film_lut
   The negative gets 3 stops more exposure and the print light is set so 18% grey prints
   where the other films put it (spectral_film_lut's own default prints it near black).
   Also a dye transfer print from a Kodachrome 64 slide (v1.26.0, the owner picked mockup B: colour pushed): the
   process modelled step by step by tools/dye_transfer.py (separations, masking, matrices) with spectral_film_lut's
   measured Kodachrome 64 and dye transfer dyes; run in SFL_PYTHON. Rebuild it alone with --only=sfl-kodachrome-64-dye-transfer.
5. Approximate looks from Lightroom presets in EmulsionPresets
   (https://github.com/peva3/EmulsionPresets, MIT): hand-set slider recipes, not measured
   film. Each .xmp's black-and-white mix and Contrast/Highlights/Shadows/Whites/Blacks are
   applied with Filmlab's own formulas (js/shaders.js: the colour mixer's eight bands, which
   are Lightroom's, and the tone sliders without their local part), Lightroom's -100..100
   taken as Filmlab's -1..1. Lightroom's own maths is not published, so these are Filmlab's
   reading of the same numbers (named like the other films since v1.21.2, no "(approximate)").
"""

import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

GRID = 33
ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SOURCES = ("spektrafilm", "picturefx", "spektralab", "spectral_film_lut", "emulsionpresets")

# One look per film (the owner, December 2026: "if we have films with same name keep the one that is the most correct
# to the actual film"). Dropped look -> the one kept. Modelled from the maker's datasheet beats a hand-made table;
# between two unmeasured tables, the one nearer a measured model of the same or the next stock.
PREFER = {
    "trix400": "spl-tri-x-400", "gmic-bw-kodak-tri-x-400": "spl-tri-x-400",            # datasheet (F-4017)
    "gmic-negative-new-kodak-tri-x-400-alt": "spl-tri-x-400",
    "tmax100": "spl-tmax-100", "tmax400": "spl-tmax-400",                                # datasheet (F-4016, F-4043)
    "tmax3200": "spl-tmax-p3200", "gmic-negative-new-kodak-tmax-3200": "spl-tmax-p3200",
    "gmic-negative-new-kodak-tmax-3200-alt": "spl-tmax-p3200",
    "gmic-negative-new-kodak-portra-400": "portra400",                                   # spektrafilm (datasheet)
    "gmic-negative-color-kodak-ektar-100": "ektar100",
    "gmic-colorslide-kodak-kodachrome-64-generic": "kodachrome64",
    "gmic-negative-old-fuji-superia-400": "superia400",      # M-Film's is nearer spektrafilm's X-TRA 400 (25 vs 36)
    "velvia50": "gmic-colorslide-fuji-velvia-50",            # G'MIC's is nearer spektrafilm's Velvia 100 (25 vs 45)
    "hp5": "gmic-negative-new-ilford-hp-5",                  # M-Film's darkens blue like a yellow filter; G'MIC's is
                                                             # panchromatic and nearer the Tri-X / T-Max 400 datasheets
    "gmic-colorslide-fuji-fp-100c": "gmic-instant-pro-fuji-fp-100c",      # the lifted, cool blacks of the print;
    "gmic-instant-pro-fuji-fp-100c-alt": "gmic-instant-pro-fuji-fp-100c",  # these two were nearly the same table
    # v1.21.2, found by the naming pass
    "gmic-colorslide-kodak-ektachrome-100-vs-generic": "e100vs",   # nearer spektrafilm's Ektachrome 100 (25 vs 33)
    "cinestill800t": "pfx-cinestill800t-v2",   # a near tie: 25.3 vs 25.8 from Vision3 500T -> 2383, 26.3 vs 28.8 -> 2393
    # v1.21.3: a hand-made table (Pat David's, via M-Film): bright, orange reds and blue whites, far from Kodachrome
    "kodachrome25": "spk-kodak_kodachrome_25",   # made from Kodak's E-55: 5.3 from the 64 (the old one: 26.5)
    # v1.21.5: Fujicolor Superia 400 was renamed Superia X-TRA 400 by Fujifilm: one film, keep the measured one
    "superia400": "spk-fujifilm_xtra_400",
}
# One way of naming (the owner: "remove approximate and data sheet, we should have standard naming convention"): maker,
# the product as the maker writes it, its speed; no note of where the look came from.
# every look starts with its maker (the owner, v1.22.3), as "Kodak Gold 200"
MAKER = re.compile(r"^(Agfa|CineStill|Fujifilm|Ilford|Kodak|Lomography|Polaroid|Rollei) ")
RENAME = {"gmic-negative-new-ilford-hp-5": "Ilford HP5 Plus 400", "superia400": "Fujifilm Superia 400",
          "xtra800": "Fujifilm Superia X-TRA 800", "panf50": "Ilford Pan F Plus 50", "fp4": "Ilford FP4 Plus 125",
          "xp2": "Ilford XP2 Super 400",
          # the same as the names in the lists below, for looks kept from an earlier build (--only)
          # v1.22.3 (the owner): every look is "maker, the film's usual short name": Eastman is Kodak's cine brand
          "spl-double-x-5222": "Kodak Double-X 5222", "sfl-double-x-2302": "Kodak Double-X 5222 · 2302 print",
          "sfl-kodak-2238": "Kodak 2238",
          "spl-tri-x-400": "Kodak Tri-X 400", "spl-tmax-100": "Kodak T-MAX 100", "spl-tmax-400": "Kodak T-MAX 400",
          "spl-tmax-p3200": "Kodak T-MAX P3200", "ep-panatomic-x": "Kodak Panatomic-X 32",
          "ep-verichrome-pan": "Kodak Verichrome Pan 125", "ep-technical-pan": "Kodak Technical Pan 25",
          "ep-recording-2475": "Kodak Recording Film 2475", "pfx-aerochrome": "Kodak Aerochrome III",
          "pfx-cinestill800t-v2": "CineStill 800T",
          # v1.21.5: the makers' own spellings
          "gmic-negative-new-kodak-portra-800-hc": "Kodak Portra 800HC",          # as Kodak wrote 160NC, 400VC
          "elite100xpro": "Kodak Elite Chrome 100 X-Pro", "spk-kodak_ektachrome_100": "Kodak Ektachrome E100",
          # the Fujifilm cameras' own names for their film simulations (as on the camera's menu)
          **{"gmic-fujixtransiii-fuji-xtrans-iii-" + k: "Fujifilm " + v for k, v in {
              "provia": "PROVIA/Standard", "velvia": "Velvia/Vivid", "astia": "ASTIA/Soft",
              "classic-chrome": "Classic Chrome", "pro-neg-hi": "PRO Neg. Hi", "pro-neg-std": "PRO Neg. Std",
              "acros": "ACROS", "acros-ye": "ACROS+Ye Filter", "acros-r": "ACROS+R Filter", "acros-g": "ACROS+G Filter",
              "mono": "Monochrome", "mono-ye": "Monochrome+Ye Filter", "mono-r": "Monochrome+R Filter",
              "mono-g": "Monochrome+G Filter", "sepia": "Sepia"}.items()}}
# v1.21.5: speeds the looks had none for (the makers' ratings; Polaroid's data sheets, Impossible's boxes)
ISO = {"gmic-negative-new-ilford-hp-5": 400}
for k, v in {"fuji-fp-100c": 100, "fuji-fp-3000b": 3000, "polaroid-664": 100, "polaroid-665": 80, "polaroid-667": 3000,
             "polaroid-669": 80, "polaroid-672": 3000, "polaroid-690": 100, "polaroid-polachrome": 40,
             "polaroid-px-100uv": 100, "polaroid-px-680": 640, "polaroid-px-70": 125, "polaroid-time-zero": 150}.items():
    ISO[k] = v          # by part of the key: every variant (Cool, Negative, HC…) of that film


def iso_for(key):
    return next((v for k, v in ISO.items() if k == key or ("-" + k) in key), None)
KIND = {"spl-double-x-5222": "cine"}   # motion picture films under Cinema; a look is in one group only (the owner)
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
    ("kodak_ektachrome_100", "Kodak Ektachrome E100", "slide", 100, None, 0.0105, 0.92, 0.15, 0.0),
    # made here from the Kodachrome 64 profile and Kodak's E-55 (tools/kodachrome_25.py); grain: E-55's rms 9 vs 10 for the 64
    ("kodak_kodachrome_25", "Kodak Kodachrome 25", "slide", 25, None, 0.0075, 0.8, 0.15, 0.0),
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
    ("kodak_double_x_5222", "spl-double-x-5222", "Kodak Double-X 5222", 250, 0.03, 1.2),
    ("kodak_tri_x_400", "spl-tri-x-400", "Kodak Tri-X 400", 400, 0.036, 1.3),
    ("kodak_tmax_100", "spl-tmax-100", "Kodak T-MAX 100", 100, 0.015, 0.92),
    ("kodak_tmax_400", "spl-tmax-400", "Kodak T-MAX 400", 400, 0.024, 1.14),
    ("kodak_tmax_p3200", "spl-tmax-p3200", "Kodak T-MAX P3200", 3200, 0.0375, 1.47),
]

# Spectral Film LUT: negative, print, exposure compensation (stops), green printer light
# negative, print (None: the negative scanned and inverted), exposure, print light (scanned: the scan's gamma), key, name,
# iso, grain, size, kind. 2238 (v1.22.1, the owner picked C of four): +2.2 stops and a gamma 1.3 scan, near the owner's
# own 2238 scans (skies keep detail, ~1% clipped). It was +0.3 at gamma 2.2: 18% grey at 21, shadows black.
SFL = [("KODAK_5222", "KODAK_2302", 3.0, -0.082, "sfl-double-x-2302", "Kodak Double-X 5222 · 2302 print", 250, 0.03, 1.2, "cine"),
       ("KODAK_2238", None, 2.2, 1.3, "sfl-kodak-2238", "Kodak 2238", 25, 0.01, 0.8, "cine")]
# Dye transfer prints (tools/dye_transfer.py): slide, contrast, masking, deepest dye amount, key, name, iso, grain, size.
# Mockup B (v1.26.0): contrast 1.0, masking 0.35; grain as Filmlab's Kodachrome 64 (the slide's, printed at contact size)
DYE_TRANSFER = [("KODACHROME_64", 1.0, 0.35, 2.4, "sfl-kodachrome-64-dye-transfer", "Kodak Kodachrome 64 · dye transfer print",
                 64, 0.0083, 0.84)]

RECIPES = [  # EmulsionPresets file (Presets/Black-White/), key, name, iso
    ("Kodak Panatomic-X 32.xmp", "ep-panatomic-x", "Kodak Panatomic-X 32", 32),
    ("Kodak Verichrome Pan.xmp", "ep-verichrome-pan", "Kodak Verichrome Pan 125", 125),
    ("Kodak Technical Pan.xmp", "ep-technical-pan", "Kodak Technical Pan 25", 25),
    ("Kodak Recording Film 2475.xmp", "ep-recording-2475", "Kodak Recording Film 2475", 1000),
]
LR_BANDS = ["Red", "Orange", "Yellow", "Green", "Aqua", "Blue", "Purple", "Magenta"]
OK_BAND = np.array([25.0, 55.0, 100.0, 140.0, 195.0, 255.0, 295.0, 335.0])   # js/shaders.js BAND

PICTUREFX = [  # file, key, name, kind, iso, grain, grain size, halation
    ("PictureFX-Kodak-Aerochrome.cube", "pfx-aerochrome", "Kodak Aerochrome III", "slide", 400, 0.02, 1.1, 0.15),
    ("CineStill-800-T-V2.0.cube", "pfx-cinestill800t-v2", "CineStill 800T", "cine", 800, 0.026, 1.4, 0.4),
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


def use_own_profiles():
    """Let spektrafilm load the profiles made here: Kodachrome 25 (tools/kodachrome_25.py)."""
    import spektrafilm
    from spektrafilm.profiles import io as pio
    from spektrafilm.runtime import params_builder as pb
    sys.path.insert(0, str(ROOT / "tools"))
    import kodachrome_25
    k64 = json.loads((Path(spektrafilm.__file__).parent / "data" / "profiles" / "kodak_kodachrome_64.json").read_text())
    own = {"kodak_kodachrome_25": kodachrome_25.make(k64)[0]}
    stock_load = pio.load_profile

    def load(stock):
        return pio.profile_from_dict(json.loads(json.dumps(own[stock]))) if stock in own else stock_load(stock)

    pio.load_profile = pb.load_profile = load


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
    """33^3 x 3 bytes from spectral_film_lut, run in its own Python, on the same grid.
    Stocks it lacks come from tools/ (kodak_2238.py). prnt None: the negative scanned and inverted."""
    code = f"""
import sys, numpy as np, spectral_film_lut as S
sys.path.insert(0, {str(ROOT / "tools")!r})
import kodak_2238
for k in dir(kodak_2238):
    if k.startswith("KODAK_"): setattr(S, k, getattr(kodak_2238, k))
from spectral_film_lut.film_spectral import FilmSpectral
from spectral_film_lut.core.utils import film_conversion
G, black = {GRID}, {CIN_BLACK!r}
c = (10 ** ((np.arange(G) / (G - 1) * 1023 - 685) / 300) - black) / (1 - black)
b, g, r = np.meshgrid(c, c, c, indexing="ij")
neg = FilmSpectral(S.{neg}); neg.set_color_checker()
rgb = np.stack([r, g, b], -1).astype(np.float32)
{f'prn = FilmSpectral(S.{prnt}); prn.set_color_checker()' if prnt else 'prn = None'}
out = film_conversion(rgb, neg, prn, input_colorspace="sRGB", output_gamut="Rec. 709", gamma_func="sRGB",
                      exp_comp={exp_comp}, **({dict(green_light=green_light) if prnt else dict(inversion=True, inversion_gamma=green_light)!r}))
out = np.clip(np.asarray(out), 0, 1)
out = np.repeat(out, 3, -1) if out.shape[-1] == 1 else out
sys.stdout.buffer.write((out * 255 + 0.5).astype(np.uint8).tobytes())
"""
    data = subprocess.run([str(python), "-c", code], check=True, capture_output=True).stdout
    assert len(data) == GRID ** 3 * 3, (neg, prnt)
    return data


def read_xmp(path):
    import re
    return {k: float(v) for k, v in re.findall(r'crs:(\w+)="([+-]?[\d.]+)"', path.read_text())}


def recipe_table(xmp):
    """A Lightroom B&W preset as a table, with Filmlab's mixer and tone formulas (js/shaders.js)."""
    lin = from_cineon(np.arange(GRID) / (GRID - 1))
    b, g, r = np.meshgrid(lin, lin, lin, indexing="ij")
    c = np.stack([r, g, b], -1).reshape(-1, 3)
    # mixer(): Oklab, the eight bands' luminance (adj.z), smoothstep between band centres
    m1 = np.array([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566],
                   [0.0883024619, 0.2817188376, 0.6299787005]])
    m2 = np.array([[0.2104542553, 0.7936177850, -0.0040720468], [1.9779984951, -2.4285922050, 0.4505937099],
                   [0.0259040371, 0.7827717662, -0.8086757660]])
    m3 = np.array([[1, 0.3963377774, 0.2158037573], [1, -0.1055613458, -0.0638541728], [1, -0.0894841775, -1.2914855480]])
    m4 = np.array([[4.0767416621, -3.3077115913, 0.2309699292], [-1.2684380046, 2.6097574011, -0.3413193965],
                   [-0.0044196086, -0.7034186147, 1.7076549330]])
    o = np.cbrt(c @ m1.T) @ m2.T
    C = np.hypot(o[:, 1], o[:, 2])
    h = np.degrees(np.arctan2(o[:, 2], o[:, 1])) % 360
    lum = np.array([xmp.get("GrayMixer" + n, 0) / 100 for n in LR_BANDS])
    j = (np.searchsorted(OK_BAND, h, side="right") - 1) % 8
    k = (j + 1) % 8
    a, bb = OK_BAND[j], OK_BAND[k] + np.where(OK_BAND[k] <= OK_BAND[j], 360, 0)
    hh = np.where(h < a, h + 360, h)
    t = np.clip((hh - a) / (bb - a), 0, 1)
    t = t * t * (3 - 2 * t)
    adj = lum[j] + (lum[k] - lum[j]) * t
    e = np.clip((C - 0.01) / 0.07, 0, 1)
    w = e * e * (3 - 2 * e)
    o[:, 0] *= 1 + adj * 0.3 * w
    c = np.maximum(((o @ m3.T) ** 3) @ m4.T, 0)
    # black and white: luma()
    L = np.maximum(c @ np.array([0.2126729, 0.7151522, 0.0721750]), 1 / 65536)
    # tone: stops around mid grey, as the shader, with only the pixel's own level
    sm = lambda e0, e1, x: (lambda u: u * u * (3 - 2 * u))(np.clip((x - e0) / (e1 - e0), 0, 1))
    v = lambda key: xmp.get(key + "2012", 0) / 100
    st = np.log2(L / 0.18)
    s2 = st + v("Shadows") * 1.6 * (1 - sm(-6, -0.5, st)) + v("Highlights") * 1.6 * sm(-1, 2.5, st)
    s2 = s2 + v("Contrast") * 1.8 * np.tanh(s2 / 3)
    s2 += v("Whites") * 1.0 * sm(-0.5, 3, s2)
    s2 += v("Blacks") * 1.5 * (1 - sm(-7.5, -2.5, s2))
    y = np.clip(L * 2.0 ** (s2 - st), 0, 1)
    y = np.where(y <= 0.0031308, 12.92 * y, 1.055 * y ** (1 / 2.4) - 0.055)   # srgbEnc
    return (np.repeat(y[:, None], 3, 1) * 255 + 0.5).astype(np.uint8).tobytes()


def cube_table(path):
    js = ("import { parseCube, bake } from %s; import { readFileSync } from 'fs';"
          "process.stdout.write(Buffer.from(bake(parseCube(readFileSync(process.argv[1], 'utf8')))));"
          % json.dumps((ROOT / "js/customlut.js").as_uri()))
    data = subprocess.run(["node", "--input-type=module", "-e", js, str(path)], check=True, capture_output=True).stdout
    assert len(data) == GRID ** 3 * 3, path
    return data


def main():
    # --only=SOURCE: rebuild only that source's films, keeping every other film as it is
    only = [a.split("=", 1)[1] for a in sys.argv[1:] if a.startswith("--only=")]
    args = [a for a in sys.argv[1:] if not a.startswith("--only=")]
    replace = set(only) if only else set(SOURCES)
    arg = lambda i, src: Path(args[i]) if len(args) > i and args[i] != "-" and src in replace else None
    pfx, spl, sfl, emu = arg(0, "picturefx"), arg(1, "spektralab"), arg(2, "spectral_film_lut"), arg(3, "emulsionpresets")
    meta = json.loads((DATA / "films.json").read_text())
    cols = meta["cols"]
    atlas = np.asarray(Image.open(DATA / "films.png").convert("RGB"))

    def old_table(i):   # atlas block [g][b][r] -> bytes [b][g][r]
        x0, y0 = (i % cols) * GRID * GRID, (i // cols) * GRID
        return atlas[y0:y0 + GRID, x0:x0 + GRID * GRID].reshape(GRID, GRID, GRID, 3).transpose(1, 0, 2, 3).tobytes()

    films, blocks = [], []
    same = meta.setdefault("same", {})     # a look dropped as a copy -> the look with the same table (old edits use it)
    for f in meta["films"]:
        if f["key"] in PREFER:
            same[f["key"]] = PREFER[f["key"]]
            print("one look per film:", f["name"], "->", PREFER[f["key"]], "(dropped)")
            continue
        f["name"] = RENAME.get(f["key"], f["name"])
        if f["source"] not in replace and f["key"] not in replace:
            t = old_table(f["index"])
            twin = next((g for g, u in zip(films, blocks) if u == t), None)
            if twin:                         # the same table twice (G'MIC files some under two names): keep the first
                print("same table:", f["name"], "=", twin["name"], "(dropped)")
                same[f["key"]] = twin["key"]
                continue
            blocks.append(t)
            f["index"] = len(films)
            films.append(f)

    def add(table, **m):
        m.setdefault("mono", False)
        m.setdefault("hal_thr", 0.95)
        m.setdefault("hal_tint", [1.0, 0.28, 0.06])
        m["index"] = len(films)
        films.append(m)
        blocks.append(table)

    want = lambda src: src in replace or any(k.startswith("spk-") for k in replace) and src == "spektrafilm"
    go = lambda key, src: src in replace or key in replace      # --only=KEY rebuilds just that look
    if want("spektrafilm"):
        use_own_profiles()
    for film, name, iso, grain, size, hal in (VISION3 if want("spektrafilm") else []):
        for prnt, pname in PRINTS:
            if not go(f"spk-{film}-{prnt}", "spektrafilm"):
                continue
            print(name, pname, flush=True)
            add(spektrafilm_table(film, prnt), key=f"spk-{film}-{prnt}", name=f"{name} · {pname} print", iso=iso,
                kind="cine", source="spektrafilm", ev=0.3, halation=hal, grain=grain, grain_size=size)
    for film, name, kind, iso, paper, grain, size, hal, ev in (MORE if want("spektrafilm") else []):
        if not go(f"spk-{film}", "spektrafilm"):
            continue
        print(name, flush=True)
        add(spektrafilm_table(film, paper or KODAK_PAPER, scan=paper is None), key=f"spk-{film}", name=name, iso=iso,
            kind=kind, source="spektrafilm", ev=ev, halation=hal, grain=grain, grain_size=size)
    films_by = {f: (n, iso, g, sz) for f, n, iso, g, sz in DARKROOM_FILMS}
    for film, name, iso, grain, size in (DARKROOM_FILMS if want("spektrafilm") else []):
        for key, label, enl, ev in DARKROOM:
            if not go(f"spk-{film}-{key}", "spektrafilm"):
                continue
            print(name, label, flush=True)
            add(spektrafilm_table(film, KODAK_PAPER, enl), key=f"spk-{film}-{key}", name=f"{name} · {label}", iso=iso,
                kind="print", source="spektrafilm", ev=ev, halation=0.3, grain=grain, grain_size=size)
    for film, paper in (PAIRINGS if want("spektrafilm") else []):
        if not go(f"spk-{film}-{paper}", "spektrafilm"):
            continue
        name, iso, grain, size = films_by[film]
        print(name, paper, flush=True)
        add(spektrafilm_table(film, paper), key=f"spk-{film}-{paper}", name=f"{name} · {PAPERS[paper]} print", iso=iso,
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
        for neg, prnt, ec, gl, key, name, iso, grain, size, kind in SFL:
            print(name, flush=True)
            add(sfl_table(sfl, neg, prnt, ec, gl), key=key, name=name, iso=iso, kind=kind,
                source="spectral_film_lut", ev=0.0, mono=True, halation=0.15, hal_thr=0.93, grain=grain, grain_size=size)
    sflpy = Path(args[2]) if len(args) > 2 and args[2] != "-" else None
    for slide, contrast, mask, dmax, key, name, iso, grain, size in (DYE_TRANSFER if sflpy else []):
        if not go(key, "spectral_film_lut"):
            continue
        print(name, flush=True)
        table = subprocess.run([str(sflpy), str(ROOT / "tools" / "dye_transfer.py"), slide, str(contrast), str(mask), str(dmax)],
                               check=True, capture_output=True).stdout
        assert len(table) == GRID ** 3 * 3, name
        add(table, key=key, name=name, iso=iso, kind="print", source="spectral_film_lut", ev=0.0, halation=0.15,
            hal_thr=0.93, grain=grain, grain_size=size)
    if emu:
        for file, key, name, iso in RECIPES:
            print(name, flush=True)
            xmp = read_xmp(emu / "Presets" / "Black-White" / file)
            # Lightroom grain amount 0..100 and size 0..100, onto the range of the app's other B&W films
            add(recipe_table(xmp), key=key, name=name, iso=iso, kind="bw", source="emulsionpresets", ev=0.0, mono=True,
                halation=0.15, hal_thr=0.93, grain=round(0.008 + xmp.get("GrainAmount", 0) * 0.0006, 4),
                grain_size=round(0.75 + xmp.get("GrainSize", 25) * 0.015, 3))

    n = len(blocks)
    rows = -(-n // cols)
    out = np.zeros((GRID * rows, GRID * GRID * cols, 3), np.uint8)
    for i, t in enumerate(blocks):
        x0, y0 = (i % cols) * GRID * GRID, (i // cols) * GRID
        out[y0:y0 + GRID, x0:x0 + GRID * GRID] = np.frombuffer(t, np.uint8).reshape(GRID, GRID, GRID, 3).transpose(1, 0, 2, 3).reshape(GRID, GRID * GRID, 3)
    Image.fromarray(out).save(DATA / "films.png", optimize=True)
    try:   # oxipng with zopfli: the same pixels, 11% smaller (pip install pyoxipng; takes minutes)
        import oxipng
        oxipng.optimize(DATA / "films.png", level=6, strip=oxipng.StripChunks.safe(), deflate=oxipng.Deflaters.zopfli(15))
    except ImportError:
        print("(pip install pyoxipng to make films.png 11% smaller)")
    for f in films:
        f["name"] = RENAME.get(f["key"], f["name"])
        assert MAKER.match(f["name"]), f"a look's name must start with its maker: {f['name']}"
        f["kind"] = KIND.get(f["key"], f["kind"])
        f["iso"] = f.get("iso") or iso_for(f["key"])
        if f["source"] in ("spektrafilm", "spectral_film_lut"):   # one way of naming prints (v1.21.5): "film · paper print"
            f["name"] = f["name"].replace(" → ", " · ")
            if " on " in f["name"] and f["kind"] == "print":
                f["name"] = f["name"].replace(" on ", " · ", 1) + " print"
    keys = {f["key"] for f in films}
    for k, to in list(same.items()):         # an old key whose look was dropped later: on to the one kept
        while to not in keys and to in same: to = same[to]
        same[k] = to
    assert all(to in keys for to in same.values()), same
    meta["films"] = films
    (DATA / "films.json").write_text(json.dumps(meta, indent=1))
    print(f"{n} films -> {DATA / 'films.png'} ({(DATA / 'films.png').stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
