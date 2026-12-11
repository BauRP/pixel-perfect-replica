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

## 2026-12-11 — recovered exact materials and compatible decoder result

The `licenses/` directory now holds six original license/notice files recovered from the pinned MNN and Sonivox revisions, plus the deterministically reconstructed modification notice. All seven matched the size and SHA-256 in the actual CI review-input index before being saved. The separate MNN ARM64 receipt is also preserved. Of the 16 indexed inputs, 8 have been recovered (7 notices and the MNN receipt); the remaining 8 original files are not present here: Fermata upstream README, both NDK notices, Sonivox receipt, and both link-evidence files for each native runtime. The preserved MNN receipt is named `mnn-arm64-receipt-unapproved.json` rather than its original indexed path.

[Actual compatible decoder report, Fermata №163](https://github.com/BauRP/pixel-perfect-replica/actions/runs/48714823435/job/149747905222) is saved as `compatible-decoder-unapproved.json`. The convert job succeeded, including 57 unit tests and the exact unapproved input step. Proposed codec SHA-256: `60c232dd6071c09d9b5a69828d4814bcf6810bf7fde4f7cdebc4e4380458dfbb`, 445437 bytes; compatible velocity report SHA-256: `5e6ff097250a98167ca1fb568d9294d4b9d97de49dd0a58cefa4a95386e76584`. No approval flags set. This is the actual report, not a runnable descriptor.

## 11 декабря 2026 — восстановленные оригиналы и закрытый тест
Fermata №168 job 149793706403 восстановил оригинальные Fermata README, оба NDK notices и Sonivox receipt. Из восстановленных частей повторно рассчитаны SHA-256 и размеры; все четыре совпали с историческим run9 index, сохранены в commit 71e3075f306b95199dfac5ce96ba4bcd8b1f665a. Итого 12/16 original inputs, четыре linker files не сохранены в репозитории. Owner-private-test-manifest.json является точной технической конфигурацией закрытого теста по разрешению владельца, не независимым лицензионным допуском, не разрешением публичной поставки. Явный --private-test в существующем local build path и закрытый CI candidate №11 должны проверить реальные бинарники, модель, notices, подпись и структуру APK. Публичная публикация этого пакета запрещена. Реальная Android генерация ещё не подтверждена.
