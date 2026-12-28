"""Camera names as written on the body, for the codes cameras put in their files (v1.24.3).

    python3 tools/build_cameranames.py LENSFUN_REPO

LENSFUN_REPO is a checkout of https://github.com/lensfun/lensfun. Each <camera> there has the file's code as
<model> and often the marketed name as <model lang="en"> ("ILCE-7M2" -> "Alpha 7 II"). Writes js/cameranames.js:
"maker|code" (lower case, the maker's first word) -> name, only where the name says more than the code with the
maker taken off. Sony's "Alpha 7 II" is written "A7 II", as the owner and Sony's own short names do.
Data: Lensfun, CC BY-SA 3.0.
"""
import glob, json, re, sys
import xml.etree.ElementTree as ET
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "js" / "cameranames.js"
# Lensfun lacks these, or names them in a way that doesn't read as the body's name
EXTRA = {"fujifilm|x-hf1": "X half"}
SKIP_MAKERS = {"hasselblad", "aee"}          # drone cameras under another brand's name; a generic entry

def first(s): return re.split(r"[\s,]+", s.strip().lower())[0]
def bare(model, maker):
    m = model.strip()
    return m[len(maker):].strip() if m.lower().startswith(maker) else m

names, clash = {}, set()
for f in sorted(glob.glob(str(Path(sys.argv[1]) / "data" / "db" / "*.xml"))):
    for cam in ET.parse(f).getroot().iter("camera"):
        maker = first(cam.find("maker").text)
        if maker in SKIP_MAKERS: continue
        base = [m.text for m in cam.findall("model") if not m.get("lang")]
        en = [m.text for m in cam.findall("model") if m.get("lang") == "en"]
        if not base or not en or "," in base[0]: continue
        code, name = bare(base[0], maker), bare(en[0], maker)
        if maker == "sony": name = re.sub(r"^Alpha (?=\d)", "A", name)
        if re.sub(r"[^a-z0-9]", "", name.lower()) == re.sub(r"[^a-z0-9]", "", code.lower()): continue
        if code.lower().endswith(" " + name.lower()): continue   # "Digital IXUS 30" -> "IXUS 30": the code is the name
        key = f"{maker}|{code.lower()}"
        if key in names and names[key] != name: clash.add(key)
        names[key] = name
for k in clash: del names[k]
names.update(EXTRA)
OUT.write_text("// Camera names as on the body, for the codes in their files (built by tools/build_cameranames.py from\n"
               "// Lensfun, CC BY-SA 3.0). Key: the maker's first word and the code, lower case.\n"
               "export const CAMERA_NAMES = " + json.dumps(dict(sorted(names.items())), ensure_ascii=False, indent=0) + ";\n")
print(len(names), "names;", len(clash), "codes with two names left out")
