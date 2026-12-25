#!/usr/bin/env bash
# Remakes assets/shots/*.webp (the /screenshots page and the two on the home page) from made-up races, in pt and en,
# light and dark. Needs node 22, Go, Chrome (CHROME=path elsewhere than macOS) and python3
# with Pillow. Afterwards copy the printed sizes into `shots` and `peek` in server.go.
set -euo pipefail
cd "$(dirname "$0")/../.."
work=$(mktemp -d)
trap 'kill "${srv:-0}" 2>/dev/null || true; rm -rf "$work"' EXIT
node scripts/screenshots/races.mjs > "$work/reports.json"
ZONAS_SHOTS="$work" go test -count=1 -run '^TestScreenshotPages$' . >/dev/null
cp -R assets "$work/assets"
python3 -m http.server 8765 --bind 127.0.0.1 --directory "$work" >/dev/null 2>&1 &
srv=$!
sleep 1
mkdir -p "$work/png"
node scripts/screenshots/shoot.mjs "$work/png" http://127.0.0.1:8765
python3 - "$work/png" assets/shots <<'PY'
import sys, glob, os
from PIL import Image
src, out = sys.argv[1:]
for f in sorted(glob.glob(src + '/*.png')):
    im = Image.open(f).convert('RGB')
    im.save(os.path.join(out, os.path.basename(f)[:-4] + '.webp'), 'WEBP', quality=80, method=6)
    print(os.path.basename(f)[:-4], im.size)
PY
