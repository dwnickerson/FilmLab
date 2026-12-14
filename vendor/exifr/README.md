exifr 7.1.3 (https://github.com/MikeKovarik/exifr), MIT, the full ESM build. No longer maintained; two changes here.

1. Filmlab v1.15: in a HEIC/AVIF file the place of the EXIF block is the iloc box's base offset plus the extent
   offset; exifr skipped the base offset, so files that use it (written by libheif, among others) gave "Malformed
   EXIF data". `findExtentInIloc` now adds it (the `B` in the returned extent).
2. Filmlab v1.16.1: exifr only took a HEIC/AVIF whose first box (ftyp) is at most 50 bytes. iPhone 16 photos (iOS 27)
   list nine brands there, ending with `tmap`, which makes 52 bytes, so they were "Unknown file format". `canHandle`
   now allows up to 256 bytes.
