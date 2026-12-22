#!/usr/bin/env bash
# Supply the directory of an unpacked pdfjs-dist@5.6.205 package.
set -euo pipefail
src="${1:?Usage: tools/pdf-vendor.sh /path/to/pdfjs-dist}"
dst="$(dirname "$0")/../extension/vendor/pdfjs"
grep -Eq '"version": *"5\.6\.205"' "$src/package.json" || { echo 'Expected pdfjs-dist 5.6.205' >&2; exit 1; }
mkdir -p "$dst"
cp "$src"/build/{pdf,pdf.worker}.min.mjs "$src/LICENSE" "$dst/"
cp -R "$src"/{standard_fonts,cmaps,wasm,iccs} "$dst/"
find "$dst" -type f -exec chmod 644 {} +
