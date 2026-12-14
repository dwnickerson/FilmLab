HEIC / HEIF decoder: libheif (https://github.com/strukturag/libheif) with libde265 for HEVC, as built for
the browser by libheif-js 1.23.7 (https://github.com/catdad-experiments/libheif-js), the `libheif-wasm`
build: libheif.js + libheif.wasm, unchanged.

libheif and libde265 are LGPL-3.0 (LICENSE); libheif-js's own code is LGPL-3.0 too (LICENSE-libheif-js).
The files are used as they are, loaded at run time by js/heifworker.js, so they can be swapped for another
build of the same version: the sources are at the links above.
