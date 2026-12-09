#!/usr/bin/env python3
"""Turn the Lensfun lens database (CC BY-SA 3.0) into one compact JSON file.

    python3 tools/build_lensfun.py LENSFUN_REPO

LENSFUN_REPO is a checkout of https://github.com/lensfun/lensfun. Keeps the
cameras (for their crop factor, and their mount: a compact's mount names its built-in lens) and every rectilinear lens with its
distortion, chromatic aberration (TCA) and vignetting calibrations.
"""

import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "data" / "lensfun.json"


def text(el, tag):
    # prefer the untranslated name
    for t in el.findall(tag):
        if not t.get("lang"):
            return (t.text or "").strip()
    t = el.find(tag)
    return (t.text or "").strip() if t is not None else ""


def num(v, default=0.0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def main():
    db = Path(sys.argv[1]) / "data" / "db"
    cameras, lenses = [], []
    for path in sorted(db.glob("*.xml")):
        root = ET.parse(path).getroot()
        for c in root.findall("camera"):
            cameras.append([text(c, "maker"), text(c, "model"), num(text(c, "cropfactor"), 1.0), text(c, "mount")])
        for l in root.findall("lens"):
            kind = text(l, "type") or "rectilinear"
            if kind != "rectilinear":
                continue
            cal = l.find("calibration")
            if cal is None:
                continue
            aspect = text(l, "aspect-ratio")
            if ":" in aspect:
                a, b = aspect.split(":")
                aspect = num(a) / num(b, 1)
            else:
                aspect = num(aspect, 1.5)
            lens = dict(maker=text(l, "maker"), model=text(l, "model"),
                        mounts=[m.text.strip() for m in l.findall("mount") if m.text],
                        crop=num(text(l, "cropfactor"), 1.0), aspect=aspect)
            center = l.find("center")
            if center is not None:
                lens["center"] = [num(center.get("x")), num(center.get("y"))]
            dist, tca, vig = [], [], []
            for d in cal.findall("distortion"):
                m = d.get("model")
                k = {"poly3": [num(d.get("k1"))], "poly5": [num(d.get("k1")), num(d.get("k2"))],
                     "ptlens": [num(d.get("a")), num(d.get("b")), num(d.get("c"))]}.get(m)
                if k is not None:
                    dist.append([num(d.get("focal")), m, k])
            for t in cal.findall("tca"):
                m = t.get("model")
                if m == "linear":
                    tca.append([num(t.get("focal")), m, [num(t.get("kr"), 1), num(t.get("kb"), 1)]])
                elif m == "poly3":
                    tca.append([num(t.get("focal")), m, [num(t.get("vr"), 1), num(t.get("vb"), 1), num(t.get("cr")),
                                                         num(t.get("cb")), num(t.get("br")), num(t.get("bb"))]])
            for v in cal.findall("vignetting"):
                if v.get("model") == "pa":
                    vig.append([num(v.get("focal")), num(v.get("aperture")), num(v.get("distance"), 1000),
                                [num(v.get("k1")), num(v.get("k2")), num(v.get("k3"))]])
            if dist or tca or vig:
                lens.update(dist=dist, tca=tca, vig=vig)
                lenses.append(lens)
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(dict(cameras=cameras, lenses=lenses), separators=(",", ":")))
    print(f"{len(cameras)} cameras, {len(lenses)} lenses -> {OUT} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
