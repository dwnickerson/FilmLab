AVIF and WebP encoders from jSquash (https://github.com/jamsinclair/jSquash), Apache-2.0:
@jsquash/avif 2.1.1 and @jsquash/webp 1.5.0, encode only, the single-threaded builds.
One change: encode.js no longer imports wasm-feature-detect (always the plain build).
