#!/usr/bin/env bash
# Rebuild the exact candidate in isolated runner directories. No cache or publication.
set -euo pipefail
sdk="$RUNNER_TEMP/sw-android-sdk"
mkdir -p "$sdk/cmdline-tools/latest"
curl --fail --location --retry 3 -o "$RUNNER_TEMP/android-cli.zip" "https://dl.google.com/android/repository/commandlinetools-linux-15859902_latest.zip"
echo "4e4c464f145a7512b57d088ac6c278c03c9eea610886b35a5e0804e74eedf583  $RUNNER_TEMP/android-cli.zip" | sha256sum -c -
unzip -q "$RUNNER_TEMP/android-cli.zip" -d "$RUNNER_TEMP/android-cli"
mv "$RUNNER_TEMP/android-cli/cmdline-tools/"* "$sdk/cmdline-tools/latest/"
yes | "$sdk/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$sdk" --licenses >/dev/null || true
# Retry only transient SDK archive/network failures, never replace
# the pinned packages or ignore a permanent installation error.
sdk_log="$RUNNER_TEMP/sdk-install.log"
for attempt in 1 2 3; do
  if "$sdk/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$sdk" "ndk;27.2.12479018" "cmake;3.22.1" >"$sdk_log" 2>&1; then
    cat "$sdk_log"
    break
  fi
  cat "$sdk_log"
  if [ "$attempt" -eq 3 ] || ! grep -Eiq 'Error reading Zip content|unexpected end of (file|stream)|connection reset|timed out|HTTP[^0-9]*(429|502|503|504)' "$sdk_log"; then
    exit 1
  fi
  sleep $((attempt * 5))
done
test -f "$sdk/ndk/27.2.12479018/build/cmake/android.toolchain.cmake"
test -x "$sdk/cmake/3.22.1/bin/cmake"

set -euo pipefail
source="$RUNNER_TEMP/MNN"
build="$RUNNER_TEMP/fermata-text-only"
git clone --depth 1 --branch 3.6.1 https://github.com/alibaba/MNN.git "$source"
test "$(git -C "$source" rev-parse HEAD)" = d407447ed56c4121a11ccbd266dc184ca1ead0c2
python3 -m scripts.fermata_text_only_source --source "$source"
ndk="$sdk/ndk/27.2.12479018"
cmake="$sdk/cmake/3.22.1/bin/cmake"
"$cmake" -S scripts/fermata-mnn-text-only -B "$build" -G "Unix Makefiles" \
  -DMNN_SOURCE="$source" -DCMAKE_TOOLCHAIN_FILE="$ndk/build/cmake/android.toolchain.cmake" \
  -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-31 \
  -DANDROID_STL=c++_static -DCMAKE_BUILD_TYPE=Release
"$cmake" --build "$build" --target soundworld_fermata_mnn --parallel 2
lib="$build/runtime/libsoundworld_fermata_mnn.so"
test -s "$lib"
"$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-readelf" -h "$lib" | grep -F AArch64
"$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-nm" -D --defined-only --format=posix "$lib" > "$RUNNER_TEMP/text-only-exports.txt"
test "$(awk '{print $1}' "$RUNNER_TEMP/text-only-exports.txt")" = Java_kz_soundworld_ar_SoundWorldFermataPlugin_generateMnnIdsGuarded
review="$RUNNER_TEMP/text-only-review.json"
combined="$RUNNER_TEMP/text-only-music-unapproved.json"
python3 -m scripts.fermata_text_only_evidence --source "$source" --build "$build" --library "$lib" --ndk "$ndk" --review-output "$review" \
  --conversion fermata-conversion/mnn \
  --synth "$RUNNER_TEMP/sonivox-arm64/libsoundworld_sonivox.so" \
  --bank "$RUNNER_TEMP/sonivox-arm64/sonivox-embedded-bank.json" \
  --synth-evidence "$RUNNER_TEMP/sonivox-arm64/evidence" \
  --combined-output "$combined" --review-inputs "$RUNNER_TEMP/text-only-review-inputs" | tee -a "$GITHUB_STEP_SUMMARY"
