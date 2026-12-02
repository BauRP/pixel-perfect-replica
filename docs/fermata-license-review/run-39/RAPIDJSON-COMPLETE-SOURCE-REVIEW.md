# RapidJSON remaining compiler-header source review (2026-12-02)

Run 42 review inventory job [143127768265](https://github.com/BauRP/pixel-perfect-replica/actions/runs/46783078630/job/143127768265) lists the same 23 actual RapidJSON headers as run 39. The remaining 17 were fetched from exact MNN revision d407447ed56c4121a11ccbd266dc184ca1ead0c2. Each original source declares MIT and copyright THL A29 Limited and Milo Yip; no different license declaration was observed in those files. Six earlier headers are documented in RAPIDJSON-REVIEW.md. Neither msinttypes nor jsonchecker appears in the actual compiler list. Git blob identifiers for the 17 newly inspected sources:

| Header | Git blob |
|---|---|
| allocators.h | cc67c8971323c059df70eb47bd7b767f0f84a028 |
| document.h | d1b90eb0b466d40d38ec0b541d4d0b5733c8dbd9 |
| encodedstream.h | 223601c0599b4b32a8dd45e8bab6348bcc0d44f2 |
| encodings.h | 0b2446795015884d82c3efe6174618617652c280 |
| error/en.h | 2db838bff2399dd02deeadfdbf3af7d008588f63 |
| error/error.h | 9311d2f03bffebccce4cf1b96fb08d8c14b5c677 |
| internal/biginteger.h | a31c8a88d6eb429dd8f759724d2cf50fd06dd03c |
| internal/ieee754.h | c2684ba2a35ffa258645a5e88522b4fc706d2c6f |
| internal/itoa.h | 9b1c45cc1b4a883a7811e3b32ec5979ab99ed98e |
| internal/meta.h | d401edf85150d80c457d83212ce29b390d4aaed9 |
| internal/pow10.h | 02f475d705fcbc478c38b529863210595ffe14c4 |
| internal/stack.h | 45dca6a8b09eb48856ca0e7435498295a5470884 |
| internal/strfunc.h | 226439a767364577b3e8168104fb0d1575e4638a |
| internal/swap.h | 666e49f97b68d9dbf42304346391d4d2f82cd0bd |
| memorystream.h | 1d71d8a4f0e0ade2b598f995ff811c5570da1c9b |
| stream.h | 7f2643e4814257f125c53c7678ff8716635e5637 |
| stringbuffer.h | 4e38b82c3d9849e9d1930088494b240c4b2d3cc0 |

Source: https://github.com/alibaba/MNN/tree/d407447ed56c4121a11ccbd266dc184ca1ead0c2/3rd_party/rapidjson

This completes inspection of declared source licenses for the 23 recorded RapidJSON headers, not independent byte-level SHA-256 verification of each header. Exact NDK notices, remaining native sources and final linked distribution review are not cleared. Policy remains BLOCKED.
