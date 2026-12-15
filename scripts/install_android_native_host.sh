#!/usr/bin/env bash
# Shared native host preparation for CI and the private local reviewed build.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
target=android/app/src/main/java/kz/soundworld/ar
mkdir -p "$target"
cp native/android/SoundWorldSensorsPlugin.java "$target/SoundWorldSensorsPlugin.java"
cp native/android/SoundWorldAmbientTexture.java "$target/SoundWorldAmbientTexture.java"
cp native/android/SoundWorldStepTime.java "$target/SoundWorldStepTime.java"
cp native/android/SoundWorldMicResampler.java "$target/SoundWorldMicResampler.java"
cp native/android/SoundWorldCapturePolicy.java "$target/SoundWorldCapturePolicy.java"
cp native/android/SoundWorldPowerPolicy.java "$target/SoundWorldPowerPolicy.java"
cp native/android/SoundWorldPowerEpochGuard.java "$target/SoundWorldPowerEpochGuard.java"
cp native/android/MainActivity.java "$target/MainActivity.java"
cp native/android/SoundWorldFreezeMonitor.java "$target/SoundWorldFreezeMonitor.java"
cp native/android/SoundWorldFreezePlugin.java "$target/SoundWorldFreezePlugin.java"
cp native/android/SoundWorldFermataPlugin.java "$target/SoundWorldFermataPlugin.java"
cp native/android/SoundWorldFermataPromptPolicy.java "$target/SoundWorldFermataPromptPolicy.java"
cp native/android/SoundWorldNativeLibraryIntegrity.java "$target/SoundWorldNativeLibraryIntegrity.java"
cp native/android/SoundWorldModelCache.java "$target/SoundWorldModelCache.java"
cp native/android/SoundWorldSynthMidiPolicy.java "$target/SoundWorldSynthMidiPolicy.java"
cp native/android/SoundWorldPlaybackService.java "$target/SoundWorldPlaybackService.java"
cp native/android/SoundWorldPlaybackHead.java "$target/SoundWorldPlaybackHead.java"
cp native/android/SoundWorldPcmLifecyclePolicy.java "$target/SoundWorldPcmLifecyclePolicy.java"
cp native/android/SoundWorldPlaybackPlugin.java "$target/SoundWorldPlaybackPlugin.java"
cp native/android/SoundWorldMusicLibraryPlugin.java "$target/SoundWorldMusicLibraryPlugin.java"
cp native/android/SoundWorldWavExportPolicy.java "$target/SoundWorldWavExportPolicy.java"
cp native/android/SoundWorldClipRetentionPolicy.java "$target/SoundWorldClipRetentionPolicy.java"
cp native/android/SoundWorldClipLengthPolicy.java "$target/SoundWorldClipLengthPolicy.java"
cp native/android/SoundWorldClipPlaybackService.java "$target/SoundWorldClipPlaybackService.java"
cp native/android/SoundWorldFocusPolicy.java "$target/SoundWorldFocusPolicy.java"
# Production YAMNet asset is bundled at APK build time (not downloaded by the user).
mkdir -p android/app/src/main/assets
curl --fail --location --retry 3 --silent --show-error \
  "https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite" \
  -o android/app/src/main/assets/yamnet.tflite
test "$(stat -c%s android/app/src/main/assets/yamnet.tflite)" -gt 1000000
echo "4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf  android/app/src/main/assets/yamnet.tflite" | sha256sum -c -
cat >> android/app/build.gradle <<'GRADLE'
dependencies {
    implementation 'com.google.mediapipe:tasks-audio:0.10.35'
}
// Reviewed music JNI hashes must survive the final packaging step.
android {
    packagingOptions {
        jniLibs {
            keepDebugSymbols += ['**/libsoundworld_fermata_mnn.so', '**/libsoundworld_sonivox.so']
        }
    }
}
GRADLE
# The genuine music JNI exists only for ARM64. Select the supported
# ABI for both APK and AAB when the verified assets were staged.
# Diagnostic builds keep their existing ABI coverage.
if [[ -f android/app/src/main/assets/offline-music/manifest.json ]]; then
  cat >> android/app/build.gradle <<'GRADLE'
android {
    defaultConfig {
        ndk {
            abiFilters.clear()
            abiFilters.add('arm64-v8a')
        }
    }
}
GRADLE
fi
python3 scripts/configure_android_manifest.py android/app/src/main/AndroidManifest.xml
# Set display-cutout mode in both Android splash and app themes.
# On some physical Android 15+ phones the splash is created before
# MainActivity.onCreate, so a Java-only fix can be too late.
python3 - <<'PY'
from pathlib import Path
import xml.etree.ElementTree as ET
path = Path("android/app/src/main/res/values/styles.xml")
tree = ET.parse(path)
root = tree.getroot()
changed = []
for style in root.findall("style"):
    if style.get("name") not in ("AppTheme.NoActionBarLaunch", "AppTheme.NoActionBar"):
        continue
    item = next((x for x in style.findall("item")
                 if x.get("name") == "android:windowLayoutInDisplayCutoutMode"), None)
    if item is None:
        item = ET.SubElement(style, "item", {"name": "android:windowLayoutInDisplayCutoutMode"})
    item.text = "always"
    changed.append(style.get("name"))
assert len(changed) == 2, f"Missing expected Capacitor splash/activity themes: {changed}"
tree.write(path, encoding="unicode", xml_declaration=True)
ET.parse(path)
print("Android splash and Activity cutout mode:", ", ".join(changed))
PY
