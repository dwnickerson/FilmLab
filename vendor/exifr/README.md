exifr 7.1.3 (https://github.com/MikeKovarik/exifr), MIT, the full ESM build.

One change (Filmlab v1.15): in a HEIC/AVIF file the place of the EXIF block is the iloc box's base offset
plus the extent offset; exifr skipped the base offset, so files that use it (written by libheif, among
others) gave "Malformed EXIF data". `findExtentInIloc` now adds it (the `B` in the returned extent).
