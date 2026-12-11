# Exact unapproved text-only Fermata/MNN evidence

Recovered on 2026-12-11 from the successful [candidate workflow №9, 2026-12-03](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47058978473/job/144089381126), rather than rebuilding the same candidate. These are evidence inputs for an independent reviewer, **not an approval, runtime manifest, or downloadable music APK**.

- `candidate-unapproved.json`: 13 actual runtime files, 309,768,690 bytes before notices; exact SHA-256 `c1e130d056f11b10ec918752f8f6a77b35cf559ab124ae8c725449394b79e427`.
- `mnn-arm64-receipt-unapproved.json`: 506 actual compiler inputs and the exact ARM64 receipt; SHA-256 `21e9e3bad5864c542341945e22e20518c3ead00f64d163a271f9a2f84a69907e`.
- `review-input-index.json`: 16 original evidence/notice identities, recovered from the log and formatted as JSON. It is an index, not the underlying 16 files. Regenerate missing original notice/link files using the existing pinned candidate build procedure and compare each SHA/size before review.
- Exact candidate fingerprint: `9ad04bd5b62e10b905b2d58933be0d9995628414e24bc70533e626ea950bdc80`.
- The first two saved files were fetched back from the repository and their SHA-256 matched the original CI values exactly.

The isolated ARM64 runtime excludes the five previously identified BSD-style compiler inputs. This is not a finding that all rights are cleared. The ordinary MNN variant still has the documented BSD-linked input issue. No new license terms are authorized.

The independently separate [native host workflow №5](https://github.com/BauRP/pixel-perfect-replica/actions/runs/48711156270/job/149734520188) produced 112 seconds of genuinely new music, 251 notes, stereo 48 kHz PCM with the isolated host MNN. It does not prove Android playback or approve distribution.

## Exact review handoff

1. Review the actual 13 runtime files, original notices, linked inputs, model redistribution rights, embedded bank and text-only modification notice against the permitted Apache-2.0, MIT and Apache-2.0 WITH LLVM-exception terms. Record any unresolved rights instead of treating a source clue as permission.
2. Review the already user-authorized **project-compatible** 16-bin velocity profile (4, 12, …, 124) and the project's decoder. The new `scripts.fermata_compatible_review_input` command calculates exact proposed descriptor SHA and the exact velocity report SHA from the actual verified original conversion; it outputs only an UNAPPROVED review input, never a runtime descriptor or an approved manifest.
3. An independent reviewer must provide the exact review decisions and manifest and explicitly clear the corresponding policy entries before a complete APK can be assembled. Do not use these files as `offline-music-review/manifest.json`, infer approval from the existing hashes, or set runtime flags.
4. Once independently cleared, use the existing integrated private APK build. Actual fresh Android playback and separately authorized public delivery remain distinct from host generation.

No model binary, native library, audio recording, private credentials or license approval has been added to this folder.
