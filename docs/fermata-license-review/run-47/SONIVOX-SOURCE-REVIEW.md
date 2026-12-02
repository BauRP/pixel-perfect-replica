# Sonivox source review supplement — 2026-12-02

Fermata #47 review-inventory job [143340093386](https://github.com/BauRP/pixel-perfect-replica/actions/runs/46845703869/job/143340093386) includes 62 recorded arm-wt-22k/fakes inputs after the DLS exclusion. The following ten pinned source files were independently opened at revision d07f6b355fbdfe79d60f0cb9192cbd8a317737e7. Seven carry Sonic Network Inc. Apache-2.0 declarations; two are empty; one tiny log compatibility header has no file-specific declaration. The SHA-256 values here are recorded by CI, not independently recomputed. The two empty files share the standard empty Git blob. No blanket distribution approval is asserted.

| Source | Git blob | Recorded SHA-256 | Observed declaration |
|---|---|---|---|
| arm-wt-22k/host_src/eas_build.h | a65f8a63127976ff35b6107bea5051ff6bade861 | eba4be05e50c2a66917eb3cbdc611f1c83773f252b2bb77efb67437e808d623c | Apache-2.0 |
| arm-wt-22k/host_src/eas_config.c | 0b923579b1bc903814272378f5cd4a7ad4933682 | f8c001a4b7f1bf79e2f50ea0ec53d9c394cc83c0594f0972c4bfb57eb6cce0b9 | Apache-2.0 |
| arm-wt-22k/host_src/eas_hostmm.c | 606f9fbcd9b40251ecda2b1d2575a117bd7a08fb | 69b316da95758b8f122afcca43c98d007a3ddc42576102e7a49495b82bf5e3b0 | Apache-2.0 |
| arm-wt-22k/lib_src/eas_pcm.c | ff3f6f9e9f9299063914e55db0948e6cf2277c6b | f5e380cdabaa82029e3133f55ef12700acfa539a8388f2af4ac41aac026e7af2 | Apache-2.0 |
| arm-wt-22k/lib_src/eas_pcmdata.c | 2d85ac2e410163d3f7a2f0475d30782bc9e9ee53 | 8ee9894a3d0e738b2348d1324dba20bb44c0ff13070c65e1e4db700e43128777 | Apache-2.0 |
| arm-wt-22k/lib_src/eas_smf.c | 4f8db9d6ac799b721d110f82f88e1fe97c628aaf | e2859502c4bfbe781030b06a6b69c5e3ac8c9be5d2e25a76d61db5f5162846f5 | Apache-2.0 |
| arm-wt-22k/lib_src/eas_mididata.c | 4463b7e76c4ab1fcc3b3c99358cf427acd6aa5c4 | acf38ca83923dde86ea1e0ac21daec6cebcd29d8468f42ddd986681fd90862ac | Apache-2.0 |
| fakes/cutils/log.h | e69de29bb2d1d6434b8b29ae775ad8c2e48c5391 | e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 | Empty source |
| fakes/media/MediaPlayerInterface.h | e69de29bb2d1d6434b8b29ae775ad8c2e48c5391 | e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 | Empty source |
| fakes/log/log.h | a2cf5e2d3438d74a289e2c4e84ecd127529d843a | 4f1ac7c1c858d31f30afc64d16a52ce8c5f6801e7d2414cb7d27c5fe5507cd8d | Trivial compatibility macros; no file-specific declaration, not independently cleared |

Source: https://github.com/M-HT/sonivox/tree/d07f6b355fbdfe79d60f0cb9192cbd8a317737e7

Remaining source declarations, final linked artifact attribution and exact NDK notices require review. Velocity conversion is separately unresolved. Distribution remains BLOCKED.
