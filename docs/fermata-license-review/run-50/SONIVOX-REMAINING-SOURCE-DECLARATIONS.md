# Sonivox remaining source declarations, exact run 50 inventory — 2026-12-02

Pinned original source: [M-HT/sonivox d07f6b355fbdfe79d60f0cb9192cbd8a317737e7](https://github.com/M-HT/sonivox/tree/d07f6b355fbdfe79d60f0cb9192cbd8a317737e7). Actual [run 50 compiler inventory](https://github.com/BauRP/pixel-perfect-replica/actions/runs/46881262397/job/143463713460) contains 62 Sonivox compiler inputs, 520 MNN inputs. The 62 original Sonivox input paths and SHA-256 values are now pinned in scripts/remaining_native_compiled_inventory.json, together with the four other recorded MNN third-party inputs (the other 23 RapidJSON inputs are separately pinned). These are CI-recorded hashes, not independently recomputed source-byte hashes in this review.

The first 65 lines of each remaining 49 exact original Sonivox files were opened at the pinned revision. 48 identify Sonic Network Inc. and explicitly declare Apache-2.0. One generated diagnostic message table has no file-specific declaration. Previous 13 inputs were inspected in run-43/SONIVOX-DLS-REVIEW.md and run-47/SONIVOX-SOURCE-REVIEW.md: ten explicit Apache-2.0, two empty files, one small compatibility macro header without file-specific license. Thus all 62 compiler input paths have a recorded source-declaration disposition (58 explicit Apache-2.0, two empty, two without file-specific declarations). This does not establish every embedded resource's complete license or full linked-binary attribution.

| Path under arm-wt-22k | Git blob | Declaration observed |
|---|---|---|
| host_src/eas_chorus.h | d84a53b2be2efd078a5f3d80dcadc7bf765e36f8 | Sonic Network Inc., Apache-2.0 |
| host_src/eas_config.h | 49c2ef2d04417903af4e9c2d9657bf865f454699 | Sonic Network Inc., Apache-2.0 |
| host_src/eas_debugmsgs.h | 25913bde32f0c3c97ef27b81f695b6798d7ec844 | Generated diagnostic message table, no file-specific declaration |
| host_src/eas_host.h | 8567432e317f357d52929486cc50cd7fd53d40b8 | Sonic Network Inc., Apache-2.0 |
| host_src/eas_report.c | 04a828c23d7138b48574a84751cb71bbc133d564 | Sonic Network Inc., Apache-2.0 |
| host_src/eas_report.h | b603b12abe758b0c69f44384b50e6a766cc981e8 | Sonic Network Inc., Apache-2.0 |
| host_src/eas_reverb.h | 559abede75353fa92a9026222ec0874488a2d483 | Sonic Network Inc., Apache-2.0 |
| host_src/eas_types.h | 56d0b53d7aa92ccf39ebd3122f0b3ddd0c227165 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_audioconst.h | 066148ef50760db61913700622687a15fdc923fd | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_chorus.c | 4a2c8d035c31a3ee9f335cea1c93fee10b24d042 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_chorusdata.c | ec71ff8a96e4e3b497b874798335871dfbc3ebe7 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_chorusdata.h | ec8daa455f28cf136143304e16615db1e92f8f72 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_data.c | 31a4e6ab28d84e55a84078cc59d618fe9dbc0283 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_data.h | 71e75f6ad8166b500c4f11e341d6d4c858c418cf | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_effects.h | 86dedacbd66aeaa215504ca4459c2ed154c6516b | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_flog.c | 16539f54a4710890a71daf4d31662c26b76ff2ff | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_math.c | 18f27e9d5c412313a861603359887e6e2d818a25 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_math.h | 1f9b96e2107dbc589b4d555f4e783794e8fa8beb | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_midi.c | 8cb043a278ba0b5a6f6c7fe5cdd970a9015e2cef | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_midi.h | 10649a07d8c4d11d9df1c82882b8e91c336b4763 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_midictrl.h | 46fdc4fd265fdb52496e77ab555bd5c9cb4b088f | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_miditypes.h | 015f08b220f0182da7eb829fd3089332d9d95279 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_mixbuf.c | db5bd0214805bea0c41324442403124869a1e360 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_mixer.c | 9ccdaf8f8113752507457d452f6733a09a7ed364 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_mixer.h | b2eb33bedfe61d3ec5cf8613af41dd3eb7174b16 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_pan.c | ae4c69dda9214e9de80bbd2b6a2da402e28a871d | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_pan.h | 7b3cba5e246e6c713e3da106440a38db48a78d56 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_parser.h | 96ec35b5a5765efc68e12a4768e88a427ae135c6 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_pcm.h | 4fc77e94076bd19f334c21c27bec289fbd76daf5 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_pcmdata.h | ae18d6de3ae17aa6d846765c9b3d31fee86b92ec | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_public.c | a0b183cba4d235d4eabe6311bd7e6921a7cb93bb | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_reverb.c | cd5befe3c0812b91f1dc03d6fc6b51469125109c | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_reverbdata.c | db34b4867c0273166ec4a84c323bb8908e256a77 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_reverbdata.h | 926ea2ed3ff85f6f651a6dd37a15b44e0c1d6815 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_smf.h | 37c0790cc32f1904c59fca0823a9e3dd4201c15c | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_smfdata.c | 383d7f3bb3940230936c246f7f8188f7043d699a | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_smfdata.h | 8f0883992acc764c44476d184679a7205bf43cb5 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_sndlib.h | 416be6e859c05d43051e099cb540c4c730b02aba | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_synth.h | 6274b7db5a513a7bbf9ff9f237f009a6ebed7439 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_synth_protos.h | b03af0f1e7c5164acb269da0bdea09ab0e40e108 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_synthcfg.h | 78a41788317b2f866d6d065f6e51e1d543f2b2f3 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_tcdata.c | 65ba49ed525b202fcdb88b7ad2a578df6732b0d8 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_tcdata.h | 8b9dec5b0198642f4ddbda8d48cde1f26a0ba7ea | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_tonecontrol.c | cceb7f98b1f3b021c88c9b97b0f9631aa4a25822 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_vm_protos.h | 20f7c098dd9c78f202942b1ba5fad8acffbaaccc | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_voicemgt.c | 847ce6c8df7903e149f442391248dda5989a1b47 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_wt_IPC_frame.h | 29d77aa54cf8c47accc21eb2144cdc18fd619da8 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_wtengine.h | bba7a5eae2bd6f4c57fe360682a99827b3bf1 | Sonic Network Inc., Apache-2.0 |
| lib_src/eas_wtsynth.h | 90a7ad89dc9160bad3da701580f34082745928bb | Sonic Network Inc., Apache-2.0 |

The entire generated eas_debugmsgs.h text was also opened. It identifies automatically extracted diagnostic strings, including references to removed DLS code; this is not evidence that DLS parser code was compiled. The four sources named on actual message entries (eas_mdls.c, eas_imaadpcm.c, eas_hostmm.c, eas_main.c) have Apache-2.0 declarations at the exact revision. Their Git blobs are respectively 1595b603a067609161e72d609c68e92e5d65d02f, 41280b543cfbddf15256a6f02b2719f9ce2584b7, 606f9fbcd9b40251ecda2b1d2575a117bd7a08fb, 5cbf064b84f3cc76e15c1d22027930bc1f1c0c91. This is source provenance evidence, not independent string-by-string correspondence, final distribution approval, or a reason to remove error reporting. The upstream NOTICE identifies Sonic Network Inc. Apache-2.0 (blob 1f00f30417fee072b527d9e94417e0f9234e9998); upstream LICENSE Apache-2.0 (blob d645695673349e3947e8e5ae42332d0ac3164cd7). The four excluded DLS compiler inputs remain absent in the current Sonivox inventory, and run 50 rendered genuine piano, cello, and percussion PCM with the embedded bank.

Exact MNN native and NDK attribution, final linked artifact review, and the two Sonivox header scope questions remain open. No allowed license expression added, no music bundle approval, no production activation.
