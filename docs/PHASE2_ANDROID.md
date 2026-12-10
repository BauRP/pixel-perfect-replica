# SoundWorld AR — Android build and platform policy

## What is built
SoundWorld AR uses the preserved Lovable/TanStack React interface with an offline Capacitor 8 Android host. Local fonts are included in the APK. This branch additionally integrates native YAMNet, microphone/step diagnostics, a real PCM output sink and a genuine WAV clip library. **The diagnostic build does not enable the production Fermata/MNN music engine.**

## Reproducible build
- Follow `.github/workflows/android_build.yml` (Node 22, Java 21, Android SDK 36).
- `bun install`, `npm test`, `npx tsc --noEmit`, `npm run build`, `npm run build:android:web`.
- `npx cap add android && npx cap sync android` generates the host. Build workflow copies the Java plugins, configures MediaPipe and fetches the PINNED YAMNet asset.
- `cd android && bash ./gradlew assembleDebug` compiles the debug APK.
- The diagnostic debug APK is delivered via GitHub Releases with its SHA-256, not as a release-signed application.

## Android compatibility
- Android 12 / API 31 is the **minimum configured OS** in the generated Gradle project.
- Current compile/target SDK: 36. Do not advertise API 37 as independently tested just because the app may install on Android 17.
- Account for gesture / three-button navigation, display cutouts, status bar, rotation, keyboard, small screens and large/resizable windows.
- Build-time checks verify APK model presence and `minSdkVersion=31`. Actual tests on Android 12, 13, 14, 15, 16 and 17 remain a separate device acceptance matrix.

## Safety boundaries
- Diagnostics microphone capture begins only with explicit user action; it is released on pause/exit.
- Music player remains honest when the reviewed Fermata/MNN engine is unavailable. No live AI song, no artificial microphone detections and no fake favorite entries.
- Runtime Java is integrated through Capacitor plugins, with expensive AudioRecord/YAMNet and disk work outside UI thread.
- Work on main without rewriting history; do not edit Lovable-managed files by hand.


## Reviewed release-format versioning

The existing reviewed-music AAB path remains disabled until the independent
license and original velocity/decoder gates pass. For a future manually
requested reviewed AAB, set `require_music_bundle=true` and
`build_release_format=true`, plus both `release_version_code` and
`release_version_name` in Android APK workflow dispatch. Do not enable
these reviewed inputs until the independent gates pass. Choose an unused
positive version code greater than the previously uploaded release's code
from Play Console; the repository cannot determine that value. Version names
support up to 64 ASCII letters, numbers, dots, underscores, plus and hyphens,
starting with a letter or number. The generated app module receives both
values before Gradle; the compiled matching APK must contain those exact values.
Diagnostic builds keep the existing default metadata. The reviewed AAB uses
the same configured Gradle project. Its actual compiled protobuf manifest
must match the explicit package and version; the offline payload must match
the APK. The reviewed AAB remains unsigned and unpublished.

The reviewed workflow records the exact unsigned AAB SHA-256 in its run
summary, but does not deliver the AAB from the runner. A summary hash alone
is not a downloadable bundle. Before a store release, an authorized way to
obtain those exact verified bytes (or a verified local build and its own
digest) is still required. Never publish a reviewed bundle automatically or
substitute a different file with the same version.

For the local route, start from a fresh checkout with the already assembled,
independently reviewed offline package and its independent review manifest.
With Bash (Linux or a compatible local Bash environment), Bun, Node 22,
Python 3, Java 21, Android SDK 36/build-tools 36.0.0, curl and GNU shell
utilities available, prepare the Android host from the checkout:

```sh
bash scripts/prepare_local_reviewed_host.sh
```

This checks the existing clearance before dependency installation, builds
the reviewed web entry, creates the fresh Capacitor host, stages the
reviewed assets and runs the same native installation script as APK CI.
It refuses to overwrite an existing Android host; after a failed
preparation inspect the error and use a fresh checkout rather than
rerunning over a partially prepared host. It does not obtain original
evidence or assemble the reviewed model package by itself.

Once the reviewed Android host is prepared, run:

```sh
python -m scripts.prepare_local_reviewed_aab --output-dir /private/new-release-dir --build-tools /path/to/Android/Sdk/build-tools/36.0.0 --version-code UNUSED_VERSION_CODE --version-name RELEASE_VERSION_NAME
```

The command requires the existing review, uses the pinned Android SDK tools,
rebuilds both formats, verifies their actual version, inventory, APK signature,
alignment and matching offline payload, then saves `soundworld-unsigned.aab`
and `verification.json` outside the checkout. Use `aabSha256` from the local
receipt for the signing command below, never the hash of another CI build.
The build command uses the prepared host; neither command fetches independent
evidence or approves licenses. Both remain blocked until the gates are satisfied. Use a private
local directory not synced to a public location.

After original decoder integration and independent release clearance, use
the existing upload key locally. The signer requires the actual verified
unsigned AAB SHA-256, the pinned upload certificate fingerprint and the same
version code/name. Example (replace the placeholders with the actual values):

```sh
python3 scripts/sign_reviewed_music_aab.py \
  --source verified-unsigned.aab --output soundworld-release.aab \
  --keystore /private/upload-key.p12 --alias UPLOAD_ALIAS \
  --certificate-sha256 CERTIFICATE_SHA256 \
  --source-sha256 VERIFIED_UNSIGNED_AAB_SHA256 \
  --version-code UNUSED_VERSION_CODE --version-name RELEASE_VERSION_NAME
```

Provide `SOUNDWORLD_AAB_STOREPASS` and, if required,
`SOUNDWORLD_AAB_KEYPASS` through the local process environment. Never commit
passwords or keys. The signer checks the private copy before signing and
verifies the resulting payload and certificate. It refuses to overwrite an
existing output. No Play Console upload is performed.
