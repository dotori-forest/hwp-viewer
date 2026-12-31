#!/usr/bin/env bash
# Makes the viewer-only engine in vendor/rhwp from the official @rhwp/core
# package: keeps the few exports the viewer calls and removes the code nothing
# reaches. Needs Python 3; the last step takes several minutes.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p build
node scripts/engine/1-trim-js.mjs
"$(command -v python3 || command -v python)" scripts/engine/2-trim-exports.py
# No --all-features: it can turn on WebAssembly features Safari does not know.
npx --no-install wasm-opt build/s1.wasm -Oz -o build/rhwp_bg.wasm
node scripts/engine/3-trim-imports.mjs
ls -l build/rhwp_bg.wasm build/rhwp.js
echo "Compare with scripts/engine/compare.mjs, then copy both files to vendor/rhwp/ and update WASM_SIZE in src/hwpDocument.js."
