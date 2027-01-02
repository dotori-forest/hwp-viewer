#!/usr/bin/env bash
# Builds the GitHub Pages version into dist/site.
set -euo pipefail
cd "$(dirname "$0")/.."
out=dist/site
rm -rf "$out"
mkdir -p "$out"
cp index.html guide.html privacy.html manifest.webmanifest sw.js LICENSE THIRD_PARTY_NOTICES.txt "$out/"
cp -r icons fonts vendor src "$out/"

# Cache busting: every address gets a ?v= made from the content, so a new page
# never mixes with old scripts, and the 23MB engine is downloaded again only
# when the engine itself changes.
hash() { cat "$@" | sha256sum | cut -c1-10; }
engine="$(hash vendor/rhwp/rhwp.js vendor/rhwp/rhwp_bg.wasm)"
fonts="$(hash fonts/*.woff2)"
app="$(hash src/*.js src/jhwp/*.js src/*.css src/jhwp/*.css vendor/lucide/icons.js vendor/rhwp/rhwp.js fonts/*.woff2)"
sed -i -E "s#(vendor/rhwp/rhwp(\.js|_bg\.wasm))\"#\1?v=$engine\"#g" "$out/src/hwpDocument.js"
sed -i -E "s#(from \"\.{1,2}/[^\"?]+\.js)\"#\1?v=$app\"#g" "$out"/src/*.js "$out"/src/jhwp/*.js
sed -i -E "s#(nanum-myeongjo[a-z-]*\.woff2)\"#\1?v=$fonts\"#g" "$out/src/viewer.css" "$out/src/viewer.js"
sed -i -E "s#(href|src)=\"(src/[^\"?]+\.(css|js))\"#\1=\"\2?v=$app\"#g" "$out"/*.html

# Icons too, or a device that has opened the viewer would keep the old ones.
icons="$(hash icons/*.png)"
sed -i -E "s#(icons/[a-z0-9]+\.png)\"#\1?v=$icons\"#g" "$out"/*.html "$out/manifest.webmanifest"
manifest="$(hash "$out/manifest.webmanifest")"
sed -i "s#\"manifest.webmanifest\"#\"manifest.webmanifest?v=$manifest\"#" "$out/index.html"

# Shown at the bottom of the start screen.
version="$(sed -nE 's/^  "version": "([0-9.]+)",$/\1/p' package.json)"
sed -i "s#버전 <span>개발용</span>#버전 <span>$version</span>#" "$out/index.html"
grep -q "버전 <span>[0-9]" "$out/index.html"

# The service worker keeps exactly these files on the device, the engine and its
# fonts only once they were needed.
assets=()
engine_files=()
for f in src/*.js src/jhwp/*.js src/*.css src/jhwp/*.css vendor/lucide/icons.js; do assets+=("\"$f?v=$app\""); done
for f in fonts/*.woff2; do engine_files+=("\"$f?v=$fonts\""); done
for f in icons/*.png; do assets+=("\"$f?v=$icons\""); done
assets+=("\"manifest.webmanifest?v=$manifest\"")
engine_files+=("\"vendor/rhwp/rhwp.js?v=$engine\"" "\"vendor/rhwp/rhwp_bg.wasm?v=$engine\"")
list="$(IFS=,; echo "${assets[*]}")"
sed -i "s#^const ASSETS = \[\];.*#const ASSETS = [$list];#" "$out/sw.js"
list="$(IFS=,; echo "${engine_files[*]}")"
sed -i "s#^const ENGINE = \[\];.*#const ENGINE = [$list];#" "$out/sw.js"
grep -q 'rhwp_bg.wasm?v=' "$out/sw.js"
grep -q "WASM_SIZE = $(wc -c < vendor/rhwp/rhwp_bg.wasm | tr -d ' ');" "$out/src/hwpDocument.js"

touch "$out/.nojekyll"
echo "$out ($(du -sh "$out" | cut -f1))"
