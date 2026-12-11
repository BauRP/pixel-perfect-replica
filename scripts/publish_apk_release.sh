#!/usr/bin/env bash
# GitHub Releases only: runner-local APK bytes never use Actions artifact storage.
set -euo pipefail

: "${GH_TOKEN:?GitHub token is required for APK publication}"
: "${GITHUB_REPOSITORY:?GitHub repository is required}"
: "${GITHUB_RUN_ID:?GitHub build identifier is required}"
: "${GITHUB_RUN_ATTEMPT:?GitHub build attempt is required}"
: "${GITHUB_SHA:?Source commit is required}"
: "${GITHUB_STEP_SUMMARY:?Build summary destination is required}"
export GH_REPO="$GITHUB_REPOSITORY"

apk="output/soundworld-ar-debug.apk"
checksum="${apk}.sha256"
test -s "$apk"
test -s "$checksum"
# The downloadable checksum must identify this exact APK, not any other
# file accepted by sha256sum --check (or a list of unrelated paths).
if ! cmp -s "$checksum" <(cd output && sha256sum soundworld-ar-debug.apk); then
  echo "Invalid diagnostic APK checksum file" >&2
  exit 1
fi
# This public prerelease channel is only for the diagnostic shell, even
# when invoked from another workflow. Inspect the real archive, not a flag.
python3 - "$apk" <<'PY'
import sys
import zipfile
with zipfile.ZipFile(sys.argv[1]) as apk:
    names=apk.namelist()
    if len(names)!=len(set(names)):
        raise SystemExit("Diagnostic APK contains duplicate entries")
    for name in names:
        if name.startswith("assets/offline-music/") or (
            name.startswith("lib/") and name.rsplit("/",1)[-1] in
            ("libsoundworld_fermata_mnn.so","libsoundworld_sonivox.so")):
            raise SystemExit("Refusing to publish a music runtime through the diagnostic APK channel")
PY
tag="soundworld-ar-build-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
title="SoundWorld AR — diagnostic APK #${GITHUB_RUN_NUMBER:-$GITHUB_RUN_ID}"
notes="Automatic Android 12+ debug APK from commit ${GITHUB_SHA}. Device startup has not been verified. Offline Fermata music AI is not connected. A different debug signature may require uninstalling the previous version. Private repository: GitHub access is required to download."

# Create prerelease with both files, then verify the real uploaded assets.
# GitHub's release-by-tag API returns 404 for draft releases.
published_ok=0
cleanup_incomplete_release() {
  if [[ "$published_ok" != "1" ]]; then
    gh release delete "$tag" --yes >/dev/null 2>&1 || true
  fi
}

# A failed create (including an existing tag) does not establish ownership.
# Never delete an existing release just because this invocation failed.
gh release create "$tag" "$apk" "$checksum" \
  --target "$GITHUB_SHA" --title "$title" --notes "$notes" \
  --prerelease --latest=false
trap cleanup_incomplete_release EXIT

read_release_api() {
  local path="$1" attempt response
  for attempt in 1 2 3; do
    if response="$(gh api "$path")"; then
      printf '%s\n' "$response"
      return 0
    fi
    if (( attempt < 3 )); then sleep 1; fi
  done
  return 1
}

verify_assets() {
  read_release_api "repos/${GITHUB_REPOSITORY}/releases/tags/${tag}" | \
    python3 -c '
import hashlib, json, sys
from pathlib import Path
from urllib.parse import quote
release = json.load(sys.stdin)
repo, tag, expected_draft = sys.argv[1:]
if release.get("tag_name") != tag or release.get("draft") != (expected_draft == "true") or release.get("prerelease") is not True:
    raise SystemExit("GitHub did not confirm the expected release publication state")
entries = release.get("assets", [])
assets = {a.get("name"): a for a in entries}
if len(entries) != 2 or len(assets) != 2:
    raise SystemExit("Unexpected or duplicate diagnostic release assets")
for path in (Path("output/soundworld-ar-debug.apk"), Path("output/soundworld-ar-debug.apk.sha256")):
    asset = assets.get(path.name, {})
    if asset.get("state") != "uploaded" or asset.get("size") != path.stat().st_size:
        raise SystemExit(f"GitHub did not confirm complete uploaded bytes for {path.name}")
    with path.open("rb") as stream:
        digest = "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest()
    if asset.get("digest") != digest:
        raise SystemExit(f"GitHub did not confirm SHA256 for {path.name}")
    direct = f"https://github.com/{repo}/releases/download/{quote(tag, safe=chr(45))}/{path.name}"
    if asset.get("browser_download_url") != direct:
        raise SystemExit(f"GitHub returned an invalid download URL for {path.name}")
url = assets["soundworld-ar-debug.apk"].get("browser_download_url", "")
expected = f"https://github.com/{repo}/releases/download/{quote(tag, safe=chr(45))}/soundworld-ar-debug.apk"
if url != expected:
    raise SystemExit("GitHub returned an invalid direct APK download URL")
print(url)
' "$GITHUB_REPOSITORY" "$tag" "$1"
}

download_url="$(verify_assets false)"
# GitHub ignores --target for an existing tag. Check the actual git ref.
read_release_api "repos/${GITHUB_REPOSITORY}/git/ref/tags/${tag}" | python3 -c '
import json, sys
ref = json.load(sys.stdin)
tag, sha = sys.argv[1:]
obj = ref.get("object", {})
if ref.get("ref") != "refs/tags/" + tag or obj.get("type") != "commit" or obj.get("sha") != sha:
    raise SystemExit("GitHub did not confirm the exact APK source commit")
' "$tag" "$GITHUB_SHA"
published_ok=1
trap - EXIT
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  echo "download_url=$download_url" >> "$GITHUB_OUTPUT"
fi
{
  echo "## Скачать APK SoundWorld AR / Download APK"
  echo
  echo "**APK BUILD:** Successful."
  echo "**APK PUBLISHING:** Successful."
  echo "[Скачать APK SoundWorld AR](${download_url})"
  echo "[Download APK](${download_url})"
  echo
  echo "Диагностическая версия: музыкальный комплект Fermata/MNN не включён. Нажатие Play не запускает новую музыку."
  echo "Android 12+ diagnostic debug APK; device startup not verified."
  echo "Private repository: sign in to GitHub with repository access to download."
  echo "**AUTOMATIC PUBLISHING:** Every successful run of this workflow publishes its own Release."
} >> "$GITHUB_STEP_SUMMARY"
echo "Completed APK: $download_url"