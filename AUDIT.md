# Filmlab audit, v1.9.4

A check of the whole app for accuracy, speed, function and accessibility, made with standard outside tools where one exists. Tested on four real RAW files (Sony ARW, Canon CR2, Fujifilm RAF, Ricoh DNG) and the test fixtures. The test browser draws in software (no graphics card), so its timings are slower than a real phone or computer.

## Summary

| Area | Checked with | Result |
|---|---|---|
| RAW decoding | rawpy (LibRaw for Python), same settings, pixel by pixel | Matches: mean difference 0.00002 on a 0–1 scale on all four RAWs |
| Number storage (half floats) | 200,000 random values against exact maths | **Fixed**: values were cut instead of rounded, so every picture was 0.04% too dark. Now rounded; mean error ~0 |
| Colour temperature (kelvin) | colour-science, exact black-body integration | Matches to 0.0003 in u′v′ (invisible; 0.001 is barely visible side by side) |
| sRGB, Oklab, TIFF profiles | Standard published formulas (IEC 61966-2-1, Ottosson, Lindbloom) | Correct |
| Downsizing for export | Lanczos-3 reference (earlier check, v1.8.14) | Correct |
| Exported metadata | exiftool 12.76 `-validate` | **Fixed**: JPEGs lacked 7 tags the EXIF standard requires (version, resolution…). Now validates with no warnings. HDR JPEG: one minor note (a gain-map segment exiftool doesn't name) |
| Code | ESLint 9 (recommended rules) | No real bugs. 4 unused names removed. No unsafe HTML: every name, caption and preset goes in as plain text |
| Every control | Script: 7 tabs, 37 sliders (min/max/middle), 14 menus, 110 buttons, desktop and iPhone size, AI included | No page errors. One harmless 404: the AI library looks for an optional file the sky model doesn't have |
| Accessibility | axe-core (WCAG 2.1 AA), every tab and dialog, desktop and phone; Lighthouse | **Fixed**: "off" values (e.g. Grain off) were too faint to read; the panel before a photo is open is now marked inactive. Now no violations; Lighthouse 100 |
| Offline | Service worker file list against the repository | Every core file is stored on first visit; AVIF/WebP/HDR encoders and AI upscale are stored the first time they are used |
| Load speed | Lighthouse (mid-range phone, slow 4G simulated) | Performance 80. **Fixed**: the tabs jumped down after load (layout shift 0.18 on phone, now 0.06). **Fixed**: films.png 2.80 → 2.49 MB, same pixels (oxipng/zopfli) |
| Opening and exporting | Timed in the test browser | 12 MP RAF opens in 1.7 s, 24 MP ARW in 2.0 s. Full-size 24 MP JPEG export: 14 s, peak memory ~565 MB. No errors in JPEG, HDR, AVIF, WebP or 16-bit TIFF export |

## Fixed in v1.9.4

1. Half floats rounded to nearest (`js/half.js`): pictures were 0.04% (0.0006 EV) too dark.
2. EXIF in exported JPEGs has every tag the standard requires (`js/exif.js`).
3. "Off" slider values readable (contrast 2.0 → passes AA); panel marked `inert` until a photo is open.
4. No layout jump when the page loads (preset row space kept).
5. films.png recompressed losslessly, 11% smaller; the build tool does it too when pyoxipng is installed.
6. Unused code removed; the kelvin comment now says Planckian locus (it was "daylight/Planckian").

## Left as they are (your call)

- **Start-up work:** 550 ms of blocking work on a simulated mid-range phone (building the controls, the graphics setup, the film table image). Making it smaller means loading parts of the app later; worth it only if opening feels slow on your phone.
- **films.png as lossless WebP** would be 17% smaller than the original (vs 11% now), but needs the format changed in the app and the build tools.
- ~~AVIF, WebP and 16-bit TIFF exports carried no EXIF or film name.~~ Fixed in v1.9.5: they carry the same EXIF and XMP as JPEG (checked with exiftool -validate).
- ~~**Memory:** a full-size export of a 24 MP RAW peaks around 565 MB. Fine on current phones; a 45–60 MP RAW on an older phone could run out.~~ Cut in v1.12.2, measured as the system sees it (page process, `tools/memory.js`): 24 MP full-size JPEG 1,037 → ~808 MB, 16-bit TIFF 1,460 → 1,060 MB, and 1,277 → 629 MB when zoomed in at 100% first (the full size already open is used). 45–60 MP on older phones may still run out.
- **Slider speed** can't be measured here (no graphics card); in the software browser each change takes ~0.45 s, which says nothing about a real device. If any slider feels slow on your phone, say which.
- One upload (R0000651.DNG) arrived empty (0 bytes), so it couldn't be tested; that is the upload, not the app.
