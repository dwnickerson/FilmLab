# Filmlab: notes for Claude

A browser photo editor (RAW, JPEG, TIFF) with 153 film looks, installable as a PWA. Everything runs on the
device; nothing is uploaded. No build step: plain ES modules served as static files.

- Live: https://dwnickerson.github.io/FilmLab/ (GitHub Pages from `main`)
- Repo: dwnickerson/FilmLab, branch `main`
- What it does: README.md. Accuracy and performance checks: AUDIT.md.

## Rules from the owner (always follow)

1. **Don't write what you can borrow.** If an open-source project or library already does it, use it, vendor it
   (`vendor/`) or port the method, and credit it in the README's table. Write new code only when there is none.
2. **Never rewrite git history.** No force-push, rebase of pushed commits, amend of pushed commits or reset of `main`.
3. **No GPS in exports.** Exported files keep camera, lens, exposure and date EXIF, never location.
4. **Show mockups before building anything visual**, and ask about choices that aren't settled. Then build
   exactly what was picked from the mockup. Don't assume a style.
5. Publish each change (routine below) and say what changed in plain words.
6. **Film names: the maker, then the film's usual short name and speed**, as "Kodak Gold 200" (v1.22.3). Not a data
   sheet's long name ("Kodak 2238", not "Kodak Panchromatic Separation Film 2238"), not a sub-brand as the maker ("Kodak
   Double-X 5222", not "Eastman"). `MAKER` in build_extra_films.py refuses a name that doesn't start with a maker.

## Publish routine

0. `git pull origin main` first: another session may have published since this one started (it happened in
   December 2026: two v1.12.1s). Take the next free version number.
1. Bump the version in **both** `index.html` (`>v1.34.1</span>` in `.ver`) and `sw.js`
   (`const CACHE = 'filmlab-1.34.1'`). The service worker only refreshes when CACHE changes. New files the app
   needs offline go in `sw.js`'s FILES list.
2. Commit as the repo's configured user, message `vX.Y.Z: what changed, in plain words`.
3. `git push origin main`. Pages goes live in a minute or two; check
   `curl -s https://dwnickerson.github.io/FilmLab/sw.js | grep CACHE` shows the new version.
4. On a phone the installed app picks up the new version after it is closed and reopened.

## Tests

- `npm install` then `npx playwright test --trace off` (about 23 min, 154 tests, 7 of them AI tests skipped without the models; Chromium with software WebGL).
  It starts `python3 -m http.server 4173` itself; kill an old one first if a run hangs.
- AI tests are skipped unless `FILMLAB_AI=<folder with the downloaded ONNX models>` is set.
- Software WebGL is slow: timings in tests say nothing about real devices. The GPU lens blur refuses software
  rendering unless `localStorage['filmlab.glblur']` is set.
- **Memory:** `node tools/memory.js <photo> [jpeg|tiff16…] [label] [sharpening]` with a server on 4173 gives the
  peak memory of a full-size export (page process and GPU process, from /proc). Repeats within ~5–30 MB.
- Useful outside tools: exiftool (`-validate` on exports), rawpy (check RAW decode), Lighthouse, axe-core.

## Layout

- `index.html`: the whole UI and the help text. `css/app.css`.
- `js/main.js`: app wiring, library, panels, export dialog, AI hooks (`withFixes`, `depthFor`, `blurOffThread`).
- `js/renderer.js` + `js/shaders.js`: WebGL 2 develop pipeline (half-float RGBA in, film LUT, masks, grain).
- `js/decode.js` (LibRaw WASM, browser images, UTIF TIFF), `js/tiff.js`, `js/kelvin.js`, `js/lens.js` (Lensfun).
- `js/export.js`: `developOne` (decode at export size → AI fixes → upscale → resample → lens blur → render →
  frame/caption → encode), frames (`frameLayout`, `drawCaption`, `cameraLine`), file naming, zip.
- `js/exif.js`: EXIF/XMP writers for JPEG, AVIF, WebP and 16-bit TIFF (`exifEntries`, `buildTiff`, `tiffFile`,
  `webpWithMeta`, `avifWithMeta`).
- `js/ai.js`: transformers.js / onnxruntime models (NAFNet denoise, MI-GAN removal, Depth Anything V2,
  SegFormer, SlimSAM, Real-ESRGAN). `js/idle.js`: every model is let go after a minute unused (v1.12.3).
- `js/lensblur.js` (CPU, worker via `blurworker.js`, in strips for big pictures), `js/lensblurgl.js` (GPU, ≤9 MP).
- `js/store.js` (IndexedDB/OPFS), `js/session.js`, `js/lrpreset.js` (Lightroom presets), `js/customlut.js`,
  `js/contact.js` (contact sheet), `js/half.js` (float16).
- `data/films.json` + `data/films.png` (the film LUTs), built by `tools/build_films.py` and
  `tools/build_extra_films.py`; `data/lensfun.json` by `tools/build_lensfun.py`.
- `tests/*.spec.js`: Playwright; fixtures in `tests/fixtures`.

## Recent work (v1.9.0 → v1.9.9, December 2026)

- **Caption border** (export): FILMLAB left, film name right, IBM Plex Mono capitals. Amber `#e8a03c` on black,
  dark grey `#333` on white (the owner picked these from mockups).
- **Camera info border**: `BODY · 23MM` and `F/9 · 1/750 · ISO 200`; centred between FILMLAB and the film when
  both are on, or camera left / settings right on its own.
- iPhone: Export dialog no longer opens the Format menu by itself (the title takes focus).
- **Full audit** (v1.9.4): see AUDIT.md. RAW decode, kelvin, colour matrices checked against reference tools;
  accessibility fixed to no axe violations; layout shift cut; films.png recompressed.
- **Metadata in AVIF, WebP and TIFF** like JPEG (v1.9.5), no GPS.
- **Lens blur export crash on iPhone** fixed (v1.9.7–1.9.8): blurred at the export size; full size in strips;
  the picture is handed to the worker, not copied; GPU textures freed after an export. Confirmed working on an
  iPhone 16 Pro Max. 24 MP full-size export peaks ~524 MB in the page.
- Icon URLs carry `?v=2` (v1.9.9). Firefox on iPad makes its own Home Screen icon; Safari uses ours.

## v1.10.0: film test sheet

- **Contact sheet** opens a dialog (`#contactdlg`): the photos as before, or **this photo in different film
  looks** (Favorites / one group / ticked looks / all), 36 small or 12 large frames a sheet. The owner picked
  this from mockups: both sizes, all four look choices, only the frame number under a film test frame, long
  film names shortened (`edgeName` in `js/contact.js`: maker, then a note in brackets, then "print"). Frames
  are the same item with another `film` (`Object.create`), so no virtual copies. Choices kept in localStorage
  (`contact`, `contactpick`).

## v1.11.0: half-frame diptych

- Export **Layout** (`#exlayout`, shown for 2+ photos, JPEG/AVIF/WebP): pairs in order, an odd last one alone.
  The owner picked mockup C: black or white border (the existing Frame color, `#exigbg`), caption line FILMLAB
  left, `HALF FRAME · n / nA` in the middle (centred under the gap when it fits), the film(s) right, IBM Plex
  Mono, amber on black / `#333` on white. Each half is the photo with `aspect: 'halfframe'` (an export-only
  upright 3:4 in `geometry.js`) and no border; `developOne` with `halfFrame` renders both (`pixels: true`) and
  puts them together (`DIP` sizes, shares of the pair's width). Size = width of the pair. Test: `tests/v110.spec.js`.
- v1.11.1: the top **Export** button takes the ticked photos when 2+ are ticked (the owner looked for the
  diptych there), otherwise the photo on screen.
- v1.11.2: caption films by `halfFrameFilms`: the same film once, none when neither has one, otherwise both
  in order with `NO FILM` for a half without one (the owner picked this). Since v1.19.11 two films go under their photos.

## v1.12.0: export preview

- The Export dialog shows a **preview** on top (the owner picked mockup B on a computer, the dialog's width
  unchanged; the same on a phone), always on, with the size in pixels (no file size), and **‹ n of N ›**
  through the files an export makes (each photo, or each diptych). `previewExport` in `js/export.js` runs
  `developOne` with `preview: true`: the picture already open (`item.img`), no decode, AI fixes, upscale,
  resampling or lens blur, pixels back instead of a file; `exportSize` works out the real file's size.
  `exportJobs` is shared with `exportItems`; `exOpts()` in main.js with the Export button. Redrawn 120 ms after
  an option changes, a token drops stale ones. Test: `tests/v112.spec.js`.
- v1.12.1: no grey box around the preview (the owner found it ugly beside a tall picture): just the picture,
  centred, with a thin outline so a white border shows on the white dialog.

## v1.12.2: export memory (measured with the owner's RAWs)

- Measured with `tools/memory.js` on the owner's Sony A7 II ARW (24 MP) and Fujifilm X100 RAF (12 MP), full-size
  export, sharpening for screens. Peaks, page process (page + GPU process):
  A7 II JPEG 1,037 → ~808 MB (1,450 → 1,100); A7 II 16-bit TIFF 1,460 → 1,060 MB (1,880 → 1,380);
  X100 JPEG 640 → 540 MB (900 → 750); A7 II JPEG zoomed in at 100% first: 1,277 → 629 MB and 9.1 → 4.1 s.
  Every exported file byte-identical to before (JPEG, TIFF, Dehaze, zoomed).
- What changed: `decode.js` frees LibRaw's worker before packing and hands it the file's bytes (no copy);
  `renderer.js` uploads big pictures in 4 MB bands (`tex`: one call staged all 192 MB in memory shared with the
  GPU process, and Chrome kept most of it), `letGo(st)` drops the page's copy once it's on the GPU (Dehaze's
  haze colour worked out first; `atmFor` keeps the last one when there are no pixels), and readback reuses one
  tile buffer; `export.js` sharpens with three rows (`sharpenOut`, same pixels), lets go of the JPEG's pixels
  once the canvas has them (`ArrayBuffer.transfer(0)`), and uses the zoomed-in full size (`item.full.base`)
  instead of decoding again (not with lens blur, whose worker takes the pixels). Test: `tests/memory.spec.js`.
- v1.12.3: **AI models let go after a minute unused** (the owner said yes): `js/idle.js` `using(name, release,
  run)` counts uses and starts a 60 s timer when none is running, so a long denoise or taps one after another
  are never cut off. Release: ONNX Runtime `session.release()` (ai.js: inpaint, denoise, upscale), transformers.js
  `pipeline.dispose()` / `model.dispose()` (segment.js: sky/subject, depth, SlimSAM; checked against the 4.3.2 and
  1.31.1 sources). The next use loads from the browser's cache in a second or two. ONNX Runtime's own WASM memory
  can't shrink, so not all of it comes back. Not measured: no models here (Hugging Face and jsDelivr are blocked).
- Not done, on purpose: dropping other photos' previews during a big export. The app already keeps only the 4
  most recent previews (`cache` in `ensurePreview`), so it would save ≤ ~90 MB and cost a decode when going back.
  The bigger batch cost is the zip: every exported file is held in memory until the zip is saved.
- The owner's phone: **iPhone 16 Pro Max** (camera RAWs: Sony A7 II, Fujifilm X100). To confirm there: a full-size
  A7 II export.

## v1.13.0: film simulation from the camera

- The owner picked mockup B (of A: a note with a button, B: the tile marked and first, C: applied when the photo
  opens): for a Fujifilm RAF, the look matching the camera's film simulation goes **first** in the grid, marked
  **IN CAMERA**. Nothing is applied. In the contact theme the mark is edge printing beside the frame number (`▸ 1A
  IN CAMERA`, amber, as in the mockup); in the other themes (no film edge), a small dark label on the thumbnail.
  The tile's title gets ` · set in the camera` (search "camera" finds it). Back in its place for another photo.
- `fujiSim(buf)` in `js/tiff.js` reads the RAF's maker notes (exifr doesn't read them); tags and values from
  ExifTool's FujiFilm.pm: Saturation 0x1003 first (B&W/Acros, their filters, Sepia), then 0x1424 (X100-era
  cameras: 0x1000 Provia, 0x1120 Velvia, 0x1200 Astia; their FilmMode is always 0), then FilmMode 0x1401
  (Provia, Astia, Velvia, Pro Neg. Std/Hi, Classic Chrome). Looks: the G'MIC X-Trans III set
  (`gmic-fujixtransiii-fuji-xtrans-iii-*`). Eterna, Classic Neg., Bleach Bypass, Nostalgic Neg., Reala ACE have
  no look: nothing is marked. `decodeRaw` puts it in `img.meta.sim`; `markCameraLook()` in main.js (from
  `syncUi`). The owner's X100 file: Provia (all three tags agree). Test: `tests/camera.spec.js`.

## v1.14.0: where exports are saved

- The owner picked mockups A and B for computers, C for the iPhone. The Export dialog's **Save to** menu (Chrome/Edge,
  File System Access): **Downloads folder**, **Folder: NAME** (picked with **Choose a folder…**, the handle kept in
  IndexedDB, `saveExportDir`/`loadExportDir` in store.js, session store, not in backups; permission asked again on a
  new visit, inside the Export click), **Ask where, each time** (`showSaveFilePicker` named as the file would be, for
  one file; `showDirectoryPicker` for several). Into a folder: separate files, no zip, never over a file already there
  (`saveInto`: name-2, -3…). iPhone (no pickers): **Send to** Share… / Download (Files ▸ Downloads) with the note
  "To choose the folder: Save to Files in the Share sheet". `exportTarget()` in main.js, `exportItems({dir, file})`
  and `exportNames` in export.js. Test: `tests/v114.spec.js` (pickers stood in for by OPFS folders).

- v1.14.1: at the first edit, `keepStorage()` in main.js asks `navigator.storage.persist()` once (Safari clears a
  site's data after 7 days without a visit, Home Screen app excepted; Chrome under disk pressure). Chrome and Safari
  decide by themselves, Firefox asks. Test: `tests/v115.spec.js`.

## v1.15.0: HEIC / HEIF where the browser can't (Chrome, Edge, Firefox off Apple)

- `decodeHeif` in decode.js: the browser first (Safari), else libheif (vendor/libheif, libheif-js 1.23.7's
  `libheif-wasm` build, LGPL, unchanged) in `js/heifworker.js`, one picture at a time, the worker let go after a
  minute (`using('heif', …)`). The library thumbnail is the small picture the file carries (`thumb: true`).
  Colour: an ICC profile (preferred) through `parseIcc` as for TIFFs, else the nclx description: primaries 12
  (Display P3, iPhones) or 9 (BT.2020) by matrix to sRGB, sRGB curve. libheif-js gotchas: its handles are embind
  objects (the C functions want `h.$$.ptr`), its enums are objects (pass libheif's numbers), and a returned
  `struct heif_error` is a first pointer argument. exifr fix (vendor/exifr/README.md): the iloc base offset.
  `.heic .heif .hif` in ACCEPT. Test: `tests/heic.spec.js` (fixtures made with pillow-heif: sample.heic with a
  thumbnail and Apple EXIF, p3.heic (nclx), p3icc.heic (ICC)).
- v1.16.1, **checked with the owner's real iPhone 16 Pro Max HEIC** (24 MP, 4284 × 5712, Display P3 ICC, a 416 px
  thumbnail, HDR gain map and mattes, iOS 27): decoded upright in ~2 s at full size (software here), thumbnail in 48 ms;
  colour against Pillow + LittleCMS (P3 ICC → sRGB, relative colorimetric) at ¼ size on the same grid: mean 0.26 of
  255, max 6 (out-of-gamut colours), 4 pixels in 1.5 M over 5. Found and fixed: exifr refused its 52-byte ftyp box
  (limit 50) → "Unknown file format", no camera details (vendor/exifr/README.md, second change). Test fixture
  `sample-ftyp52.heic`: sample.heic with the iPhone's ftyp and the iloc offsets moved. The owner's photo is not in the
  repo (a person in it). Getting an original off the iPhone: the Claude app turns pictures into small JPEGs even as
  files; a .zip from the Files app (Compress) comes through untouched. The HDR gain map is not used (SDR only).

## v1.16.0: JPEG XL linear DNGs (iPhone ProRAW saved as JPEG XL)

- `decodeRaw` looks first (`inspectTiff`, which now reads lists of rationals and returns `raw`/`ifd0` tags): compression
  52546 with PhotometricInterpretation 34892 (LinearRaw) → `decodeLinearJxl` in decode.js; tiles decoded in
  `js/dngworker.js` (module worker) by jxl-oxide-wasm 0.12.6 (vendor/jxl-oxide), whose PNG output is read with fflate's
  `unzlibSync` and the PNG row filters (`png16`). Development as dcraw/LibRaw do a linear DNG: LinearizationTable,
  BlackLevel off, as-shot WB (1/AsShotNeutral, smallest 1), ColorMatrix for D65 (CalibrationIlluminant 21) with
  CameraCalibration and AnalogBalance → rows normalised → inverse = rgb_cam; then the Orientation applied (LibRaw
  output is upright). **LibRaw-Wasm scales by WhiteLevel, not WhiteLevel − BlackLevel**: matched, so the JPEG XL file and
  the same file uncompressed through LibRaw agree to rounding (worst 0.0005). `meta.wb` for kelvin. Not done: Bayer
  (CFA) JPEG XL DNGs (still the browser / embedded preview fallback), highlight recovery for these, previews decode
  the whole file. Test: `tests/dngjxl.spec.js` (fixtures `linear.dng` / `linear-jxl.dng` made with tifffile).
  Running downloaded scripts in node with eval was refused by the session's safety check; vendor and load files instead.
- v1.17.0, **checked with the owner's real iPhone 16 Pro Max ProRAW** (12 MP, saved as JPEG XL although Settings said
  JPEG Lossless; 10-bit tiles of 1008 px, a 1024-entry LinearizationTable, AsShotNeutral 1,1,1, BaselineExposure +1.59,
  ProfileGainTableMap; LibRaw/rawpy refuse it). Found and fixed: (1) the colour tags are in IFD0 (the raw picture is in
  a SubIFD), so v1.16.0 fell back to the preview: now `{ ...ifd0, ...raw }`; (2) 11 s a decode, 85% of it jxl-oxide
  writing PNGs (its browser build has no other output; jSquash's libjxl decoder is 8-bit only): now up to 4 workers
  (`DNG_WORKERS`, cores − 1) share the tiles, 4.3 s here with 3; the main thread puts the tiles together upright
  (`placeOf`); (3) **BaselineExposure is now applied for every DNG** (`baseline` in `decodeRaw`, added to `baseEV`;
  LibRaw ignores it, Lightroom applies it): this ProRAW's middle tones then match Apple's own preview within 0.03 EV
  (it was 1.6 EV darker); DNGs edited before look brighter by their baseline. Colours and orientation match Apple's
  preview by eye (its local tone map holds bright areas down more). Test fixture `linear-sub-jxl.dng`: the iPhone's
  layout (IFD0 preview with the colour tags, the JPEG XL raw in a SubIFD). The owner's file is not in the repo.

- v1.17.1: **moiré when drawn small** (the owner saw blotchy waves on a lampshade in that ProRAW, on the iPhone). The decode
  was right (same fabric weave as libjxl and Apple's preview at 100%); the fitted view and the film thumbnails drew the
  1536 × 2048 preview several times smaller by plain linear sampling, so the weave aliased. Now `shrinkSmooth` in
  renderer.js samples a mipmap chain (made the first time it's needed; needs a float colour buffer, else as before;
  not for textures over 16 MP) when the picture is drawn over 1.25× smaller, with the level set from the scale
  (`uSrcLod`, `textureLod`): the GPU's own guess from neighbours put a bright line on the picture's edge. At about
  1:1 (exports, zoomed in) and for the light map, level 0 with the texture's own filter: same pixels as before.
  Test: `tests/moire.spec.js` (1-px stripes: 176 levels of banding before, under 12 now). The owner's export of it was fine.

## v1.18.0: photo details

- The owner picked mockup C (of A: an Info tab, B: an ⓘ sheet over the photo, C: a line under the photo that opens),
  with the place shown (only on the device; exports never carry GPS) and no list of every tag ("current info is fine").
  `#photoinfo` sits under `#viewer` (grid row 2; the panel spans both rows on a computer, row 3 on a phone): one line
  `#pinfoline` (body, focal 35 mm equivalent when given, aperture, shutter, ISO; the file name when there is none), and
  `#pinfo` when tapped (open state kept in localStorage `pinfo`): File (name · type · size), Size (pixels · MP), Lens
  (LensModel without the body's name), Taken, Flash · WB, Place (4 decimals, Apple Maps on Apple devices, else
  OpenStreetMap). `readDetails`/`showDetails` in main.js read the file with exifr (gps on), separately from `readInfo`.
  It replaced the old one-line `#info` overlay (computers only). Test: `tests/details.spec.js` (fixture `details.jpg`,
  made with Pillow: iPhone EXIF and a GPS position, checks the export has no GPS).
- v1.18.1: **iPhone photo-picker copies** (the owner opened their ProRAW through Open ▸ Photo Library and the line said
  JPEG: iOS hands web pages a converted, smaller JPEG named `IMG_1234.jpeg`, lowercase, 2558 × 3411 for a 3024 × 4032
  ProRAW). The owner picked mockup C (of A: a line under File, B: a boxed note, C: a message over the photo when it
  opens plus A's line): `pickerCopy` (lowercase `.jpeg` + Make Apple) → `toast(…, 7000, { overPhoto: true })` once per
  photo and a `.pnote` line under File. Help: "On an iPhone" under Open. Tests in `tests/details.spec.js`.
- v1.18.2: **that note is gone again**: the owner opened an ordinary (non-RAW) iPhone photo through Photo Library, got
  the warning and didn't want it. A picker copy doesn't say whether the original was a RAW, so there is no way to warn
  only for RAWs: no message, no line under File. **Don't add a converted-copy warning again** unless the owner asks.
  Only the help's "On an iPhone" item stays (how to open the original: Save to Files, then Open ▸ Choose File).

## v1.19.0: leaks, dust and scratches differ on every photo

- The owner: "light leak … not the same thing over and over, same with dust and scratches". Causes: every photo started
  on `fxSeed: 1`, and Paste (film group), presets and virtual copies carried the seed over. Now `ownFx(before, after)` in
  main.js gives a photo a random seed (`newSeed`, 2–997: the shader multiplies it in 32-bit floats) when leak or dust is
  turned on while it is still on seed 1 (in `set` and paste onto selected); `fxSeed` is no longer in the paste group,
  presets drop it, a virtual copy with leak/dust gets a new one. Edits made before keep their seed (their look).
- shaders.js `leak()`: 1–3 leaks, each a glow along part of an edge, a corner flare or a slanted band reaching in from an
  edge, colour from orange / red / magenta / gold and blends, own size and strength. `dust()`: 0–4 hairs by the seed, and
  0–2 scratches along the frame's long side (some broken). The owner saw a sheet of 8 shuffles (old vs new), said
  "Publish and rename": the slider is now **Dust and scratches**. Test: `tests/fx.spec.js`.
- v1.19.1: **dice** (the owner asked for "a little dice icon next to the slider", picked mockup A of A: a die per slider,
  B: one die for both, C: A plus the old button): `#dice-leak` / `#dice-dust` after the slider's label (grid `auto auto
  1fr auto` for those two), disabled at 0; the Shuffle leak and dust button is gone. The dust has its own seed now:
  `dustSeed` (null = follow `fxSeed`, so older edits look the same), uniform `uDustSeed`; the shader's `hash4` uses
  `fxSeedNow`, set at the top of `leak()` and `dust()`. The leak die sets a new `fxSeed` and pins `dustSeed` to the
  current one so the dust stays; the dust die sets `dustSeed`. Presets drop both; a virtual copy gets a new `fxSeed` and
  `dustSeed: null`. Test: `tests/fx.spec.js` (each die leaves the other's pixels identical).

- v1.19.2: small things (the owner: "small useful details that make the UX better"; 8 picked, the two with nothing to
  see built first): **swipe** the photo left/right with a finger to go to the next/previous visible photo (only when a
  touch on the canvas would do nothing else: not zoomed, no crop/mask/brush; over 50 px and mostly sideways, no time
  limit); the **screen kept on** during an export (`navigator.wakeLock`, let go in `finally`). Test: `tests/ux.spec.js`
  (a real touch through CDP `Input.dispatchTouchEvent`; Wake Lock stood in for). Still to mock up: 🎲 random look,
  Recent looks row, tap a slider's number to type it, look preview on hover / press-and-hold, look name over the photo
  when tapped, Open button after an export on a computer.

- v1.19.3: the other six, from one mockup sheet (the owner: "A for 1-7 and B for 8"). **Random** (1A): an amber-edged
  pill `#filmrandom` first in `#filmkinds`, a look from the visible tiles (group, Favorites or search matches), not the one
  on. **Recent** (2A): a group `recent` in KINDS (not a film kind, so the contact sheet ignores it); `recent` in localStorage,
  last 9 picked by a tile or Random, newest first by CSS `order` on the tiles. **Type a value** (3A): `typeIn(out, d)`, the
  `<output>` becomes `input.sval` in place, units as shown (scale from `d.fmt(1)`), clamped and snapped to the step;
  signed sliders get `type=number` (the iPhone decimal keypad has no minus). **Try a look** (4A): `tryLook(key, wait)` sets
  `trying`, which `viewSt()` puts in place of the film; `#trylook` label top-left; mouse hover (120 ms) or a 400 ms touch
  hold (a hold swallows the click; moving 10 px cancels). **Look name** (6A): `#lookname` bottom centre for 1.5 s, above the
  zoom bar on phones (`lookPicked`). **After export** (8B): `openToast` on a computer (hover + fine pointer), one JPEG/PNG/
  WebP/AVIF file: thumbnail, name, **Open** (blob URL in a tab), 8 s; `exportItems({ last })` hands it the file.
  Tests: `tests/ux.spec.js`.

- v1.19.4: a third batch ("all!"; the owner picked 4C, 5A, 6B from mockups). Behaviour only: **hold the photo** (touch, 350 ms
  still, in the swipe branch: `hold(true)` as Before); **two-finger tap = undo** (a pinch only zooms once the fingers move
  10 px, `drag.going`; both lifted within 400 ms); **Undo/Redo toast** `Undone: <stepName>`; **each tab keeps its scroll**
  (`tabPlace`, matters on phones where the tabs stick). **Loupe** (4C): `#loupe` canvas, 130 CSS px round, while a pointer
  is down on Grain/Sharpening/Noise/Color noise/Texture (`LOUPE_KEYS`), centred on the last tap on the photo (`loupeAt`,
  output uv; middle by default), hidden when the view is already ≥ 0.95×; `R.render` with `read` and `view` renders just
  that window at full-resolution scale (`virt` = full size) into a small target. **Exported tick** (5A): `rate.exported`
  in the rating record (`markExported` after a download, a save into a folder or a share), `.thumb .done`; Show menu
  `notexported` / `exported`. **Picture size** (6B): `--gridh` (grid, 90–400) and `--striph` (phone strip, 50–120),
  pinch with touch events on `#strip`, Ctrl + wheel, `#gridsize` slider (computers, grid only); localStorage.
  Tests: `tests/ux.spec.js`.

- v1.19.5: a fourth batch ("do them all!"; picks 1B, 3A, 6B, 7A). Behaviour only: **paste to open** (`paste` event, clipboard
  image files named `Pasted <date>`); **two-finger twist in Crop** (the pinch drag gets `twist`; past 2°, Straighten = start −
  turn, one History step); **double-tap to zoom** (touch, `doubleTap` in `endPointer`: taps < 500 ms and 10 px, the second within
  450 ms and 30 px; loose because software rendering delays events); **Rate and move on** (Settings `#ratenext`, `rateByHand`).
  **Copy** (1B): `#copypic` in the top bar and Ctrl/⌘+C, `previewExport` with the last export options at 2048 px as PNG, handed to
  `ClipboardItem` as a promise (Safari keeps the tap). **Draw a level line** (3A): `#levelline` under Auto straighten, drag on
  the photo (`drag.level`, SVG `#levelov`, angle `#levelang`; `lineTilt`: level or, nearer upright, from the vertical), back to
  cropping after. **Side by side** (6B): `#cmpbar` "Compare with Original / Another look" at the top of the panel while Compare is
  on; `drawSideBySide` renders two fitted halves (`R.render` `box` = viewport origin, `R.clear`), names under each photo
  (`#cmpl`/`#cmpr`), the next tile tapped goes right (`cmpFilm`), **Use it**. **Finer sliders** (7A): touch drag on the number,
  one step per 8 px (class `scrub`, one History step); Shift while dragging = 10× finer (`fineAt`). Note: `hidden` does nothing on
  SVG elements, use the attribute. Tests: `tests/ux.spec.js`.
- v1.19.6: **contact sheet / film test progress shows** (the owner saw nothing while one was made). The busy message was set but
  the page never got to draw it: a film test's frames need no waiting, so the loop ran start to end in one go. `letDraw()` in
  contact.js gives the page a frame at most every 100 ms; new messages "saving sheet n of N…" and "putting the sheets in a
  .zip…". Test: `tests/features.spec.js`.
- v1.19.7: **search in the help** (the owner picked mockup A of A: find in the text, B: show only what matches, C: a list of
  results). `.helpsearch` under the help's title: `#helpq` (16 px so iOS doesn't zoom), `#helpn` "n of N" / "Not found",
  `#helpprev`/`#helpnext`. `helpFind` wraps matches (2+ characters, any case) in `<mark>` in `.helpbody` text nodes,
  `helpClear` unwraps them; Enter / Shift+Enter step (Enter must not reach the form: `method="dialog"` would close it), the first
  Esc clears, Ctrl/⌘+F in the help focuses the box, closing clears. Also explained to the owner: the grey text under Film, Light…
  is `.helpbody dd` (dimmer on purpose), not a change. Test: `tests/ux.spec.js`.
- v1.19.8: **hold for Before on the iPhone** worked for about a second, then Safari's long-press text selection took over the
  photo area. `#viewer` now has `-webkit-touch-callout: none; user-select: none` (as `.film` tiles already had), and a
  `contextmenu` on the canvas is prevented. Test: the hold test in `tests/ux.spec.js` checks both (iOS itself can't be run here).
- v1.19.9: **watermark in the caption colours on a border** (the owner: on a black diptych border it came out grey, "should be amber").
  `watermark(…, on)` gets the photo's place and the border colour; when the text's box misses the photo it is drawn solid in
  `#e8a03c` (black) or `#333333` (white), no shadow, opacity ignored; over the photo it stays white with a shadow. Diptych and
  framed exports (caption / camera / Instagram). Test: `tests/v110.spec.js` (fails on the old code).
- v1.19.10: **diptych camera info and swap** (the owner picked C of A: a line under each photo, B: one shared line, C: along the
  top edge; and X of X: ⇄ on the preview, Y: a button under it). Camera info (`#excam`, now shown for a diptych too, label
  `#excamlabel` "Camera info above each photo"): `halfFrame.camera` (`halfFrameOf(…, camera)` from `frame.camera`), each half's
  `cameraLine(exifFields(…))` as one line `BODY · FOCAL · F/ · SHUTTER · ISO` at the half's left edge in the top margin (y = m/2 +
  0.008 U), the caption's colour since v1.20.8 (was a dimmer `#aa7832` / `#787878`), one size for both, shrunk to fit 96% of a half. Swap: `#expvswap` in
  `#expvbox`, placed by `placeSwap` on the gap halfway down the photos, shown when the file in the preview is a pair; it swaps
  `exportList[2k]` and `[2k+1]` (a copy, this export only). Test: `tests/v110.spec.js`.
- v1.19.11: **a diptych on two films** (the owner drew arrows on an export with GOLD 200 / EKTACHROME 100 VS crowded at the right
  and HALF FRAME pushed left; picked R of S: swap them, R: each film under its photo): `drawCaption(…, { halves })` with two
  films: FILMLAB left, the frame numbers centred under the gap (only `1 / 1A` if a film would get under a third of a photo), each
  film centred under its own photo, kept clear of the others (`edgeName` shortens, then down to 70% size). One film or none: as
  before. Replaces v1.11.2's `FILM / FILM` at the right. Test: `tests/v110.spec.js`.
- v1.19.12: **diptych pairs in the order photos are ticked** (item 7 of a fifth batch; the owner said "Do 7" only). `item.tickedAt`
  (`++tickN`) when a box is ticked or by All (library order, after earlier ticks); `ticked()` sorts the selection by it (no time,
  e.g. after a reload: library order) for both Export buttons, so a diptych pairs the 1st and 2nd ticked, the 3rd and 4th…
  Contact sheets keep library order. Test: `tests/v110.spec.js`. Not picked (yet), from the same list: Same as last photo, Compare
  with a snapshot, crop size readout, Undo after Remove, peek a thumbnail, Export again, warn before closing during an export.

## v1.20.0: camera details typed in (film cameras, scans)

- The owner asked for a custom camera block for film cameras (camera, f/, ISO / film speed, film), then for the EXIF
  to be editable per photo and kept. Picked mockup **P + R** (of P: boxes in the details under the photo, Q: an Edit
  form, R: Roll details for ticked photos), border **X** (a typed film takes the look name's place; without the caption
  it goes after the ISO), and yes to both: typed details go into the exported file's EXIF and onto diptychs.
- `#pinfo` (class `ed`): File and Size as before, then 8 boxes `#shot-<k>` for camera, lens, focal, aperture, shutter,
  iso, film, time; placeholder = the file's value (grey, "not in the file" / "—"), typed = amber (`.typed`). Values tidied
  (`tidyShot`: "8" → "f/8", "50" → "50 mm"). `#shotapply` "Apply camera, lens, focal length, ISO and film to N ticked" (typed fields only; since v1.20.3),
  `#shotclear` "Use the file's". Inputs are 16 px so iOS doesn't zoom on focus (a little bigger than the mockup's text).
- Stored per **file**: `shot|<file key>` in store.js (`loadShot`/`saveShot`, in backups, gone with forgetPhoto); a virtual
  copy shares its original's (`shotKey`). `item.shot` loaded with the rating in `openFiles`. Not in History.
- Suggestions: `suggestFor` lists earlier values ("Your cameras/lenses/films", localStorage `shotlists`, 20 each).
- **Roll details…** (`#rollsel`, amber edge, shown when photos are ticked) → `#rolldlg`: camera, lens, film, ISO, "Shot in";
  a box shows the shared value or "mixed"; only changed boxes are saved (`setShot`). Enter = Save (Cancel is type=button).
- Export: exif.js `withShot(fields, shot)` (camera → Model, Make dropped), `shotShutter`, `shotTime` ("Oct 2026" → the 1st,
  "12 Oct 2026 14:30", "2026-10-12"); export.js `printedFilm` for the caption and diptych films; `meta()` and the diptych
  top line use `withShot`. ImageDescription = the caption, else the typed film; XMP `filmlab:FilmStock`.
  File names' `{film}` stay the look. Test: `tests/shot.spec.js`; `tests/details.spec.js` reads the boxes.
- v1.20.1: **the tabs stay at the top of the panel on computers too** (the owner: "freeze film, light, color, detail row
  so you can select the next tab without scrolling"). Phones already had it (≤820 px). `#panel > .tabs` is sticky at all
  sizes; `.stuck` (set by `tabsStuck` on the panel's scroll) gives the phone's full-width look only once it is at the top,
  so nothing moves before. A tab opened with no saved place starts right under the tabs (`tabsTop()`), not mid-way down.
  The Film tab's sticky head (tall screens) now sits under the tabs (`--tabs-h`). Test: `tests/ux.spec.js`.
- v1.20.2: **RAW grid pictures and RAW + JPEG pairs** (the owner loaded 450 photos: RAWs showed in black and white, the
  same as their JPEG twins). A RAW's grid picture is the JPEG preview the camera stores in it, developed in the camera with
  its film simulation. Now when that preview is grey (`greyPicture`: under 0.5% of sampled pixels tinted) or missing, the
  RAW goes on `rawThumbs`; `developRawThumbs` decodes it at 640 px, renders it with its own settings on `R` between frames
  and puts the photo on screen back (`restoreCur`), one at a time after the quick pictures. Not kept after a reload.
  Pairs: the owner picked mockup A (of A: hide the JPEG twins with an amber library button, B: stack them, C: a note and a
  Show choice). `findTwins` (in `applyFilter`): a .jpg/.jpeg/.hif/.heic with a RAW of the same path and name; hidden while
  localStorage `rawonly` (default on); `#rawonly` "RAW only · N JPEGs hidden" / "RAW + JPEG · hide N JPEGs". The first photo
  opened (and after Remove) is one that is shown. Test: `tests/pairs.spec.js`.
- v1.20.3: **Apply to ticked copies focal length and ISO too** (the owner typed camera, lens, focal, ISO and film on one photo,
  applied it to the others and found only the camera and film on their exports: the button copied camera, lens and film,
  and the lens isn't printed on the border). Now `SHARED` = camera, lens, focal, iso, film; aperture, shutter and date stay
  each frame's own. Test: `tests/shot.spec.js`.
- v1.20.4: **focal length: the 35 mm equivalent on the border** (the owner's Fujifilm X half photo: line "32 mm", details
  "10.8 mm", border "11MM", for one fixed lens; the owner said go with: equivalent where printed, both in the details).
  `cameraLine` uses `focal35` when the file has it, else the lens's own (a tenth below 20 mm: "10.8MM"); the details' Focal
  length row reads "10.8 mm · 32 mm equiv." A typed focal length is used as typed. Tests: `v18.spec.js`, `details.spec.js`.
  Also **History after a quick reload**: the edit is saved half a second after a change (and when the page closes), History
  with it; on a busy machine the page could close with History a step behind, and History was then dropped ("Earlier
  edits"). Now `loadHistory` keeps it and adds the saved edit as its last step; closing saves History too (`saveNow`,
  beforeunload and pagehide). The owner turned down Grain and Glow without a film look (asked about, then "skip it").
- v1.20.5: **sharper Instagram exports** (the owner: ours looked softer than giving Instagram the full-size file). Measured:
  Instagram keeps 1080 px wide (its help page), and our Lanczos shrink keeps as much fine detail as Pillow's Lanczos, so the
  size and the resize were fine. The loss was the file: no output sharpening by default (Instagram sharpens when it shrinks a big
  photo itself), and Chrome's JPEG below quality 100 halves the colour resolution (4:2:0; 4:4:4 at 100), and Instagram then
  compresses it a second time. Now picking Instagram (`igTune` in main.js) sets Output sharpening to For screens (if None) and
  Quality to 100; once for anyone who already had Instagram picked (`igtuned`); both can be changed after. Safari's encoder at
  100 was not checked here. Help updated. Test: `tests/v18.spec.js` (JPEG sampling 0x11 for all three components).
- v1.20.6: **Instagram files at the photo's full size** (the owner still found our Instagram file softer than their full-size
  export posted to Instagram, comparing the files in Photos). Checked with their files: our 1080 px file is as sharp as their
  full-size export shrunk to 1080 with Lanczos (the camera JPEG through Filmlab both ways: a little sharper), so nothing in the
  pipeline was broken; a 1080 px file just holds far less, and Instagram sharpens as it shrinks. The owner: "what's the point
  in resizing if we let IG do it" and agreed to: the Instagram option keeps its frame shapes and caption, and the photo goes in
  at its own pixels (`frame.width: 'own'` → `ownWidth`: between 1080 and `IG.max` 4096 px wide, for phone memory with 45–60 MP
  photos); `maxLong` Infinity (a diptych: 4096 px, the pair's width). The X half's 3648 × 4864 goes in whole. The preview draws
  the same frame at 1080 (`previewExport`); the size shown is the file's. Menu "Instagram (full size, in a shape it won't crop)";
  the pixel sizes left the frame options. Tests: `tests/v18.spec.js` (`ownWidth`).
- v1.20.7: **AI upscale says when it won't run** (the owner: "the upscale in the export does not appear to work"; their
  X half photos are 17.7 MP, so 2× = 71 MP, over `UP_MAX` 36 MP, and the export quietly used the photo's own size; at
  2048/4096 the export isn't bigger than the photo). `upscalePlan(sw, sh, up, maxLong, limit)` in export.js is now the one
  place that decides (developOne, exportSize); `upscaleNote()` in main.js (from `exportUi`) fills `#exupwhy` above the
  usual note: "This photo is 17.7 MP: 2× would make 71 MP, over the 36 MP limit, so it won't be upscaled. AI upscale 2× is
  for photos up to 9 MP.", "The export isn't bigger than the photo (N px long side)…", or "…will be upscaled 2×" when 4× is
  too big; several photos: "k of N photos won't be upscaled." and the first one's reason. Diptychs: no line (not upscaled).
  The owner said yes to the line without a mockup. Test: `tests/upscale.spec.js`.
- v1.20.8: **the camera line in the caption's colour** (the owner: "is the camera info lighter than FILMLAB and the film?";
  it was: `#aa7832` / `#787878` in the middle of the caption and along a diptych's top, from v1.9 / v1.19.10). Recommended and
  agreed ("a bit distracting"): one colour, `#e8a03c` on black, `#333` on white, as a film's edge printing; the camera line
  stays smaller (down to 70%) to read as secondary. Test: `tests/v18.spec.js` (peak red under the photo, middle vs left).

- v1.21.0: **Kodak 2238, no exact copies, a Fujifilm camera group** (the owner shot Kodak 2238 Panchromatic Separation Film and
  sent its data sheet, TI2404). `tools/kodak_2238.py`: the sheet's spectral sensitivity and green-filter D-96 / D-97 curves read
  off the 300 dpi page renders (pixel colours along each curve), in spectral_film_lut's FilmData format; the relative exposure
  axis placed so 0.1 over fog on D-96 6 min sits at ISO 25's speed point (shift −2.34). Very blue-sensitive: blue sky goes near
  white, reds dark. The owner picked **B** of A: printed on 2302, B: the negative scanned, C: D-97 punchy: `sfl-kodak-2238`
  "Kodak 2238 (datasheet)", kind bw, ISO 25, grain 0.01 / 0.8, D-96 6 min scanned (`film_conversion` with no print,
  `inversion=True, inversion_gamma=2.2`), +0.3 stops. **Doubles**: five looks were byte-identical tables under two names
  (G'MIC files some twice): HP5 Plus 400 (G'MIC) = Ilford HPS 800, Portra 160 NC / VC = 160NC / VC, Neopan 1600 (G'MIC),
  Delta 3200 (G'MIC); the later one is dropped and films.json `same` maps its key to the kept one (renderer `filmByKey`
  aliases it, so old edits render the same; favorites and recents are moved over at start). Same name but a different table
  (e.g. Fujifilm Superia 400 vs Fujicolor Superia 400) stayed. `build_extra_films.py` now drops any same table
  itself and takes `--only=SOURCE` (rebuild one source, keep every other film): this release ran
  `--only=spectral_film_lut`, every other table unchanged. 175 → 171 looks (share card remade). **Fujifilm camera** group
  (the owner picked mockup B: after Infrared; and "all Fuji camera sims should be in the Fuji camera tab"): the 15
  `gmic-fujixtransiii-*` looks have tile kind `fuji` only (`FUJI_CAM`), no longer under Color negative, Slide or B&W.
  Tests: `tests/app.spec.js`.

- v1.21.1: **one look per film** (the owner: "if we have films with same name keep the one that is the most correct to the
  actual film"; and FP 100C / FP-100C (alt): "keep only one, in line with the rest naming convention"). `PREFER` in
  `build_extra_films.py` (dropped key → kept key, into films.json `same`; chains resolved) and `RENAME`. Rule: a datasheet
  model wins (Tri-X, T-Max 100/400/P3200 → spektralab; Portra 400, Ektar 100, Kodachrome 64 → spektrafilm via M-Film);
  between unmeasured tables, the one nearer a measured model (mean difference over the scene range of the grid):
  Superia 400 → M-Film's (25 from spektrafilm's X-TRA 400; G'MIC's 36), Velvia 50 → G'MIC's (25 from Velvia 100; M-Film's
  45), HP5 → G'MIC's "Ilford HP5" renamed Ilford HP5 Plus 400 (M-Film's look darkens blue like a yellow filter);
  FP-100C → the Instant Pro one (lifted, cool blacks; FP 100C and (alt) were nearly one table, neutral and deep). 16
  dropped, 171 → 155 looks; kept tables unchanged. Test: `tests/app.spec.js` (no two names for one film).

- v1.21.2: **one naming, one group per look** (the owner: "remove approximate and data sheet, we should have standard
  naming convention", "I don't want duplicates in different categories", and 2238 is a movie film). Names: maker, the
  product as the maker writes it, its speed; no source notes ("(datasheet)", "(approximate)", "(PictureFX)" gone):
  Kodak Tri-X 400, Kodak T-MAX 100/400/P3200, Verichrome Pan 125, Technical Pan 25, Kodak Aerochrome III, Fujifilm
  Superia 400 (was Fujicolor), Superia X-TRA 800, Ilford Pan F Plus 50, FP4 Plus 125, XP2 Super 400, and **Kodak
  Panchromatic Separation Film 2238** (Kodak's own name, TI2404). `RENAME` in build_extra_films.py is applied to every
  look at the end (so `--only` runs rename kept looks too); the help's "(datasheet)/(approximate)" sentence is gone.
  The naming pass found two more films twice: Ektachrome E100VS (kept M-Film's, 25 from spektrafilm's Ektachrome 100;
  G'MIC's 33) and CineStill 800T (kept PictureFX's v2 as "CineStill 800T": a near tie, 25.3 vs 25.8 from Vision3 500T
  → 2383). Groups: `dataset.kind` is one word: `fuji`, else `ir` for infrared names (Aerochrome, HIE, Rollei Infrared
  400: no longer also under Slide / B&W), else the film's kind. Eastman Double-X 5222, its 2302 print and 2238 have kind
  `cine` (`KIND`, SFL lists): Cinema only. 155 → 153 looks; tables unchanged. Tests: `tests/app.spec.js`.

- v1.21.3: **Kodachrome 25 from Kodak's data sheet** (the owner asked "is our Kodachrome 25 correct?": it was Pat David's
  hand-made table via M-Film, bright with orange reds and blue-white highlights, 26.5 from the Kodachrome 64 model; then
  sent E-55, June 2009). spektrafilm has no K25 profile, so `tools/kodachrome_25.py` makes one from its Kodachrome 64
  profile: E-55 draws both films' Status A curves and layer sensitivities the same way; they were traced off 300 dpi page
  renders (gridlines and text removed, each curve followed through crossings) and stored in the file. The 25 − 64
  differences go onto the 64 profile: each layer's log sensitivity (then back to the same D55 speed) and each channel's
  density curve (the 25 placed at the 64's speed); dyes and base stay (both K-14). Rendered scanned like Ektachrome 100:
  `spk-kodak_kodachrome_25`, grain 0.0075 / 0.8 (E-55 rms 9 vs 64's 10); `same` maps `kodachrome25` to it. Result: 5.3 from
  the M-Film 64, more contrast, a touch warmer in the shoulder. `build_extra_films.py` `use_own_profiles()`, and `--only`
  takes a look's key (`--only=spk-kodak_kodachrome_25`); every other table unchanged. Test: `tests/app.spec.js`.
- v1.21.4: **looks in A to Z order** (the owner: Kodachrome 25 sat at the bottom, away from 64 and 200). The grid showed
  the looks file's order (each source appended in turn). `buildFilms` now sorts by name with `localeCompare(…, { numeric:
  true })`, so 25, 64, 200; "No film" stays first, IN CAMERA still goes first, Recent stays newest first; the contact
  sheet's film test follows the panel, so A to Z too. Test: `tests/app.spec.js`.
- v1.21.5: **the film list put right** (the owner, after the A to Z fix: "what else do we have wrong?"; agreed to all six
  points). Speeds: HP5 Plus 400 had none; the 29 instant looks had none, now the makers' ratings (`ISO` in
  build_extra_films.py, by part of the key so every variant gets it): FP-100C 100, FP-3000B 3000, Polaroid 664 100,
  665 80, 667 3000, 669 80, 672 3000, 690 100, Polachrome 40, PX-100 UV+ 100, PX-680 640, PX-70 125, Time-Zero 150
  (665/669/Time-Zero/664 from Polaroid's data sheets; PX ratings from retailers, sources disagree a little). Superia 400
  dropped for Superia X-TRA 400 (one film, renamed by Fujifilm; the spektrafilm one is measured; `same` maps it). Fujifilm
  camera looks under the cameras' menu names (PROVIA/Standard, Velvia/Vivid, ASTIA/Soft, PRO Neg. Hi/Std, ACROS+Ye Filter,
  Monochrome+R Filter…). Prints named one way, "film · paper print" (Cinema's "→" and Darkroom's "on" gone; `edgeName`
  in contact.js shortens on " · … print"). Kodak's spellings: Portra 800HC, Elite Chrome 100 X-Pro, Ektachrome E100.
  Ran `--only=none` (no table rebuilt): tables unchanged. 153 → 152 looks, share card remade. Test: `tests/app.spec.js`.

## v1.22.0: framing by dragging the photo

- The owner: "in crop, we should be able to drag the image behind the crop to get framing right. also in diptych". Picked
  mockup **A** (of A: the frame fills the view and the photo slides under it, B: the same without zooming) and **X** (of X:
  drag each photo in its half on the Export preview, Y: a Half frame button on the Crop tab).
- Crop (`layout()` in main.js): in crop mode the view is the crop itself, fitted with a 56 px margin, the rest of the photo
  drawn dimmed around it (`outside: 2`, as before). A drag anywhere but an edge or corner slides the photo: `cropMove`
  moves the crop the other way. An edge or corner sets `cropHold` (the view's middle in oriented picture px and device px
  per oriented px, from `cropDown`), so the photo holds still while the frame follows the finger; on release `cropEase`
  takes the view back to fill in 220 ms. Cursor `grab`.
- Diptych: `settings.half` ([x, y], −1..1 over the room on each side, null = the middle; DEFAULTS, the crop paste group,
  PRESET_SKIP, History "Diptych framing") becomes the half's `cropX/cropY` in `halfOf` (export.js, now exported with `DIP`).
  On `#expvc` (class `dip`, `touch-action: none`): `dipHalfAt` finds the half from DIP's shares, the drag changes `half`
  from the half's own geometry (`Rw - cw`), redraws the preview (one at a time, the latest wins), and on release records
  a History step for that photo (`commit` for the one on screen, else push + `persist`). `#expvhalf`: the dashed amber
  outline with "↔ ↕ drag" while dragging (and on hover with a mouse). Help and the layout note say so.
  Test: `tests/v122.spec.js`.
- v1.22.1: **Kodak 2238 was far too dark** (the owner: "seems really dark"). The v1.21.0 build (scanned negative, +0.3
  stops, inversion gamma 2.2) gave 18% grey 21 of 255 (other B&W looks ~117), blacks crushed, contrast very steep. The
  owner saw four (A: grey at 118, gamma 1.6; B: 2.6 / 1.3; C: 2.2 / 1.3; D: 2.0 / 1.6) and asked which is nearest their
  own 2238 scans (in those: ~1% clipped white, skies keep clouds, wide contrast): C, the only one with skies off white
  and nothing clipped. Picked **C**: SFL row `("KODAK_2238", None, 2.2, 1.3, …)`; for a scanned negative the print-light
  field is now the scan's inversion gamma. `--only=spectral_film_lut`: only 2238's table changed. Their skies are still
  a little darker than C (unknown scenes; offer darker if asked). Test: `tests/app.spec.js`.
- v1.22.2: **the film search box first** (the owner drew an arrow on an iPhone screenshot: "Move the search box above the
  film settings"): `#filmsearch` is the first thing in `#filmhead`, above Strength…/Border/Vignette. While a search is typed
  (`#tab-film.searching`) those three sections are hidden so the matches come up under the box (with them in between, the
  results were far down on a phone); `scroll-margin-top` keeps the box clear of the sticky tabs. Test: `tests/v122.spec.js`.
- v1.22.3: **names: maker + short name** (the owner: "Why did we make the Kodak 2238 name so long? … each film should have the
  manufacturer in the name. Such as Kodak Gold 200"). Kodak Panchromatic Separation Film 2238 → **Kodak 2238**; Eastman
  Double-X 5222 (and its 2302 print) → **Kodak Double-X 5222** (Eastman is Kodak's cine brand). The other 149 already
  started with their maker. Rule 6 above; `RENAME` and the lists in build_extra_films.py, films.json names edited the same
  way (no table rebuilt), `MAKER` check at the end of the build. Test: `tests/app.spec.js` (maker first, film part ≤ 32).
  Then "Like who make Apx 25? Fix them all": the **film tiles** showed the name with the maker cut off (`buildFilms` dropped
  Kodak/Fujifilm/Ilford/Agfa/Lomography/Rollei; Polaroid and CineStill kept theirs). Now the full name, up to two lines
  (`.film span` line-clamp 2, `min-height: 2.4em` so rows line up). The contact sheet / caption `edgeName` still drops the
  maker only when a name doesn't fit.

- v1.22.4: **AI upscale put a piece of the photo in the wrong place** (the owner's iPhone, Safari, WebGPU: a Canon FD lens
  shot exported twice with only the look changed; the Velvia one had the lens ring's "CANON LE" inside the lens, a dark
  inside, the real ring text faded). Measured: that text sits exactly 592 px right of the ring's own, 0 px vertically
  (match 0.86), so one 192 px piece came back holding another piece's result. Not reproduced here: WASM placed every piece
  right, and software WebGPU was too slow to finish. Now `tiled` in ai.js checks every piece (`pieceOff`: the result shrunk
  to the piece, both in 8 px block means, mean difference; right 0.002–0.008, 0.027 with heavy noise; a piece from 176–352
  px away 0.057–0.1 on that photo) against `PIECE_OFF` 0.04: over it, run again, then on the processor (`session(name, …,
  true)`, a WASM session beside the WebGPU one, let go with it). For denoise too. Test: `tests/upscale.spec.js` (a forced
  wrong piece gives the same picture as a clean run). The owner's next 2× Velvia export of it came out right.
- v1.22.5: **the line under the photo kept a short focal length's tenth** (the owner: "It's rounding focal length": their
  Canon PowerShot SD800 IS, 4.6 mm, read "5 mm" there; the border already printed 4.6MM). `mmText` in export.js (whole mm
  from 20 mm, a tenth below) is used by both `cameraLine` and `#pinfoline`. The earlier "2.8MM" caption was a typed focal
  length (their new export reads 4.6MM · F/2.8). Test: `tests/shot.spec.js`.

## v1.23.0: lens filters (Filters tab)

- The owner asked "What about filters, like the pro mist?", then picked a small set plus black-and-white filters in their own
  tab, and from the mockup sheet **C** (of A: Tiffen's grades as buttons, B: a slider, C: both) and **Y** (of X: the tab row
  scrolls, Y: tab names smaller so all eight fit). `#tab-filters` after Lens: **Diffusion** chips `#mistkinds` (None, Black
  Pro-Mist `bpm`, Pro-Mist `pm`, CineBloom `cb`), **Strength** `#mistgrades` (⅛ ¼ ½ 1 2; a grade with None picks Black
  Pro-Mist), **Fine tune** slider (`mistAmt`, 0–2, group `filters`, History "Diffusion strength"), **Black and white**
  `#lensfilters` (Yellow, Orange, Red, Green, Blue), Reset filters at the bottom. Settings `mist`, `mistAmt` (0.5),
  `lensFilter`; paste group `filters`, tab dot, help entry. Phones ≤ 440 px: tab buttons `padding: 8px 6px; font-size: 14px`.
- Diffusion (renderer.js `MISTS`, shaders.js `MIST_FRAG`, after darktable's bloom): two small maps like the light map (192
  long, so the glow scales with the picture): the light over 0.5 (×2) blurred narrow (0.8% of the long side) and wide (4%),
  and all the light blurred wide (5%); in the main shader before dehaze `c = c·(1−veil) + veil·scatter + bloom·mix(wide,
  narrow) + lift`. Per grade 1: bpm veil 0.06 / bloom 0.9 / narrow 0.55; pm 0.32 / 0.8 / 0.35 / lift 0.02; cb 0 / 0.9 / 0.65.
  **Set by eye** on the owner's night street photo (Tiffen's test shots couldn't be reached from here); a small light gets a
  small halo (on a 400 px picture with a 10 px light: 8 → 41 just outside, back to 8 by ~45 px). Not in .cube exports.
- Black-and-white filters: RawTherapee's transmissions (`computeBWMixerConstants`: yellow 1/1/0.05, orange 1/0.6/0, red
  1/0.05/0, green 0.2/1/0.3, blue 0/0.05/1), divided by their luminance so a grey keeps its brightness, multiplied into the
  white-balance gains `uWB` (so every map and the film look see it).
  Test: `tests/v123.spec.js`.
- v1.23.1: **a black-and-white filter makes the photo black and white** (the owner picked Yellow on a colour photo with no look:
  "this shit is wrong!", a yellow-green photo; v1.23.0 only tinted colour photos, as on colour film). Now `uBW` is on when a
  lens filter is set and the film look isn't a black-and-white one (`film.mono`; all 36 B&W looks have it); a B&W look takes
  the filtered colours through its own table. Note and help say so. Test: `tests/v123.spec.js`.
- v1.23.2: **the black-and-white filters were far too weak** (the owner, on the tan uniform with a pale yellow tag: "still
  don't seem right"). v1.23.0 weighted the filter by the screen's luminance (blue 7%, red 21%), so Yellow barely moved
  anything (tan 157 → 160). RawTherapee weights an even mix ("Panchromatic" 33/33/33): now `uBWMix` = transmission / its
  sum, used at the B&W step (`c = vec3(dot(c, uBWMix))`, the luminance when no filter) instead of in `uWB`. Patches (B&W
  tick → Yellow / Red): tan 157 → 166 / 179, pale yellow 214 → 222 / 231, blue 126 → 110 / 83. A filter now always makes the
  grey, also under a B&W film look (which gives it its tones and grain). Test: Yellow darkens blue by more than 10.
- v1.23.3: **v1.23.2 stopped photos loading on the owner's iPhone** (Safari and Firefox there: the canvas blank, thumbnails
  blank once opened; Chromium here was fine). The only thing it added to the GPU was one more uniform (`uBWMix`, vec3) in
  the main shader, which was already at 189 rows (counted unpacked); the likely cause is iOS's limit on fragment uniforms,
  so the shader no longer links (not proven: no WebKit here). Fixed by folding the weights into `uBW` (now vec4: x on,
  yzw the mix), back to v1.23.1's size. **Don't add uniforms to MAIN_FRAG**: pack into existing ones; a test in
  `tests/v123.spec.js` fails above 188 rows.
- v1.23.4: **v1.23.3 didn't fix it** (the owner: "Nope same shit"; no "needs WebGL2" alert either, so the shader probably
  wasn't failing to link and the uniform-limit guess was likely wrong). Put back v1.23.1's renderer.js, shaders.js and
  tests exactly (weak B&W filters again) until the real cause is found on WebKit. The v1.23.2 filter change (even mix) is
  still wanted.
- v1.23.5: v1.23.4 brought photos back on the owner's iPhone ("Photos are back!"), but "Filters still suck". The even mix
  again, **in JavaScript only, shader untouched**: `LENS_FILTERS` = (transmission / its sum) / the luminance weight per
  channel, still multiplied into `uWB`, so the luminance the B&W step takes equals the filter's even mix (same numbers as
  v1.23.2: blue patch 126 → 83 with Red). Why v1.23.2-3 broke iOS is still unknown (WebKitGTK here loaded both fine);
  **any change to shaders.js needs the owner to try it on the iPhone before more work goes on top**.
- v1.23.6: **black-and-white colour filters removed** (the owner: "Then remove them"). Their photo DSCF0030 was saved black
  and white by the camera (R = G = B), so no filter could change it ("Filters had zero effect"); to make a colour photo
  black and white there are the film looks. `lensFilter`, `LENS_FILTERS`, `#lensfilters`, its History / paste / README
  entries gone; `uWB` and `uBW` back to their pre-v1.23.0 lines. Shaders untouched. An old edit's `lensFilter` is ignored.
  The Filters tab keeps the diffusion filters. **Don't add colour filters back** unless the owner asks.

## v1.24.0: tablets upright get the panel beside the photo

- The owner, on an iPad held upright (820 × 1180 points): "Layout on iPad needs improvement the work area is to small". Up to
  820 px wide Filmlab used the phone layout (panel under the photo), so the photo got ~370 px of 1180. The owner saw real
  screenshots at that size (Now; A: panel beside the photo; B: photo on top at 60%; C: B with the filmstrip hidden) and
  picked **A**. CSS only, at the end of app.css: `@media (min-width: 600px) and (max-width: 820px)`: `main` columns
  `1fr 340px`, `#panel` in column 2 over both rows with no max-height, the film grid 3 across, `#panel > .tabs` a grid of
  4 × 2 (the eight tabs didn't fit one row at 340 px). Everything else of the ≤ 820 px touch styling stays (bar buttons,
  sticky tabs, `--tabs-h` measured live). Photo area on the iPad 480 × 987, iPad mini (744) 404 × 940; phones (≤ 440)
  unchanged; landscape iPads (> 820) already had the computer layout. Test: `tests/v124.spec.js`.

- v1.24.1: **the 35 mm equivalent for cameras that don't record it** (the owner: the border printed 4.6MM for their Canon
  PowerShot SD800 IS and 23MM for the Fujifilm X100, while the X half printed its equivalent; "People always want to know the
  full frame equivalent"). Those files have no FocalLengthIn35mmFormat. Now `exifFields` (exif.js) sets `focal35est`: the
  camera's crop factor from Lensfun (`cropFactor` in lens.js; also tries with/without "FinePix", X100 1.523 → 35 mm), else
  ExifTool's `CalcScaleFactor35efl` from the focal plane tags (`focal35Estimate`: sensor = pixels / FocalPlaneX/YResolution
  × unit, scale = 43.27 / its diagonal; SD800 4.6 → 28 mm). `cameraLine` prints it rounded; the details read "4.6 mm · 28 mm
  equiv."; `#pinfoline` too. Only shown: never written into the export's FocalLengthIn35mmFormat. A typed focal is used as
  typed. Lensfun is only loaded for the line under the photo when there is a focal length (loading it for every photo
  delayed the History save in `v18.spec.js`). Tests: `tests/shot.spec.js` (fixture `compact.jpg`: SD800 tags made with Pillow).
- v1.24.2: **the X half by its name** (the owner: "can we make the fujifilm x half say FujiFilm X half?"; its files say
  Model "X-HF1"). `BODY_NAMES` / `modelName` in export.js, used by `cameraLine` (border: `FUJIFILM X HALF · 32MM`, capitals
  like all edge printing) and `bodyName` in main.js (details and the line under the photo: "FUJIFILM X half"). The exported
  file's Model tag stays X-HF1. `v18.spec.js`'s History-after-reload test can fail when run beside others (the half-second
  save); it passes alone and in the full suite.
- v1.24.3: **cameras by the name on the body** (the owner: "Be awesome if the said SONY A7 II", "It's annoying that the exif
  data doesn't call it the same name as what on camera"). Lensfun's `<model lang="en">` gives the marketed name for 186 codes
  (ExifTool's Sony table has only codes): `tools/build_cameranames.py LENSFUN_REPO` → `js/cameranames.js` (`"maker|code"`,
  maker's first word, lower case; Sony "Alpha 7 II" written "A7 II"; names that only drop a word of the code, two-name codes,
  Hasselblad's drone bodies left out; `EXTRA` adds the X half). `modelName(model, make)` in export.js, used by `cameraLine`
  and `bodyName`: border `SONY A7 II · 70MM`, details "SONY A7 II". Still only shown and printed: the exported file's Model
  stays ILCE-7M2 (Lightroom and other apps find the camera's profiles by it). Built from Lensfun 87f8212 (27 Dec 2026).
  Test: `tests/v18.spec.js`.
- v1.24.4: **a watermark on a Film tab border** (the owner's name, bottom centre, came out white with a shadow on a Wide white
  border, hardly seen: that border is drawn as part of the picture, so `watermark` took it for photo). `filmBorderOn` in
  export.js gives `watermark` the photo's place inside the border (`geometry(…).border`) and its colour (light → `#333`,
  dark → amber), for plain JPEG/AVIF/WebP and TIFF exports. The thin Black border leaves bottom-placed text on the photo, so
  it stays white there. Test: `tests/v110.spec.js` (Wide white and Instant; fails on the old code). Also asked: a nicer font,
  and a fine-art caption (title + name): mockups A–D sent (Cormorant Garamond, EB Garamond + Allura signature, Jost).

## v1.25.0: fine-art prints

- The owner: "Find a nice font for the watermark too. Or add us a section so we can name the photo and then add our name like
  a fine art print"; mockups A–D (gallery label, centred, signed, modern), picked **B**: white paper, even margin, the title
  centred in Cormorant Garamond italic, under it the name and the year in spaced capitals, `#333`. The watermark font question
  was left open (not changed).
- Export Caption menu `#excap` value `art` ("Fine art print: title, your name · year"), `#exartist` (kept in localStorage
  `exartist`), `#exartnote`. Not on Instagram frames, diptychs, TIFF or HDR; Camera info and Frame color rows hidden; no
  watermark on it (`exOpts`). `frameLayout` mode `art`: margin 0.0632 and band 0.117 of the photo's long side (the mockup's
  52 / 96 px for 822), size = the export's long side. `drawArt` in export.js: title 0.0316, name 0.0146 of the long side,
  spaced by hand (0.28 em; canvas `letterSpacing` isn't in every Safari), shrunk to fit; title at 42% of the band, name at
  69%. Year from the photo's date (typed Taken wins); none without one. Title: a new **Title** box first in the photo details
  (`SHOT_ROWS`, stored with the other typed details, no suggestions list, placeholder "Untitled").
- In the file: XMP `dc:title` (any export with a title) and `dc:creator`, EXIF Artist (315) on a fine-art print. Fonts:
  `fonts/cormorant-garamond-500(-italic).woff2` (Google Fonts latin subset, OFL, in sw.js FILES). Test: `tests/v125.spec.js`.
- v1.25.1: **no Film tab border on a fine-art print** (the owner's Otis print had Wide white on: two white borders, the
  margin doubled; asked "Yes, skip the film border on fine art prints"). `artItem` in export.js: the photo with `noBorder`
  (as the crop view) in `developOne` and `exportSize` when `frame.mode === 'art'`. Test: `tests/v125.spec.js` (Wide white on;
  fails on the old code). Also asked: Lightroom's Color noise reduction: Filmlab's is the Detail tab's, 0 by default, Auto
  sets 20–50 for RAWs by ISO; Lightroom starts RAWs at 25. Offered the same; the owner: "We are good I was just checking".

## v1.26.0: Kodachrome 64 as a dye transfer print

- The owner asked for a dye transfer look "like William Eggleston" (his prints: dye transfers from Kodachrome slides).
  spectral_film_lut 0.20.1 has measured dye transfer dyes but marks them "very experimental", doesn't export them and
  can't load them (absolute densities), and has no way to print a slide by dye transfer; nothing else open does it, so
  `tools/dye_transfer.py` models the process: the slide (its KODACHROME_64, own input step) → three separations (a
  3200 K lamp through Wratten 29 / 61 / 47B shapes, approximated, on Kodak 2238's sensitivity from `kodak_2238.py`),
  each balanced on the slide's grey → masking (each separation's difference from the others × 1.35) → matrices
  (contrast 1.0, soft toe/shoulder, dye ≤ 2.4) → KODAK_DYE_TRANSFER_KODACHROME dyes on the paper base under D65.
  **Grey balance** (the owner said "Publish it with greys balanced" after seeing both): each separation goes through its
  own curve so every scene grey prints neutral (unbalanced, light greys went cyan by 18 levels, shadows reddish).
- Mockups on Kodak's public test photos (kodim03/05/15/23; the owner: the plant photo is "a horrible reference"): A
  straight, B masking 0.35, C masking 0.7 + contrast 1.1; picked **B**. `sfl-kodachrome-64-dye-transfer` "Kodak
  Kodachrome 64 · dye transfer print", kind `print` (Darkroom), ISO 64, grain as Filmlab's Kodachrome 64. Built with
  `--only=sfl-kodachrome-64-dye-transfer` (`DYE_TRANSFER` in build_extra_films.py): every other table unchanged.
  Filter shapes, contrast and masking set by eye, not matched to real prints. 152 → 153 looks, share card remade.
  Test: `tests/v126.spec.js`.
- Also looked at and turned down by the owner ("they all look the same as the rest"): Kodak 5247 (TI0835), Fujifilm
  Natura 1600, Pro 160S, Eterna 500 / Vivid from spectral_film_lut; and Cormorant Garamond on Instagram captions
  ("Nevermind"). Don't offer them again unless the owner asks. Mockup scripts: spectral_film_lut's own prints are much
  harder than the spektrafilm looks; exposure for 18% grey → 117 found by bisection on exp_comp with linear input.
- v1.26.1: **lens correction for the Fujifilm X100** (the owner: "Our lens correction doesn't name the lens on things like Fuji
  x100 or iPhone"). Lensfun has the X100's built-in lens ("X100 & compatibles (Standard)": distortion, TCA, vignetting) under the
  camera "FinePix X100"; the files say "X100", so `findCamera` missed it and `builtInLens` never ran (v1.24.1 fixed the same
  names for the crop factor only). `cameraIn` in lens.js tries both names for both. iPhone: Lensfun has only the XS; HEIC/JPEG
  come corrected by the phone; ProRAW likely carries Apple's own correction in DNG opcodes (not read yet; needs the owner's
  file). Next, asked for: a **lens picker** like Lightroom's (the owner: "Fur sat when we use a Sony mirrorless with an old lens
  from Nikon or Pentax"): mockups first. Test: `tests/shot.spec.js`.

## v1.27.0: pick the lens by hand

- The owner: "in programs like Lightroom you can select a lens for the correction profile why do we not allow that?", "Fur
  sat when we use a Sony mirrorless with an old lens from Nikon or Pentax". Picked mockup **C** (Lightroom's Setup Auto /
  Custom → Make → Model, then Focal length and Aperture boxes), set **per photo** (copied with Paste's Lens group or onto
  ticked photos), **every Lensfun lens listed** (an adapted lens can be any mount), and the pick **written into the export's
  EXIF** ("The selection should also write to the files exif data").
- Settings `lensPick` (id `maker|model|mount|crop` from `lensId`), `lensFocal`, `lensAperture` (0 = the file's, or a prime's
  own from its name, `primeFocal`); paste group lens, tab dot, History names, PRESET_SKIP. `lensList()` in lens.js: makers
  as one name (`makerName`), lenses Lensfun has twice labelled "(full frame)" / "(APS-C)" / "(Canon APS-C)" / mount.
  `lensProfile(meta, pick)` takes the pick and works for JPEGs too (a picked lens applies to any photo; Auto still only
  for RAWs). `lensFor(item)` in main.js works the profile out again when the pick changes (`lensKey`), from ensurePreview,
  so exports get it. EXIF: `withLens` in exif.js (LensModel, FocalLength, FNumber; typed camera details still win).
  Shaders untouched. Test: `tests/v127.spec.js`.

- v1.27.1: **a DNG's own lens correction** (the owner: "Now read Apple's lens correction from ProRAW files"). `inspectTiff` keeps
  OpcodeList1/2/3 (51008/51009/51022, type UNDEFINED) as copied bytes; `dngLensOpcodes` (tiff.js) reads OpcodeList3's
  WarpRectilinear (1) and FixVignetteRadial (3), layout and formulas from the DNG spec 1.4 and Adobe's DNG SDK
  (`dng_lens_correction.cpp`, read from GoPro's gpr copy); `decodeRaw` puts it in `img.meta.dngLens` (JPEG XL and LibRaw paths,
  not the browser/preview fallbacks, which come developed). `dngProfile` (lens.js) fits it to the shader's models in JavaScript
  (shaders untouched): green plane → poly5 (k0 divided out), red/blue ratio → TCA poly3 over the source radius, 1/gain → pa
  vignetting; Kd = Kv = 1 (r = 1 at the corner for a centred optical centre). Tangential terms, off-centre centres and GainMap
  (colour shading, opcode 9) are not applied. Auto uses the file's correction before Lensfun; a lens picked by hand wins. Lens
  tab: "Profile: the camera's own correction, saved in the file by the …". Checked in v1.27.2: the owner's
  ProRAW carries none. Fixture `opcodes.dng` by `tools/make_opcode_dng.py`; test
  `tests/v1271.spec.js` (fit within 0.5 px on a 4032 × 3024 picture, 1% vignetting).
- v1.27.2: **the owner's real ProRAW has no lens correction in it** (iPhone 16 Pro Max, main camera, 24 mm, IMG_2447.DNG, not in
  the repo): IFD0 (preview + colour tags), one SubIFD (the JPEG XL raw: LinearizationTable, NoiseProfile 51041,
  DefaultBlackRender 51110, ProfileGainTableMap 52525) and EXIF; no OpcodeList1/2/3 anywhere. iOS Settings ▸ Camera ▸ Lens
  Correction ("Correct lens distortion on the front and Ultra Wide cameras", on) bakes it in for those two; the main camera
  has no switch. The Lens tab said "No Lensfun profile found… Pick it"; now a linear DNG without opcodes (`meta.linearDng`)
  says it carries no correction of its own (and, from Apple, what that setting does). Test: `tests/v1271.spec.js`.
- Also asked: Super-Takumar 28 / 35 / 105 "missing". Lensfun (87f8212, newest) has 7 Takumars only: Super-Takumar 50 f/1.4 and 55
  f/1.8, Super-Multi-Coated 28 f/3.5 and 400 f/5.6, SMC Takumar 50 f/1.4, 135 f/2.5 (two); no 35 or 105.

## v1.28.0: Apple's tone map for iPhone ProRAW

- The owner said yes to applying Apple's local tone map with a switch, then "Go with your recommendation" after seeing their
  photo four ways (Filmlab, the map only: flat and bright, the map + Apple's tone curve, Apple's own preview) and two places
  (X: a box under Recover blown highlights, Y: "Start from" at the top of Light): **the map and the curve, X, off by default**.
- `gainTableMap` / `profileToneCurve` in tiff.js read ProfileGainTableMap (52525, UNDEFINED, in the raw SubIFD, the file's byte
  order: points V, H; spacing V, H, origin V, H as doubles; points N at byte 40; five input weights at 44; gains from 64) and
  ProfileToneCurve (50940, FLOAT pairs, in IFD0; `inspectTiff` now reads FLOAT tags). Layout and order from MOD-ISP (MIT,
  KaranpreetRaja/modisp, after the DNG SDK): linear ProPhoto → map (place on the grid from pixel centres in the stored picture,
  weight = weights · (r, g, b, min, max) × 2^BaselineExposure clipped 0..1, index weight × N, trilinear) → × 2^BaselineExposure,
  clip 0..1 → curve by RGBTone (max and min through the curve, the middle kept in its place) → linear sRGB. Done in
  `decodeLinearJxl` (`appleLook`) while the tiles are put together, so **shaders untouched**; such a decode has `baseEV` 0 (the
  exposure is in the look) and `toneMap: true`. The Exposure slider and the rest then work on that result (not exactly Adobe's
  order, where exposure comes before the curve; that would need the curve in the shader).
- Setting `appleTone` (false), Light tab box `#appletone` in `#appletonerow`, shown when `img.meta.toneMap` (the file has a map);
  main.js `decodeOpts` / `sameDecode` (recover and the tone map together) in `set`, `after`, `redecode` (the other decode kept in
  `item.alt`; `baseEV` only carried over when both decodes are the same kind), `ensureFull`, `ensurePreview` (twins), `fixSig`,
  denoise and depth keys; export.js decodes with it and reuses the zoomed full size only when it matches. History "Apple's tone
  map", Paste with Light. Only for ProRAW saved as JPEG XL (the path that reads the tags); ProfileGainTableMap2 (52544) isn't read.
- The owner's IMG_2447.DNG (48 × 64 points, N 257, weights ≈ 0.012 / 0.042 / 0.004 / 0 / 0.058, gains 0.12–1.87; a 257-point
  curve): mean difference from Apple's preview 11.7 levels (20.7 without), middle grey 142 vs Apple's 131; a little deeper blacks
  and less warmth than Apple's. Fixtures `tonemap-jxl.dng` (straight curve) and `tonemap-curve-jxl.dng` by
  `tools/add_tone_map.py` (gain 2 → 1 across the stored picture). Test: `tests/v128.spec.js`.

## v1.29.0: Highlights, Shadows and Clarity on each mask

- Item 2 of the owner's list. The owner picked layout **A** (of A: one list, B: under Light and Color headings, C: behind a More
  button): the Local tab's mask sliders are Exposure, Contrast, **Highlights, Shadows, Clarity**, Temperature, Saturation
  (`MASK_SLIDERS` in main.js; mask keys `highlights`, `shadows`, `clarity`, −1..1). **No new uniform**: renderer.js packs the
  three into the unused `uMaskB.w` as 8-bit steps (`q8(v) = round(v·127) + 127`; hl + sh·256 + cl·65536, exact in float32);
  shaders.js unpacks per mask into `loc2` (weighted by the mask and its range like `loc`) and adds it to `uHighlights`,
  `uShadows` and `uClarity` where those already act. The mid blur (`uMid`) is made when any mask has clarity. Checked on the
  owner's X100 window photo (IMG_2344.RAF, not in the repo): mask Shadows lifts as much as the main Shadows slider.
  **A shaders.js change: the owner tries it on the iPhone before more shader work.** Test: `tests/v129.spec.js`.
- Dehaze, sharpness and noise per mask would need more room (later).

## v1.30.0: even out a roll

- Item 4 of the owner's list (item 3 shelved first, see below). The owner picked mockup **B** (of A: a button in the photo
  bar, B: A + a box to choose what to match, C: in the Light tab under Auto). `#matchsel` "Match to this photo" in the
  library bar (shown with ticked photos) → `#matchdlg` "Match N ticked photos to this one", **Exposure** `#matchexp` and
  **White balance** `#matchwb` (kept in localStorage `matchwhat`; Match disabled with neither), Cancel / Match. The photo on
  screen is the reference and is never changed; only ticked photos besides it; none: a toast says how.
- `meter` / `matchTo` in auto.js: the preview's samples before sliders (as Auto). Exposure = the reference's Exposure +
  log2 of the log-average luminance ratio. Temperature and Tint solved exactly through `wbGains` (red 2^(0.6 t), blue
  2^(−0.6 t), green 2^(−0.4 tint)) from each photo's channel means over pixels neither black nor clipped, measured at the
  reference's brightness and again after each correction (3 rounds; a cast moves pixels across the clipping line). On the
  fixture (`sample-under.jpg`: sample.jpg a stop under, gains 0.85 / 1 / 1.2): +1.04 EV, temp +0.41 (true 0.415). Auto white
  balance's own estimate missed most of that cast (its colour cut left the cast pixels out), so it isn't used.
  Sets only normal slider values: one History step per photo, no shader change. Works by the whole picture, so a frame of
  a different scene can be matched too far (help says to leave it unticked). Not yet checked on a real roll of the owner's
  (asked for 4–6 frames). Test: `tests/v130.spec.js`.
- **Item 3 (match a look from a reference photo) shelved**: mockups on the owner's photos with Kodak references, three ways
  (Reinhard 2001 full, MKL (Pitié & Kokaram 2007) full, Reinhard colours only; color-matcher by hahnec is GPL-3, so a port
  from the papers): "it didn't appear to improve anything". It copies a look rather than improving one; try again only with
  references the owner wants to copy. Scripts in the session scratchpad only.

## v1.31.0: film format

- Item 5 of the owner's list. Mockups on the owner's X100 window photo (CineStill 800T, grain and halation 160%); the owner
  picked **B** (of A: buttons, B: a menu) above Grain, **no crop** (grain and glow only), and added 6×9 and 8×10. Setting
  `format` ('35' default; `FORMATS` / `FORMAT_ORDER` in renderer.js: half, 35, 645, 66, 67, 69, 45, 810, each `k` = its
  diagonal / 43.27 mm; numeric-looking keys, so the menu uses FORMAT_ORDER, not the object's order). `#s-format` in
  `.formatrow`, made in main.js before the Grain slider, off without a look; Film tab dot, Paste's film group, Reset Film,
  History "Film format", export comment "Film format 6×7".
- renderer.js only, **shaders untouched**: grain size ÷ k, and grain under the 0.3 px floor fades (× fine / min(base, 0.3),
  so 35 mm is exactly as before); the halation blur ÷ k; for k > 1 with halation on, the glow gets its own light map up to
  4× finer (`lightBig`, `glowBig`), as the narrower halo is under one texel of the 192 px map. Measured on a grey field with a
  bright square (1200 px): grain sd half 3.4 / 35 mm 2.4 / 6×7 1.2 / 8×10 0.55; glow 14 px out 56 / 35 mm vs 3.4 / 6×7.
  Test: `tests/v131.spec.js`.

## v1.32.0: print sizes

- Item 1 of the owner's next list. Mockups in the Export dialog on the Super Chix photo; the owner picked **A** (For print…
  in the Size menu, of C: its own row), **both fits** (Fill first, the default), **every size** (adding 8.5×11, 12×18,
  8×8) and **yes**: a fine-art print goes on the chosen paper. `#exsize` value `print` → `#expaper` (`PAPERS` in export.js:
  4×6, 5×7, 8×8, 8×10, Letter, 11×14, 12×18, 16×20, A4, A3) and `#exfit` (fill / whole), both kept in localStorage;
  `exOpts().print`, `maxLong` Infinity. Not for diptychs or HDR JPEG (the note says so).
- export.js: the file is the paper at `PPI` 300, turned the way the photo is (`paperPx`). `printLayout`: fill = the photo drawn
  covering the paper (`virt`) and only the paper's piece rendered (renderer.js `part`: the tiled readback maps w × h onto that uv
  rect of the virt-sized output, so grain is sized for the whole photo; JS only, shaders untouched); whole = in a white margin of
  5% of the short side (`onPaper`, 8-bit or 16-bit); a caption / fine-art frame gets `long` so it fits the paper, then goes in
  its middle (Fit is disabled then). EXIF X/YResolution = 300 (`f.ppi`; TIFF already wrote 300), JFIF density 300 dpi
  (`withPpi` in exif.js). `exportSize` and the preview (`printScale`) follow; the size line reads "2400 × 3000 px · 8 × 10 in".
- `printNote` in main.js: `printPpi` = the photo's own pixels (after AI upscale if it runs) per printed inch; ≥ 285 "will print
  sharp", ≥ 200 "sharp at arm's length" (green), under 200 amber with the biggest paper it prints at 200+ and AI upscale 2×
  when the photo is ≤ 9 MP. On the owner's 12 MP photo: 8×10 fill 378 ppi, 16×20 189 (suggests 12×18). Test: `tests/v132.spec.js`.

## v1.33.0: push and pull processing

- Item 2 of the owner's next list. Mockups on the owner's photos (Tri-X on the X100 window, Portra 400 on Super Chix): the
  first strength was too weak to see ("a +2 and above should be noticeable"); of X (strong) and Y (stronger) the owner asked
  which is most realistic and took X, **gentler on colour film**, with **muddy, cool shadows** when colour is pushed. UI **B**:
  a row of buttons (−2 −1 Normal +1 +2 +3, `#pushsteps` in `.pushrow`, under Film format) and a line `#pushnote` saying what it
  means for the look ("Push +2: shot at 1600, developed longer…", from the look's `iso`). Setting `push` (0), needs a look,
  Film tab dot, Reset Film, Paste's film group, History "Push / pull".
- renderer.js only, **shaders untouched**: `devOf(st, film)` gives amounts added to the existing Contrast, Blacks, Shadows,
  Highlights and Saturation uniforms and to the grain's amount and size; each stop pushed counts u + u²/2 (1.5, 4, 7.5).
  B&W: contrast +0.22 a unit (Tri-X's contrast index 0.56 → ~0.8 at +2), blacks −0.08, shadows −0.05, grain +35%, size +8%.
  Colour: two thirds of the contrast and blacks, highlights held (−0.02), saturation +0.05, and `gradeFor` adds a blue-cyan
  cast (205°, 0.035) and a lift (0.03) a unit to the grading's shadows (chroma added as vectors to the photo's own grading).
  Pulled, a stop: contrast −0.3, blacks +0.1, shadows +0.15, highlights −0.12, grain −25%. Brightness is left to Exposure.
  Set by eye from published behaviour (not measured curves). Test: `tests/v133.spec.js`; the loupe test in `ux.spec.js` now
  scrolls Grain into view (the row put it below the fold at 768 px).

## v1.34.0: expired film

- Item 3 of the owner's next list. Mockups on the owner's photos (Portra 400 on Super Chix with a magenta and a green cast,
  Tri-X on the X100 window; Fresh, ~5, ~15, ~30 years). The owner picked **A**, buttons by age (of B: a slider in years),
  a **random cast** ("more realistic") and **yes** to the expiry year in the caption; strength left to me ("I have no idea"):
  kept as mocked up. `#expsteps` in `.pushrow.exprow` under Push / pull, a die `#dice-cast` beside "Expired" (off when Fresh or
  on a B&W look), `#expnote` ("Expired about 15 years: … a magenta cast. The die rolls another cast."). Settings `expired`
  (0 / 5 / 15 / 30) and `castSeed` (null; `ownFx` gives one when Expired is turned on, `newSeed`); both in Paste's film group
  (a roll can share a cast), presets drop `castSeed`, Reset Film, History "Expired film" / "Expired film cast".
- renderer.js only, **shaders untouched**: `withExpired` adds to `devOf` per level (5 → 1, 15 → 2, 30 → 3): contrast −0.12,
  blacks +0.1, shadows +0.05, highlights −0.05, saturation −0.1 (colour), grain ×(1 + 0.3), size ×(1 + 0.06); `gradeFor` adds a
  fog lift 0.08 to the grading's shadows and, on colour film, the cast: `castOf(seed)` → magenta 300–335° (35%), green 110–150°
  (30%), cyan 175–200° (20%), yellow-brown 38–58° (15%), strength 0.8–1.2; 0.12 a level in the shadows, 0.05 overall. Set by eye
  (about a stop of fog and lost speed a decade). Caption: export.js `printedFilm` (exported for the test) adds " · exp. YEAR",
  the year taken (typed Taken, else the file's date, else its modified date) less the years; diptychs too. Test:
  `tests/v134.spec.js`. `v14.spec.js`'s reload test failed once in the full run under load and passed alone twice.

- v1.34.1: **every print size the local shops sell** (the owner sent a screenshot of CVS / Walgreens / Walmart's sizes: "Make
  sure we cover these"). `PAPERS` in export.js now has `group` (`PAPER_GROUPS`, the menu's optgroups as in their list: Wallets
  and small 2×3, 2.5×3.5; Standard and digital ratios 4×5.3 (true digital 3:4, 4 × 16/3), 4×6, 5×7, 6×8, 8×10, 8×12; Squares
  4×4, 5×5, 6×6, 8×8, 12×12; Posters and panoramic 11×14, 12×16, 12×18, 16×20, 20×24, 20×30, 24×36, 8×20; Office paper Letter,
  A4, A3) and its own `ppi`: **200 from 20×24 up** (24×36 at 300 would be 78 MP; at 200 it is 35 MP), else 300 (`paperPpi`, used
  by `paperPx`, the EXIF / JFIF / TIFF resolution, the preview's scale, `printPpi`, the note and the inch readout). "Mini
  prints" and the 4-wallets-on-a-4×6 sheet were left out (no one size). Keys kept, so saved choices stay. Tests: `v132.spec.js`.

## Ideas to work on next (none started; mock up and ask first)

- **The owner's to-do list (January 2027, "add them all to the list to do and begin work")**, from "what would take us to
  the next level", in this order:
  1. Colour and brightness range masks: **already in** (Local tab ▸ Range, `uMaskR`, since before v1.19); suggested by mistake.
  2. **More sliders per mask**: highlights, shadows, clarity **done in v1.29.0**; dehaze, sharpness, noise later.
  3. **Match a look from a reference photo**: mocked up, **shelved** (v1.30.0 note); again only with the owner's own references.
  4. **Even out a roll**: **done in v1.30.0**; to check on a real roll of the owner's.
  5. **Film format**: **done in v1.31.0** (half frame to 8×10, grain and glow only).
  6. **Colour from a ColorChecker**: a camera profile from a photo of a colour target (open methods: dcamprof, ArgyllCMS). **Waiting**: the owner has no chart (January 2027). The rest of the list is done or dropped.
  7. ~~HDR merge~~ and 8. ~~Panorama stitching~~: **dropped** by the owner (January 2027: doesn't bracket or shoot
     overlapping frames; one RAW with Shadows / Highlights / Recover covers it). Don't offer them again unless asked.

- **The owner's next list (January 2027)**, picked from nine ideas, in this order (mock up each on the owner's photos first):
  1. **Print sizes**: **done in v1.32.0**.
  2. **Push and pull processing**: **done in v1.33.0**.
  3. **Expired film**: **done in v1.34.0**. The whole next list is done.
  Not picked (don't push them): film edge border, date stamp, Instagram carousel split, Dehaze / Sharpness / Noise per mask,
  vintage lens character, albums.

- **Scanner support**: **on hold** (the owner said no for now, December 2026). If it comes back: ask what they scan with
  before building.
  Possible parts:
  - Apply the table (LUT) kind of ICC profile that scanners write; today only matrix profiles are applied.
    Borrow from an open CMS: lcms2 has WASM builds.
  - Raw scanner files: VueScan / SilverFast raw DNG and 16/48-bit TIFF straight into Film negatives.
  - A scanned strip or sheet split into frames automatically (one photo per frame), building on **Find picture**.
  - Better negative inversion for scans: per-roll film base, dust removal from an infrared channel when the
    scan has one.
  - Driving a scanner from the browser isn't possible (no TWAIN/SANE in browsers); files come from the
    scanner's own software.
- **Desktop app** for Linux, Mac and Windows: talked through in December 2026 and **shelved** by the owner (the web
  app works well; Chrome/Edge already install it as an app). If it comes back: an Electron shell (same Chromium
  as the tests) loading the same files unchanged, with desktop-only extras behind `window.filmlabNative`. Worth it
  only for what a browser can't do: real files and sidecars beside the originals, more memory for 45–60 MP
  exports, multi-threaded WASM (needs COOP/COEP headers GitHub Pages can't send), AI models kept on disk, and
  driving a scanner (SANE / ImageCapture / WIA). Costs: code signing (Apple $99/year, Windows signing), installers
  built by GitHub Actions, a release step in the publish routine. Ask first what it's for and who it's for.
- Export presets (save a set of export options under a name) and sharing a look as a link (the edit's settings in
  the URL): **on hold**, the owner said no for now (December 2026). Don't propose them unless the owner brings them up.
- **New film stocks: check spektrafilm** (https://github.com/andreavolpato/spektrafilm, Andrea Volpato). It is a
  spectral film → print → scan simulation from datasheets, and it's where new stocks will show up: the author is running
  votes on which datasheets to digitise next. Checked December 2026: still 0.3.4 (last commit 7 June 2026), the version
  `tools/build_extra_films.py` used, and all 28 of its profiles are already in Filmlab, either directly (`spk-*`, source
  `spektrafilm`) or through M-Film (`mfilm-spektrafilm`). When it gets new profiles, add them to the lists in
  `build_extra_films.py` (MORE / VISION3 / PAIRINGS) and rebuild (Python 3.13; `pip install -e <checkout>`).
  Licences: the code is GPLv3, so use it only to bake the tables and never copy it into the app. The profiles and
  LUTs made from them are CC BY-SA 4.0: keep the README credit and add to `data/licenses/EXTRA_FILMS.txt`.
  Its grain, halation and coupler diffusion are spatial effects that a LUT can't carry; Filmlab applies its own.
- From AUDIT.md, left for later: smaller start-up work on phones; films.png as lossless WebP; full-size export
  of 45–60 MP RAWs on older phones may run out of memory.
- **Wide-colour (Display P3) export: decided against** by the owner (December 2026). The pipeline is sRGB from decode
  on and the film looks are sRGB tables, so it would mean moving the whole pipeline to a wider space for a gain only
  on photos without a film look. Don't propose it again unless the owner brings it up.
