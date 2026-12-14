JPEG XL decoder: jxl-oxide-wasm 0.12.6 (https://github.com/tirr-c/jxl-oxide), MIT OR Apache-2.0 (both licence
files here), unchanged: jxl_oxide_wasm.js + jxl_oxide_wasm_bg.wasm. Used by js/dngworker.js for the JPEG XL tiles of
linear DNGs (iPhone ProRAW saved as JPEG XL). It hands back each tile as a PNG (16-bit for 16-bit tiles), read there
with fflate's inflate.
