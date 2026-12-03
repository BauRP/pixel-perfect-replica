#!/usr/bin/env bash
# Pinned Sonivox development candidate, not a distribution clearance.
set -euo pipefail
sdk="$RUNNER_TEMP/sw-android-sdk"
mkdir -p "$sdk/cmdline-tools/latest"
curl --fail --location --retry 3 -o "$RUNNER_TEMP/android-cli.zip" "https://dl.google.com/android/repository/commandlinetools-linux-15859902_latest.zip"
echo "4e4c464f145a7512b57d088ac6c278c03c9eea610886b35a5e0804e74eedf583  $RUNNER_TEMP/android-cli.zip" | sha256sum -c -
unzip -q "$RUNNER_TEMP/android-cli.zip" -d "$RUNNER_TEMP/android-cli"
mv "$RUNNER_TEMP/android-cli/cmdline-tools/"* "$sdk/cmdline-tools/latest/"
export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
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
git clone https://github.com/M-HT/sonivox.git "$RUNNER_TEMP/sonivox"
git -C "$RUNNER_TEMP/sonivox" checkout --detach d07f6b355fbdfe79d60f0cb9192cbd8a317737e7
test "$(git -C "$RUNNER_TEMP/sonivox" rev-parse HEAD)" = d07f6b355fbdfe79d60f0cb9192cbd8a317737e7
test -s "$RUNNER_TEMP/sonivox/LICENSE"
test -s "$RUNNER_TEMP/sonivox/NOTICE"
grep -q "Apache License" "$RUNNER_TEMP/sonivox/LICENSE"
# Record the actual embedded sample table's provenance separately.
# Evidence is NOT independent license approval.
bank="$RUNNER_TEMP/sonivox/arm-wt-22k/lib_src/wt_22khz.c"
test -s "$bank"
echo 'Pinned embedded Sonivox wavetable source:' >> "$GITHUB_STEP_SUMMARY"
sha256sum "$bank" >> "$GITHUB_STEP_SUMMARY"
head -n 40 "$bank" >> "$GITHUB_STEP_SUMMARY"
head -n 40 "$bank"
sha256sum "$bank"
ndk="$ANDROID_HOME/ndk/27.2.12479018"
"$ANDROID_HOME/cmake/3.22.1/bin/cmake" -S native/android/sonivox -B "$RUNNER_TEMP/sonivox-arm64" -G "Unix Makefiles" \
  -DSONIVOX_SOURCE="$RUNNER_TEMP/sonivox" \
  -DCMAKE_TOOLCHAIN_FILE="$ndk/build/cmake/android.toolchain.cmake" \
  -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-31 \
  -DANDROID_STL=c++_static -DCMAKE_BUILD_TYPE=Release
"$ANDROID_HOME/cmake/3.22.1/bin/cmake" --build "$RUNNER_TEMP/sonivox-arm64" --target soundworld_sonivox --parallel 2
lib="$RUNNER_TEMP/sonivox-arm64/libsoundworld_sonivox.so"
test -s "$lib"
"$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-readelf" -h "$lib" | grep -F AArch64
"$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-nm" -D "$lib" | grep Java_kz_soundworld_ar_SoundWorldFermataPlugin_renderSonivoxFile
python3 native/android/sonivox/embedded_bank_evidence.py --source "$RUNNER_TEMP/sonivox" --library "$lib" --output "$RUNNER_TEMP/sonivox-arm64/sonivox-embedded-bank.json"
cat "$RUNNER_TEMP/sonivox-arm64/sonivox-embedded-bank.json" >> "$GITHUB_STEP_SUMMARY"
python3 scripts/collect_native_music_evidence.py --kind sonivox --source "$RUNNER_TEMP/sonivox" --build "$RUNNER_TEMP/sonivox-arm64" --library "$lib" --output "$RUNNER_TEMP/sonivox-arm64/evidence" --ndk "$ndk" >> "$GITHUB_STEP_SUMMARY"
echo 'Sonivox candidate compiled. Full license review and real audio verification still required; not shipped.' >> "$GITHUB_STEP_SUMMARY"
