#!/usr/bin/env bash
# Pinned ordinary ARM64 development candidate; never distribution approval.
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
git clone --depth 1 --branch 3.6.1 https://github.com/alibaba/MNN.git "$RUNNER_TEMP/MNN"
test "$(git -C "$RUNNER_TEMP/MNN" rev-parse HEAD)" = d407447ed56c4121a11ccbd266dc184ca1ead0c2
ndk="$ANDROID_HOME/ndk/27.2.12479018"
"$ANDROID_HOME/cmake/3.22.1/bin/cmake" -S native/android/fermata-mnn -B "$RUNNER_TEMP/fermata-arm64" -G "Unix Makefiles" \
  -DMNN_SOURCE="$RUNNER_TEMP/MNN" \
  -DCMAKE_TOOLCHAIN_FILE="$ndk/build/cmake/android.toolchain.cmake" \
  -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-31 \
  -DANDROID_STL=c++_static -DCMAKE_BUILD_TYPE=Release
"$ANDROID_HOME/cmake/3.22.1/bin/cmake" --build "$RUNNER_TEMP/fermata-arm64" --target soundworld_fermata_mnn --parallel 2
lib="$RUNNER_TEMP/fermata-arm64/libsoundworld_fermata_mnn.so"
test -s "$lib"
"$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-readelf" -h "$lib" | grep -F AArch64
# Exact defined dynamic ABI, not a substring that could match an
# undefined symbol. Internal MNN exports must not anchor dead code.
"$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-nm" -D --defined-only --format=posix "$lib" > "$RUNNER_TEMP/mnn-defined-exports.txt"
cat "$RUNNER_TEMP/mnn-defined-exports.txt"
test "$(awk '{print $1}' "$RUNNER_TEMP/mnn-defined-exports.txt")" = Java_kz_soundworld_ar_SoundWorldFermataPlugin_generateMnnIdsGuarded
wc -c "$lib" >> "$GITHUB_STEP_SUMMARY"
python3 scripts/collect_native_music_evidence.py --kind mnn --source "$RUNNER_TEMP/MNN" --build "$RUNNER_TEMP/fermata-arm64" --library "$lib" --output "$RUNNER_TEMP/fermata-arm64/evidence" --ndk "$ndk" >> "$GITHUB_STEP_SUMMARY"
echo 'Android ARM64 MNN JNI compiled; not yet packaged or run on a phone.' >> "$GITHUB_STEP_SUMMARY"
