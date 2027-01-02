# Filmlab

A simple photo editor that runs in your web browser. It edits RAW and JPEG files and comes with 153 film looks, including Kodak's Vision3 cinema films and Aerochrome, including Fujifilm's in-camera simulations, plus any `.cube` or HaldCLUT look you add yourself.

- **Private:** photos are decoded and developed on your own device. Nothing is uploaded.
- **Non-destructive:** your originals are only ever read. Edits are slider values, remembered in this browser (IndexedDB) and re-applied when you open the same file again. Export writes a new JPEG.
- **RAW, JPEG and TIFF:** Canon, Nikon, Sony, Fujifilm (incl. X-Trans), Olympus, Panasonic, Pentax, Ricoh, DNG (phones, including iPhone ProRAW saved as JPEG XL) and more, via LibRaw (JPEG XL linear DNGs via jxl-oxide). JPEG/PNG/WebP via the browser. 8- and 16-bit TIFF via UTIF. HEIC/HEIF (iPhone photos, Fujifilm HIF) via the browser where it can (Safari), otherwise libheif, with the file's colour profile (Display P3) applied.
- **Auto:** one switch sets exposure, highlights, shadows, contrast, whites, blacks, vibrance and lens correction; click it again to undo just those (sliders you moved since keep your change). There is a separate **Auto white balance** button.
- **Lens correction:** automatic, from the Lensfun database (distortion, vignetting, color fringing) for about 1,500 lenses, plus manual sliders. A DNG that carries its own correction (iPhone ProRAW, other phones) gets that one. Or pick the lens by hand (Setup: Custom, then Make and Model, as in Lightroom) for an adapted lens or a file that doesn't name its lens; the picked lens goes into the exported file's details.
- **Themes** (⚙ Settings): Contact sheet (white proof paper, red grease pencil, the looks as negative frames), Viewing booth (neutral grey with the photo on an 18% grey surround), Safelight, Orange mask and Classic. Auto follows the device's light or dark mode.
- **Your photos come back:** reload or reopen Filmlab and the library is as you left it, on the same photo. A folder opened in Chrome or Edge is remembered as the folder (the browser asks once more to read it); other photos, and all of them in Firefox and Safari, are copied into the browser's private storage (OPFS) on the device. ⚙ Settings turns it off.
- **Lens filters** (Filters tab): diffusion filters, **Black Pro-Mist**, **Pro-Mist** and **CineBloom**, in Tiffen's grades (⅛ to 2) with a Fine tune slider between them.
- **AI denoise** (Detail tab): NAFNet, the model darktable uses, run on the device with darktable's preparation (768 px tiles); a slider mixes it with the original. WebGPU when the browser has it, otherwise the processor. Results are kept, so each photo runs once.
- **Remove objects** (Local tab): paint over something and MI-GAN fills it in, on the device. Works at any export size.
- **Lens blur** (Detail tab): background (and foreground) blur by distance from an AI depth map (Depth Anything V2 Small), focus found by itself, tapped or set with a slider; **Show focus** marks the sharp zone in green with focus-peaking outlines and follows the sliders live; done in linear light in depth layers so edges stay clean. The blur runs on the graphics card (WebGL 2) and follows the sliders live; without one it runs in a worker. The depth map is kept in the browser, so the photo opens quickly next time.
- **+ Object** (Local tab): tap a thing and SlimSAM (Segment Anything) selects it as a mask; **Tap a thing to remove it** does the same for Remove objects.
- **AI upscale** (Export): 2× or 4× with Real-ESRGAN (realesr-general-x4v3), on the device, up to 36 MP.
- **Open a folder:** on a computer, **Open folder** (or drop a folder on the window) opens every photo in it and in the folders inside, in folder order.
- **Grid view:** **Grid** (or `G`) shows the library as large pictures to sort a folder: pick, rate, reject, arrow keys; double-click or Enter to edit.
- **Contact sheet:** the selected photos as numbered frames on strips of film, with the film's name on the edge, 36 small or 12 large frames to an A4 sheet (JPEG).
- **Film test:** a contact sheet of one photo in many film looks, one look to a frame, without making virtual copies: your ★ Favorites, one group, looks you tick, or all of them. Only the film changes; the rest of the edit stays the same.
- **Lightroom presets:** **+ Import Lightroom presets** takes `.xmp`, `.lrtemplate` or a `.zip` of them and maps their settings onto Filmlab's sliders (light, colour, HSL / B&W mix, tone curve, colour grading, vignettes); what has no match is named.
- **Film format:** Half frame, 35 mm, 645, 6×6, 6×7, 6×9, 4×5 or 8×10: the look's grain and halation sized for that negative (by its diagonal against 35 mm), finer and tighter on bigger film.
- **Push / pull:** Pull −2 to Push +3 in development: more contrast, deeper shadows and heavier grain per stop pushed (colour film gentler, with muddy, cool shadows), flatter with finer grain when pulled.
- **Expired film:** about 5, 15 or 30 years past the date: fogged blacks, faded contrast and colour, more grain, and on colour film a random cast (magenta, green, cyan or yellow-brown) with a die for another; the caption prints "· exp. YEAR".
- **Film search:** type part of a name, ISO or group (`trix`, `portra 400`, `cinema`) above the groups, or press `/`.
- **Batch:** open many photos, copy one photo's edits and paste them onto the selected ones, run Auto on all of them, and export them together as a .zip.
- **Where exports go:** Chrome and Edge on a computer can save into a folder chosen once and remembered, or ask where each time (the Save dialog), as separate files; elsewhere they download (several as a .zip), and phones can share them (on an iPhone, Save to Files picks the folder). The screen stays on while an export runs (Wake Lock).
- **Film looks:** 153 built in, in 9 groups: color negative, slide (including Kodachrome 25, modelled from Kodak's data sheet), black & white (including Kodak Plus-X 125, Tri-X and T-MAX, modelled from Kodak's datasheets; Panatomic-X, Verichrome Pan, Technical Pan and Recording Film 2475 as approximate looks from Lightroom recipes), instant (Polaroid, Fuji FP-100C/3000B), cross-process, cinema (Kodak Vision3 50D, 250D, 200T and 500T, each printed on Kodak 2383 or 2393 print film, CineStill, and the black-and-white Eastman Double-X 5222, also on its 2302 release print, and Kodak Panchromatic Separation Film 2238, modelled from Kodak's datasheets), darkroom (Portra 400, Ektar 100 and Gold 200 printed warm, cool or soft with a pre-flash, and on other papers: Supra Endura, Crystal Archive, Endura Premier, Ektacolor Edge; and Kodachrome 64 as a dye transfer print, modelled step by step), infrared (Kodak Aerochrome, HIE, Rollei Infrared) and Fujifilm camera (the cameras' own film simulations, under the cameras' names: PROVIA/Standard, Velvia/Vivid, ASTIA/Soft, Classic Chrome, PRO Neg. Hi/Std, ACROS and Monochrome with Ye, R and G filters, Sepia). Each look is in one group only. Each has strength, grain and glow sliders.
- **Your own looks:** **+ Add your own LUT** takes `.cube` files and HaldCLUT `.png` images, for example from [G'MIC's color presets](https://gmic.eu/color_presets/) or RawTherapee's Film Simulation Collection. They are converted in the browser into the same kind of table as the built-in looks and kept in this browser only.
- **Crop**: the frame fills the view and you drag the photo under it to frame it, as in the iPhone's Photos app; its edges and corners crop more or less, freely or at a ratio (3:2, 4:3, 1:1, 4:5, 16:9…, tap again to turn it); rotate, flip, straighten. The rest of the picture shows dimmed around the frame.
- **Zoom:** Fit / 100% buttons, double-click, mouse wheel or pinch; drag to pan. On a phone, swipe the photo to go to the next or previous one.
- **Looks:** Random picks one from the group shown; Recent keeps the last nine; rest the mouse on a look (or press and hold on a phone) to try it on the photo before picking it. Tap a slider's number to type a value. A 100% loupe while dragging Grain, Sharpening, Noise reduction or Texture. On a phone: hold the photo for the original, two-finger tap to undo, double-tap to zoom, drag sideways on a slider's number for single steps; on a computer Shift while dragging a slider for finer steps. **Compare with another look** side by side. **Copy** the finished picture (Ctrl/⌘+C) and **paste** a picture to open it. **Draw a level line** (Crop) or twist two fingers to straighten. **Rate and move on** (Settings). **Search the help**: matches lit where they are, ‹ › to step through.
- **Library:** a ✓ on photos already exported, and Show ▸ Not exported yet; pinch (or a slider) for bigger or smaller pictures in the grid. At 100% the full-resolution picture is used.
- **Detail:** luminance and color noise reduction, and sharpening. Auto sets them from the ISO for RAWs. Best judged at 100%.
- **DNG baseline exposure:** a DNG's BaselineExposure (how much brighter its maker means it to be: about +1.6 EV for iPhone ProRAW) is applied, as Lightroom does, so a ProRAW opens about as bright as the iPhone shows it. **Apple's tone map** (Light tab, off by default): an iPhone ProRAW can also be developed with the local tone map and tone curve the iPhone saved in it, close to how Photos shows it.
- **Highlight recovery** (Light tab): rebuilds clipped highlights from the channels that are not clipped (LibRaw's highlight mode 5). Auto turns it on when a photo has clipped areas.
- **Masks** (Local tab): up to 6 brush, sky, subject, object, linear gradient and radial gradient masks, each with its own exposure, contrast, highlights, shadows, clarity, temperature and saturation. Drag the handles on the photo; **Paint** / **Erase** adds to or takes away from any filter. **Sky** and **Subject** (people, animals) are found by a small AI model (SegFormer-B0) that runs on the device; it downloads once.
- **Clarity** and **Dehaze** (Light tab).
- **Film negatives** (Color tab): a photo of a colour or black-and-white negative becomes a positive without the orange mask; pick the film base for the best colour. **Find picture** (Crop tab) crops off the film edge round it.
- **Light leaks** (one to three edge glows, corner flares or bands, in varied colours) and **dust and scratches** (specks, hairs, scratches along the film) (Film tab): each photo gets its own random pattern, and a die beside each slider rolls a new one.
- **Snapshots**: named versions of one photo's edit to go back to.
- **Auto straighten** (Crop tab), **watermark** on export, and **Paste** that asks which edits to use.
- **Histogram** with clipping warning: the triangles light up when shadows or highlights clip; click the button (or press `J`) to paint clipped areas red and blue on the photo.
- **Favourites and presets:** star a film look to put it under ★ Favorites. **+ Save as preset** keeps the current sliders as a one-click preset (right-click or long-press a preset to delete it).
- **Ratings and filter:** 1–5 stars or reject (✕) per photo, filter the library by rating. Keys: `0`–`5`, `X`, `←`/`→` for the next photo, `Z` zoom.
- **Sort and search the library:** by capture time, name, rating or camera; a search box matches file name, camera, lens, film look, keywords and caption, with ranges (`iso>1600`, `iso:200-800`, `mm>70`, `f<2.8`, a year). Camera details are read from each file's header with exifr.
- **Keywords and caption** per photo, kept with the edits, written into exported JPEGs as XMP (`dc:subject`, `dc:description`) and EXIF ImageDescription; keywords already in a file (XMP, IPTC) are picked up.
- **History list:** the last 50 steps of the edit, kept after a reload; tap one to go back (or forward) to it, × deletes one step and keeps the later ones.
- **Texture** (Light tab): medium-fine detail up or down (a band between sharpening and clarity), with a noise threshold.
- **White balance in kelvin for RAWs:** the temperature reads and takes kelvin, worked out from the camera's as-shot multipliers and colour matrix (LibRaw) against the Planckian locus; Lightroom presets with a kelvin white balance apply to RAWs.
- **Auto perspective:** makes nearly upright lines upright (like Lightroom's Upright, Vertical): edges from a Scharr structure tensor, vertical keystone and level fitted together by reweighted least squares.
- **Instagram export:** 1080 px wide, as shot (a border only when Instagram, which keeps 1.91:1 to 3:4, would crop it) or the whole photo in a white or black 3:4 (1080 × 1440) or 4:5 (1080 × 1350) frame.
- **Film simulation from the camera:** a Fujifilm RAF says which film simulation the camera was set to (Provia, Velvia, Astia, Classic Chrome, Pro Neg., Acros, Monochrome with its colour filter, Sepia). Its look goes first among the film looks, marked **IN CAMERA**; tap it to use it.
- **Caption border:** an export option that puts the photo in a white or black border with FILMLAB on the left and the film look on the right, in capitals like a film's edge printing (amber on black, dark grey on white).
- **Print sizes:** Export → Size → *For print…*: every size CVS, Walgreens and Walmart print (2×3 and 2.5×3.5 wallets, 4×5.3, 4×6 to 8×12, squares 4×4 to 12×12, posters 11×14 to 24×36, 8×20 panoramic), Letter, A4 or A3 at 300 ppi (posters from 20×24 at 200), filling the paper or whole in a white margin (a fine-art print on that paper), the print size written into the file (EXIF and JFIF), and a line saying whether the photo has the pixels to print sharp.
- **Export preview:** the Export dialog shows the file as it will come out and its size in pixels, updated as the options change; ‹ 1 of N › steps through the files of a bigger export.
- **Half-frame diptych:** an export layout that puts two photos side by side, each cut to an upright 3:4 (drag a photo on the Export preview to choose which part), as a half-frame camera does, in a black or white border with FILMLAB, the frame numbers (`HALF FRAME · 1 / 1A`) and the film under them (on two films, each under its own photo), each photo's camera info along the top edge if wanted. Selected photos go in pairs in the order you tick them; ⇄ on the preview swaps a pair.
- **Camera info border:** a second export option: the camera, focal length, aperture, shutter speed and ISO from the EXIF (e.g. `FUJIFILM X100 · 23MM · F/9 · 1/750 · ISO 200`), in the middle of the caption line, or on its own (camera left, settings right).
- **Photo details:** a line under the picture with the camera and its settings; tap it for the file, its size, the lens, the date, flash and white balance, and the place with a map link (shown only on the device, never exported).
- **RAW + JPEG pairs:** a shot that is here as a RAW and a JPEG of the same name shows once, as the RAW (a button shows both). RAWs whose camera preview is black and white get a colour grid picture developed by Filmlab.
- **Film cameras and scans:** type the camera, lens, aperture, shutter, ISO, film and date in the photo details, or for a whole roll at once (**Roll details…**). They go on the export's border and into the exported file's camera details; the original isn't changed.
- **Metadata:** exported files (JPEG, AVIF, WebP and 16-bit TIFF) keep the camera, lens, exposure and date EXIF of the original (not its GPS location), and say how they were made: the film look and the edits in plain words go into the EXIF User Comment (e.g. `Filmlab: Kodak Ektar 100; Exposure +0.50 EV`) and into XMP as `filmlab:Film` and `filmlab:Edits`.
- **Installable and offline:** in Chrome/Edge an **Install** button adds Filmlab as an app (opens photos with *Open with*). After the first visit it works without a network.
- **Tone curve** (Light tab), **color mixer** with hue, saturation and luminance for 8 colors (Color tab, done in OKLab), and **Pick white**: tap something white or grey to remove a color cast.
- **Share on phones:** Export → *Share…* sends the photos straight to Photos, Messages or any app (Web Share API).
- **Back up / Restore** (in Help): all edits, ratings, presets, favorites and your LUTs in one file, to move between computer and phone.
- **Color grading** wheels for shadows, midtones, highlights and the whole picture, with blending and balance (older split toning shows on them). **Black & white** with the colour mixer as the B&W mix. **Vignette** after crop (amount, midpoint, roundness, feather).
- **Even out a roll** (library bar): **Match to this photo** gives the ticked photos the exposure and white balance of the one on screen (metered like Auto; the same idea as Lightroom's Match Total Exposures).
- **Range masks:** limit any mask to a brightness range or to one colour picked from the photo.
- **Export the look as a .cube LUT** for video editors (DaVinci Resolve, Premiere, Final Cut): the colour of the edit, without crop, filters, grain or vignettes.
- **Split toning** (older edits), **perspective correction** (vertical / horizontal), **spot removal** (tap a spot; a matching nearby patch covers it, brightness-matched), **borders** (Film tab: thin/wide white, black, instant, square).
- **Compare**: a split view, original left and edit right, with a draggable line.
- **Virtual copies**: several versions of one photo, each with its own edits.
- **Export options**: any size; JPEG, **HDR JPEG** (Ultra HDR / ISO 21496-1 gain map: highlights up to 2 stops brighter on HDR screens, an ordinary JPEG elsewhere), **AVIF**, **WebP** or 16-bit TIFF; output sharpening for screen or print, a file name pattern ({name} {film} {date} {n} {copy}).
- **TIFF color profiles**: matrix/curve ICC profiles (Adobe RGB, ProPhoto, Display P3…) are applied.
- **Help:** the **?** button (or the `?` key) explains everything in the app.
- Undo/redo. Hold **Before** (or `\`) to compare.

## Versions

Filmlab uses version numbers like `v1.2.3`: the last number goes up for fixes, the middle one for new features, the first one for big changes. The number is in `index.html` (`.ver`) and in `sw.js` (the offline cache name); change both together.

## Run it

It is a static website with no build step. Browsers won't run it from `file://`, so serve the folder:

```bash
python3 serve.py
```

Then open http://localhost:8000. (`serve.py` is `python3 -m http.server 8000` that tells the browser not to cache, so a new version shows up on a plain reload. The version (e.g. v1.0.0) is next to the Filmlab name and in Help.) **Online:** https://dwnickerson.github.io/FilmLab/ (GitHub Pages, from `main`). Open it on your phone and use *Add to Home Screen* (iPhone: Share menu in Safari; Android: Chrome menu → Install app).

You need a browser with WebGL2: any current Chrome, Edge, Firefox or Safari (desktop, iOS 15+, Android).

## Tests

[Playwright](https://playwright.dev) drives a real browser through the app, and [axe-core](https://github.com/dequelabs/axe-core) checks text contrast. [AUDIT.md](AUDIT.md) has the last full check of accuracy, speed and accessibility against outside tools. You need Node.js. The first time:

```bash
npm install
```

```bash
npx playwright install chromium
```

Then, before publishing a change:

```bash
npm test
```

It starts its own server and takes about two minutes. `tests/app.spec.js` covers:
- opening a JPEG and a TIFF
- film looks and undo
- export
- working offline with every film preview
- themes
- the top bar on phone widths
- earlier bugs, so they stay fixed

`tests/contrast.spec.js` checks every theme for text below the WCAG AA contrast ratio (4.5:1). Test photos are in `tests/fixtures`.

## How a photo is developed

All on the GPU (WebGL2), in `js/shaders.js`:

1. Crop, rotation and straightening, then lens correction (Lensfun's distortion, TCA and vignetting models).
2. White balance, then exposure. Every RAW starts from the same exposure, like darktable's default (+0.7 EV there, with the camera's exposure compensation undone), so photos open as shot: a night scene dark, a bright one bright. **Auto** meters the photo (to M-Film's key of 0.11, lifting dark scenes only part of the way).
3. Highlights, shadows, contrast, whites and blacks, in stops around mid grey, partly local, so shadows open up without flattening the picture.
4. Vibrance and saturation.
5. The film: halation (glow around bright light), Cineon log code, then the film's 33×33×33 color table with tetrahedral interpolation, then grain. This follows M-Film's documented pipeline (`ml-dev/DEVELOPING.md`). With no film, a Canon-Standard-like tone curve is used for RAWs, and the plain sRGB curve for JPEGs.

## Where the parts come from

Very little here is new; the work is in putting existing open pieces together:

| Part | From | License |
|---|---|---|
| 66 film color tables (M-Film's own set) + per-film grain/halation settings | [M-Film](https://github.com/HNGSeries/mfilm-canon-film-simulation), built with its own `make out/tables/TABLES.txt` | 52 adapted from Pat David's film emulation tables ([patdavid.net](https://patdavid.net)), 9 derived from [spektrafilm](https://github.com/andreavolpato/spektrafilm) by Andrea Volpato: **CC BY-SA 4.0**. 5 from M-Film's own model: GPL-2.0 |
| 66 more film looks: Fujifilm X-Trans III simulations, instant films, other versions of stocks | [G'MIC](https://gmic.eu/)'s [film color presets](https://gmic.eu/color_presets/), baked with M-Film's own `lut.py`. (The build reads them from a plain export of G'MIC's tables, [Film-Luts](https://github.com/YahiaAngelo/Film-Luts) at commit af957b6, because G'MIC stores them compressed inside the program.) | Distributed with G'MIC, open-source software under the [CeCILL](http://cecill.info/) licenses. G'MIC's presets page credits the makers of each pack |
| 6 looks: Kodak Plus-X 125, Kodak Double-X 5222, and datasheet versions of Tri-X 400, T-Max 100, T-Max 400 and T-Max P3200 | Profiles built from Kodak's datasheets (F-4018, H-1-5222, F-4017, F-4016, F-4043) by [SpektraLab](https://github.com/jegly/Develop) (`engine/resources_product/`), printed on its Ilford Multigrade IV RC profile at grade 2, rendered by spektrafilm with `tools/build_extra_films.py` | **GPL-3.0** ([SpektraLab's notice](https://github.com/jegly/Develop/blob/main/engine/resources_product/NOTICE.md)); changes: [EXTRA_FILMS.txt](data/licenses/EXTRA_FILMS.txt) |
| Kodak Kodachrome 64 · dye transfer print | [Spectral Film LUT](https://github.com/JanLohse/spectral_film_lut) by Jan Lohse (its measured Kodachrome 64 and Kodak dye transfer dyes, the latter marked experimental by its author); the dye transfer process (tricolour separations on Kodak 2238, masking, matrices) modelled for Filmlab in `tools/dye_transfer.py` | **MIT** ([SPECTRAL_FILM_LUT_LICENSE.txt](data/licenses/SPECTRAL_FILM_LUT_LICENSE.txt)); changes: [EXTRA_FILMS.txt](data/licenses/EXTRA_FILMS.txt) |
| Kodak Double-X 5222 · 2302 print; Kodak 2238 | [Spectral Film LUT](https://github.com/JanLohse/spectral_film_lut) by Jan Lohse (both stocks digitised from Kodak's datasheets; Kodak 2238 read off Kodak's data sheet TI2404 for Filmlab, `tools/kodak_2238.py`), rendered with `tools/build_extra_films.py` | **MIT** ([SPECTRAL_FILM_LUT_LICENSE.txt](data/licenses/SPECTRAL_FILM_LUT_LICENSE.txt)); changes: [EXTRA_FILMS.txt](data/licenses/EXTRA_FILMS.txt) |
| 4 approximate looks: Kodak Panatomic-X 32, Verichrome Pan, Technical Pan, Recording Film 2475 | Lightroom presets from [EmulsionPresets](https://github.com/peva3/EmulsionPresets) by peva3 (hand-set slider recipes, not measurements), applied with Filmlab's own mixer and tone formulas by `tools/build_extra_films.py` | **MIT** ([EMULSIONPRESETS_LICENSE.txt](data/licenses/EMULSIONPRESETS_LICENSE.txt)); changes: [EXTRA_FILMS.txt](data/licenses/EXTRA_FILMS.txt) |
| 29 looks: Kodak Vision3 50D, 250D, 200T and 500T, each on Kodak 2383 and 2393 print film; Kodak Ultramax 400, Verita 200D, Ektachrome E100, Kodachrome 25 (a profile made here from spektrafilm's Kodachrome 64 and Kodak's data sheet E-55, `tools/kodachrome_25.py`), Portra 800 pushed 1 and 2 stops; Fujifilm C200 and Superia X-TRA 400; 13 darkroom prints (enlarger filtration, pre-flash, other papers) | Rendered by [spektrafilm](https://github.com/andreavolpato/spektrafilm) by Andrea Volpato (its film and print profiles, run through its own pipeline in its LUT mode), with `tools/build_extra_films.py` | **CC BY-SA 4.0** ([SPEKTRAFILM_LICENSE.txt](data/licenses/SPEKTRAFILM_LICENSE.txt)); changes: [EXTRA_FILMS.txt](data/licenses/EXTRA_FILMS.txt) |
| Kodak Aerochrome III and CineStill 800T v2 | [PictureFX](https://marcrphoto.wordpress.com/picturefx-pro-2024/) ([picturefx.itch.io](https://picturefx.itch.io)), baked like a `.cube` you add yourself | Free to use, as its maker states; G'MIC ships other looks from the same set |
| Film pipeline (halation, Cineon, LUT, grain, photo curve) | M-Film's `DEVELOPING.md` and `lut.py` | GPL-2.0 |
| RAW decoding | [LibRaw](https://www.libraw.org) via [LibRaw-Wasm](https://github.com/ybouane/LibRaw-Wasm) (`vendor/libraw`) | LibRaw: LGPL-2.1 / CDDL-1.0; wrapper: ISC |
| Lens profiles | [Lensfun](https://github.com/lensfun/lensfun) database (`data/lensfun.json`) | CC BY-SA 3.0 |
| A DNG's own lens correction (iPhone ProRAW, other phones: OpcodeList3 WarpRectilinear and FixVignetteRadial) | The [DNG specification](https://helpx.adobe.com/camera-raw/digital-negative.html) 1.4 and Adobe's DNG SDK (`dng_lens_correction.cpp`): the opcode layout and formulas, ported in `js/tiff.js` and `js/lens.js` | (method) |
| Apple's tone map for iPhone ProRAW (ProfileGainTableMap, then BaselineExposure and ProfileToneCurve by RGBTone) | [MOD-ISP](https://github.com/KaranpreetRaja/modisp) (`profile_gain_table_map.py`, `tone_map.py`, `tag_readers.py`: the tag layout, the DNG SDK's order and formulas), after the [DNG specification](https://helpx.adobe.com/camera-raw/digital-negative.html) 1.6; ported in `js/tiff.js` and `js/decode.js` | MIT (method) |
| Camera names as on the body ("ILCE-7M2" → A7 II) | [Lensfun](https://github.com/lensfun/lensfun)'s English model names (`js/cameranames.js`, built by `tools/build_cameranames.py`) | CC BY-SA 3.0 |
| Zip files | [fflate](https://github.com/101arrowz/fflate) (`vendor/fflate`) | MIT |
| Sky and Subject masks | [SegFormer-B0](https://huggingface.co/nvidia/segformer-b0-finetuned-ade-512-512) (ADE20K), [ONNX weights by Xenova](https://huggingface.co/Xenova/segformer-b0-finetuned-ade-512-512), run by [Transformers.js](https://github.com/huggingface/transformers.js). Loaded from Hugging Face and jsDelivr on first use, not stored in this repository | Model: NVIDIA Source Code License (non-commercial); Transformers.js: Apache-2.0 |
| AI denoise | [NAFNet](https://github.com/megvii-research/NAFNet) (Megvii) trained on SIDD, as [darktable](https://github.com/darktable-org/darktable) 5.6 ships it (`src/common/ai/restore_rgb.c`: sqrt shadow boost, sRGB, tiles), fp16 [repack](https://huggingface.co/strangelab/NAFNet-Compact-Darktable). Loaded from Hugging Face on first use | NAFNet: MIT; BasicSR: Apache-2.0; repack: MIT |
| Remove objects | [MI-GAN](https://github.com/Picsart-AI-Research/MI-GAN) (Picsart AI Research), [ONNX pipeline](https://huggingface.co/andraniksargsyan/migan) as used by IOPaint. Loaded from Hugging Face on first use | MIT |
| AI upscale | [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) realesr-general-x4v3, ONNX export by [CoderViking](https://huggingface.co/CoderViking/realesr-general-x4v3-onnx) from the official weights, in `vendor/realesrgan` | BSD-3-Clause |
| + Object | [SlimSAM](https://github.com/czg1225/SlimSAM) (compressed Segment Anything), [ONNX by Xenova](https://huggingface.co/Xenova/slimsam-77-uniform), run by Transformers.js. Loaded on first use | Apache-2.0 |
| Lens blur depth | [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2) Small, [ONNX by onnx-community](https://huggingface.co/onnx-community/depth-anything-v2-small), run by Transformers.js. Loaded on first use | Apache-2.0 (the Small model) |
| AI runtime | [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.31.1, from jsDelivr on first use | MIT |
| Film negative inversion | After darktable's [negadoctor](https://github.com/darktable-org/darktable/blob/master/src/iop/negadoctor.c) (density from the film base, per-layer range) | (method) |
| Diffusion filters (Filters tab: Black Pro-Mist, Pro-Mist, CineBloom) | After darktable's [bloom](https://github.com/darktable-org/darktable/blob/master/src/iop/bloom.c) (the light over a threshold, blurred and added back), plus a share of all the light scattered widely; strengths set by eye, in Tiffen's grades | (method) |
| 35 mm equivalent focal length when the file doesn't record it (from the sensor size in the focal plane tags) | [ExifTool](https://exiftool.org)'s `CalcScaleFactor35efl` by Phil Harvey (`lib/Image/ExifTool/Exif.pm`), the method ported in `js/exif.js`; the camera's crop factor from Lensfun first | (method) |
| Fujifilm film simulation (which maker-note tags hold it, and their values) | [ExifTool](https://exiftool.org)'s FujiFilm tag table by Phil Harvey (`lib/Image/ExifTool/FujiFilm.pm`), read by Filmlab's own small reader in `js/tiff.js` | (facts about the file format) |
| Dehaze | Dark channel prior, He, Sun and Tang (CVPR 2009) | (method) |
| Theme fonts (`fonts/`) | IBM Plex Sans and Mono, Archivo, Barlow, Sofia Sans, from [Fontsource](https://fontsource.org) | SIL Open Font License 1.1 |
| Fine-art print caption font | [Cormorant Garamond](https://github.com/CatharsisFonts/Cormorant) by Christian Thalmann, from Google Fonts (`fonts/cormorant-garamond-*`) | SIL Open Font License 1.1 |
| Library and photo details, keywords in files | [exifr](https://github.com/MikeKovarik/exifr) 7.1.3 (`vendor/exifr`; one fix for HEIC, see its README) | MIT |
| AVIF and WebP export | [jSquash](https://github.com/jamsinclair/jSquash) `@jsquash/avif` 2.1.1 (libavif) and `@jsquash/webp` 1.5.0 (libwebp), the single-threaded encoders (`vendor/jsquash`, see its README). WebP uses the browser's own encoder where it has one | Apache-2.0 |
| HDR JPEG (gain map container) | [gainmap-js](https://github.com/MONOGRID/gainmap-js) 3.7.5 by MONOGRID, its JPEG/MPF/XMP assembler (`vendor/gainmap-js`); the gain map itself is rendered by Filmlab's shader | MIT |
| Kelvin | Planckian locus: Kim et al., *Design of advanced color temperature control system for HDTV applications* (2002) cubic fit | (method) |
| HEIC / HEIF decoding (browsers without it) | [libheif](https://github.com/strukturag/libheif) with libde265, as built by [libheif-js](https://github.com/catdad-experiments/libheif-js) 1.23.7 (`vendor/libheif`, in a worker) | LGPL-3.0 |
| JPEG XL tiles of linear DNGs | [jxl-oxide](https://github.com/tirr-c/jxl-oxide) 0.12.6, jxl-oxide-wasm (`vendor/jxl-oxide`, in a worker; its PNGs read with fflate) | MIT / Apache-2.0 |
| TIFF decoding | [UTIF2](https://github.com/photopea/UTIF.js) 4.1.0 with [pako](https://github.com/nodeca/pako) inflate (`vendor/utif`) | MIT |

The film looks are *in the style of* each film, mostly made by eye; the spektrafilm ones are modelled from the makers' data sheets. None is a measurement of real film. Film names are descriptive only; this project is not affiliated with Kodak, Fujifilm, Ilford, Agfa, CineStill or others.

Filmlab's own code is GPL-2.0-or-later, the same as M-Film, whose pipeline it follows. The film tables and lens data keep their CC BY-SA licenses: if you share changed versions of them, credit the authors above and share under the same license.

## Rebuilding the data

```bash
git clone https://github.com/HNGSeries/mfilm-canon-film-simulation
git clone https://github.com/YahiaAngelo/Film-Luts    # G'MIC's tables as plain files; M-Film pins commit af957b6
(cd mfilm-canon-film-simulation/ml-dev/films && python3 getluts.py --from ../../../Film-Luts)
make -C mfilm-canon-film-simulation/ml-dev/filmos/sim out/tables/TABLES.txt
python3 tools/build_films.py mfilm-canon-film-simulation Film-Luts

# then the cinema films (needs spektrafilm installed), the PictureFX .cube files from picturefx.itch.io
# and SpektraLab's black-and-white profiles
pip install -e spektrafilm       # git clone https://github.com/andreavolpato/spektrafilm
git clone --depth 1 https://github.com/jegly/Develop
git clone --depth 1 https://github.com/JanLohse/spectral_film_lut   # in its own venv: see the script's docstring
git clone --depth 1 https://github.com/peva3/EmulsionPresets
python3 tools/build_extra_films.py PICTUREFX_FOLDER Develop path/to/sfl-venv/bin/python EmulsionPresets

git clone --depth 1 https://github.com/lensfun/lensfun
python3 tools/build_lensfun.py lensfun
```

## Known limits

- **JPEG XL compressed DNGs** (the newest DNG format, used by recent phones and some new cameras) can't be decoded by LibRaw 0.22 yet. The demosaiced kind (linear DNG: iPhone ProRAW saved as JPEG XL, Lightroom's JPEG XL DNGs) is decoded by jxl-oxide, several tiles at once, and developed the way LibRaw develops the same file uncompressed (checked with a real iPhone 16 Pro Max ProRAW). The undeveloped (Bayer) kind still opens with the browser's own RAW support (Safari on Mac and iPhone can read them) or, failing that, the full-size JPEG preview the camera embeds in the file, and Filmlab tells you which it used.

- **AI denoise without WebGPU** runs on the processor: about 10–20 s per 768 px tile, so a minute or two for the preview and 10+ minutes for a full-size 24 MP export. Firefox has WebGPU only in recent versions; Chrome and Edge have it.
- **AI upscale** works on the whole picture, even when the export is cropped, so a heavy crop of a big photo may hit the 36 MP limit before it is upscaled; on the processor it takes about a minute per megapixel of the original.
- **Export colour space** is sRGB only. Filmlab develops in sRGB from the decode on (LibRaw outputs sRGB, the film looks are sRGB tables), so a Display P3 or Adobe RGB file would only relabel sRGB colours; that would need the whole pipeline moved to a wider space.
- **Camera profiles** (Adobe's DCP "Camera Standard", "Camera Vivid"…) are not supported: there is no open set of them to borrow, and Adobe's are licensed with its software. RAWs use LibRaw's colour matrix for each camera.
- **AVIF export** encodes in WebAssembly on one processor core: about a second per megapixel (half a minute for a 26 MP photo).
- **HDR JPEG** brightens only what the SDR picture rolls off (bright skies, lights, reflections); JPEG originals have little above white, so it helps most with RAWs.
- **Lens blur** follows the depth model, which works at about 1000 px: fine edges (hair, leaves) can come out soft or with a thin halo.
- Photos that come back after a reload need room in the browser's storage; when it is full, the rest are left out (a message says so).
- Phones have little memory for big RAWs, so on touch devices export defaults to 4096 px. Full size may fail on 40+ MP files.
- TIFF color profiles of the table (LUT) kind, as some scanners write, are not applied; matrix profiles (Adobe RGB, ProPhoto, P3) are.
- Installing as an app needs Chrome or Edge (Firefox on desktop can't install web apps, but offline use still works). On a phone the site must be served over https, e.g. GitHub Pages.
- Colors match M-Film's in-camera darkroom closely (same tables; Auto meters as it does) but not pixel for pixel. Its RAW decoding differs slightly from LibRaw's.
- Lens profiles are matched by name and focal length. A lens Lensfun doesn't know gets manual sliders only. JPEGs already have the camera's corrections applied.
