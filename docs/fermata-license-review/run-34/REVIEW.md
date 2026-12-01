# Actual native music license review — 2026-12-01

**Status: partial review, distribution remains BLOCKED.** This directory is historical review evidence, not `offline-music-review/manifest.json` and not a license clearance. The user authorized Apache-2.0, MIT and Apache-2.0 WITH LLVM-exception on 2026-12-01. The candidate predates the LLVM permission; its historical policy is intentionally preserved.

## Actual build

- [Fermata run 34, review job](https://github.com/BauRP/pixel-perfect-replica/actions/runs/46681844676/job/142768799236), all six jobs successful.
- 13 actual runtime files, 311,569,122 bytes before notices.
- MNN 3.6.1 revision d407447ed56c4121a11ccbd266dc184ca1ead0c2; binary 20b59910888397feea5bf98f2af6732e72a43020c5677104060fd3e32748fc4f; 520 recorded upstream compilation inputs; 546 extracted archive members; compiler groups FlatBuffers, half, RapidJSON.
- Sonivox revision d07f6b355fbdfe79d60f0cb9192cbd8a317737e7; binary 98237cff5be8db0e5886536d6ccfacd5d1a6d3c7607c0f31be997de57f8c2518; 68 recorded upstream compilation inputs; 43 extracted archive members.
- Soundbank source arm-wt-22k/lib_src/wt_22khz.c, SHA256 785f4f25f13d050e998ed746e5c8fb4b9eaa3135907032e6a43ba48e70e2e64f, bound to the actual Sonivox binary by CI.
- NDK 27.2.12479018; both libraries link the same four static runtime archives (libc++_static.a, libc++abi.a, libunwind.a, libclang_rt.builtins-aarch64-android.a), exact archive hashes in candidate-unapproved.json.

## Source notice conclusions

The six original upstream files below were fetched from the exact revisions and their SHA-256 values calculated independently from the original bytes, all matching the historical build receipts. Preserve original CRLF and LF bytes. The index records the corresponding Git blob IDs and SHA-256 values.

| Component | Terms and evidence | Remaining scope |
|---|---|---|
| Fermata weights and original tokenizer | [Pinned model card](https://huggingface.co/haster/Fermata-0.2B-v1/blob/18b647098f579ee41db67c0ad4c7f7f39ce0eac1/README.md) declares Apache-2.0; weights and vocabulary hashes in candidate | Confirm artifact-level attribution and converted output, decoder source not published in inspected tree |
| MNN | Original MNN_LICENSE matched | Confirm full compiled-source inventory and all applicable attribution |
| FlatBuffers | Original FLATBUFFERS_LICENSE matched, Apache-2.0 | Compiler group present |
| half | Original HALF_LICENSE matched; Christian Rau copyright and MIT terms | Compiler group present |
| RapidJSON | Original RAPIDJSON_LICENSE matched; THL A29 Limited and Milo Yip, MIT main code | License also covers distinct BSD msinttypes and JSON jsonchecker; both flagged paths absent in this receipt, but full source/header inventory needs review before final clearance |
| Sonivox | Original SONIVOX_LICENSE and SONIVOX_NOTICE matched, Apache-2.0; Sonic Network Inc. attribution | Check actual compiled source and bank scope |
| Android NDK static runtime | [Android NDK C++ support](https://developer.android.com/ndk/guides/cpp-support) confirms LLVM Apache-2.0 with exceptions; [r27c change log](https://github.com/android/ndk/wiki/Changelog-r27) identifies clang-r522817c | Exact cached NDK_NOTICE (522923 bytes) and NDK_TOOLCHAIN_NOTICE (806124 bytes) hashes recorded but full bytes not independently examined in this session; determine applicable embedded notices for actual archive members, not every unrelated item in aggregated notices |

No new license permission is needed for the three authorized expressions. Do not mark the distribution policy CLEARED solely because these six notice hashes match. The source review files in this directory are not automatically copied into a distributable bundle.

## Original REMI+ source

Inspected [model files](https://huggingface.co/haster/Fermata-0.2B-v1/tree/main), [tokenizer files](https://huggingface.co/haster/Fermata-0.2B-v1/tree/main/tokenizer), [samples](https://huggingface.co/haster/Fermata-0.2B-v1/tree/main/samples) and [author discussion](https://huggingface.co/haster/Fermata-0.2B-v1/discussions/1). The published tokenizer folder contains only vocab.json and bpe.json; the two generated MIDI samples have no paired token sequences. The model card documents 24 TPQN, the atomic training stream, original plan tokens and the +1 drum offset, but does not specify the complete track mapping, timing/duration/velocity decode or CONTINUE format. No original decoder source or sufficient reference pairs were located. Do not infer missing semantics from another REMI implementation or enable LIVE. The adjacent author-request.md is ready to send, not sent.
