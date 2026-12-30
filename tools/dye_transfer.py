#!/usr/bin/env python3
"""A dye transfer print from a slide, step by step, as Kodak's process made one (v1.26.0, the owner picked mockup B).

    SFL_PYTHON tools/dye_transfer.py SLIDE_KEY CONTRAST MASK DMAX > table.bin

Run by build_extra_films.py in a Python that has spectral_film_lut installed (0.20.1). Writes the 33^3 table (red
fastest, then green, then blue; 3 bytes each) on the same grid over Cineon code as the other films.

  1. The scene on the slide: spectral_film_lut's measured film (KODACHROME_64), its own input step, layer densities.
  2. Three black-and-white separation negatives, the slide's light (a 3200 K lamp) through red, green and blue tricolour
     filters (Wratten 29, 61, 47B: their shapes approximated, no measured data here) on the sensitivity of Kodak 2238
     separation film (tools/kodak_2238.py, from Kodak's data sheet). Each separation's printing time is set by the
     slide's mid grey, as a printer balances on a grey.
  3. Masking, the printer's hand work: each separation's difference from the other two pushed by MASK (0 = straight).
  4. The matrices: CONTRAST (overall gamma of separation + matrix, soft toe and shoulder up to DMAX dye) sets how light
     each grey prints; each separation (red -> cyan, green -> magenta, blue -> yellow) goes through its own curve, made
     so every neutral grey of the scene prints neutral (grey balance, as the printer set it by hand).
  5. The print: spectral_film_lut's measured dye transfer dyes (KODAK_DYE_TRANSFER_KODACHROME, which its author marks
     experimental and doesn't export yet) on the paper's base, seen under D65; the slide's grey prints as an 18% grey.

spectral_film_lut 0.20.1 can't load "absolute" spectral densities (the dye transfer data); `_absolute` below fills
them in the way it does other lists (its own gaussian_extrapolation), before the rest of its own processing.
"""
import sys
from pathlib import Path

import colour
import numpy as np
import spectral_film_lut as S
from spectral_film_lut import film_spectral as FS
from spectral_film_lut.film_spectral import FilmSpectral

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kodak_2238  # noqa: E402

_process = FS.FilmSpectral._process_spectral_density


def _absolute(self, film_data):
    if self.density_measure == "absolute" and isinstance(self.spectral_density, list):
        self.spectral_density = np.stack([np.asarray(self.gaussian_extrapolation(x).values) for x in self.spectral_density]).T
    return _process(self, film_data)


FS.FilmSpectral._process_spectral_density = _absolute
from spectral_film_lut.data.reversal_print.kodak_dye_transfer_kodachrome import KODAK_DYE_TRANSFER_KODACHROME  # noqa: E402

GRID, CIN_BLACK = 33, 10 ** ((95 - 685) * 0.002 / 0.6)
SHAPE = colour.SpectralShape(380, 780, 10)


def table(slide_key, contrast, mask, dmax):
    wl = np.arange(380, 781, 10.0)
    slide = FilmSpectral(getattr(S, slide_key))
    dyes = FilmSpectral(KODAK_DYE_TRANSFER_KODACHROME)
    sd_slide, dmin_slide = slide.spectral_density, slide.d_min_sd           # (41, 3): cyan, magenta, yellow
    sd_dye, dmin_dye = dyes.spectral_density, dyes.d_min_sd
    pan = FilmSpectral(kodak_2238.KODAK_2238).sensitivity[:, 0]
    lamp = colour.sd_blackbody(3200, SHAPE).values
    edge = lambda c, w: 1 / (1 + np.exp(-(wl - c) / w))
    band = lambda c, w: np.exp(-0.5 * ((wl - c) / w) ** 2)
    filters = np.stack([edge(612, 8), band(530, 22), band(440, 20)], -1)     # W29 red, W61 green, W47B blue
    response = (lamp * pan)[:, None] * filters

    def separations(d):                                                     # slide layer densities -> log exposure of each separation
        return np.log10(np.maximum((10 ** -(d @ sd_slide.T + dmin_slide)) @ response, 1e-12))

    grey = separations(slide.get_d_ref()[None])[0]
    view = colour.MSDS_CMFS["CIE 1931 2 Degree Standard Observer"].copy().align(SHAPE).values \
        * colour.SDS_ILLUMINANTS["D65"].copy().align(SHAPE).values[:, None]
    white = (10 ** -dmin_dye) @ view
    XYZ = lambda a: (10 ** -(a @ sd_dye.T + dmin_dye)) @ view / white[1]
    a0, target = np.full(3, 0.5), white / white[1] * 0.18                   # the dye amounts of a neutral 18% grey
    for _ in range(60):
        J = np.stack([(XYZ(a0 + e * 1e-4) - XYZ(a0)) / 1e-4 for e in np.eye(3)], -1)
        a0 = a0 - np.linalg.solve(J, XYZ(a0) - target)
    def soft(x, lo, hi, k=0.12):
        x = lo + k * np.logaddexp(0, (x - lo) / k)
        return hi - k * np.logaddexp(0, (hi - x) / k)

    # grey balance, as a printer balances greys across the scale: for neutral greys of the scene, the dye amounts that
    # print them neutral at the lightness the matrices give (contrast on the separations' mean); each separation then
    # maps through its own curve, so every grey prints grey
    v = 0.18 * 2.0 ** np.linspace(-9, 7, 161)
    Lg = separations(slide.input_transform(colour.RGB_to_XYZ(np.repeat(v[:, None], 3, 1), "sRGB", apply_cctf_decoding=False))) - grey
    lightness = np.array([XYZ(soft(a0 - contrast * l.mean() * np.ones(3), 0.0, dmax))[1] for l in Lg])
    white_n, a, neutral = white / white[1], a0.copy(), np.zeros((len(v), 3))
    order = np.argsort(np.abs(np.log(v / 0.18)))                         # from mid grey outwards, each from its neighbour
    for i in order:
        near = order[: list(order).index(i)]
        a = neutral[near[np.argmin(np.abs(near - i))]].copy() if len(near) else a0.copy()
        for _ in range(40):
            J = np.stack([(XYZ(a + e * 1e-4) - XYZ(a)) / 1e-4 for e in np.eye(3)], -1)
            a = np.clip(a - np.linalg.solve(J, XYZ(a) - white_n * lightness[i]), 0.0, 4.0)
        neutral[i] = a
    M = np.eye(3) + mask * (np.eye(3) - np.ones((3, 3)) / 3)

    def dye(L):                                                          # separations' log exposures -> dye amounts
        L = L @ M.T
        return np.stack([np.interp(L[:, k], Lg[:, k], neutral[:, k]) for k in range(3)], -1)

    c = (10 ** ((np.arange(GRID) / (GRID - 1) * 1023 - 685) / 300) - CIN_BLACK) / (1 - CIN_BLACK)
    b, g, r = np.meshgrid(c, c, c, indexing="ij")
    lin = np.stack([r, g, b], -1).reshape(-1, 3)                            # linear sRGB at the grid's Cineon codes
    d = slide.input_transform(colour.RGB_to_XYZ(lin, "sRGB", apply_cctf_decoding=False))
    amount = dye(separations(d) - grey)
    out = np.clip(colour.XYZ_to_RGB(XYZ(amount), "sRGB", apply_cctf_encoding=False), 0, 1)
    out = np.where(out <= 0.0031308, out * 12.92, 1.055 * out ** (1 / 2.4) - 0.055)
    return (out * 255 + 0.5).astype(np.uint8).tobytes()


if __name__ == "__main__":
    key, contrast, mask, dmax = sys.argv[1], *map(float, sys.argv[2:5])
    sys.stdout.buffer.write(table(key, contrast, mask, dmax))
