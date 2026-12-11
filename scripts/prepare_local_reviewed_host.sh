#!/usr/bin/env bash
# Prepare a fresh Android host using the already assembled, independently reviewed bundle.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [[ -e android || -L android ]]; then
  echo "An Android host already exists; use a fresh checkout, or the existing prepared-host build command." >&2
  exit 1
fi
# No dependency installation, generated host or reviewed web build before clearance.
python3 -c 'import os; from scripts.prepare_local_reviewed_aab import require_review, ROOT; require_review(ROOT,private_test=os.environ.get("SOUNDWORLD_PRIVATE_MUSIC_TEST")=="1")'
cmp -s offline-music-review/manifest.json offline-music/manifest.json || { echo "Assembled music manifest differs from selected independent review" >&2; exit 1; }
node scripts/validate-offline-music-assets.mjs --require-complete
bun install --frozen-lockfile
SOUNDWORLD_REVIEWED_MUSIC_BUILD=1 bun run build:android:web
test -s dist-android/reviewed-music-web.json
npx cap add android
npx cap sync android
sed -i 's/minSdkVersion = [0-9]*/minSdkVersion = 31/' android/variables.gradle
node scripts/validate-offline-music-assets.mjs --stage android/app/src/main --require-complete
bash scripts/install_android_native_host.sh
