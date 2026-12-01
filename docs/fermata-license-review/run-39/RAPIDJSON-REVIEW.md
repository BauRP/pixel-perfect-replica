# RapidJSON partial source review — 2026-12-02

Distribution remains BLOCKED; this is not a cleared manifest. Independent source inspection at MNN revision d407447ed56c4121a11ccbd266dc184ca1ead0c2, compared with the real run 39 review-inventory job 143081105439.

The log records 23 actual RapidJSON compiler input paths. None are within msinttypes or jsonchecker. Six actual original headers were reopened at the pinned revision and their MIT copyright/license declarations and Git blob IDs inspected. The build's recorded SHA-256 values below are evidence from CI, not independently recomputed in this review.

| Header | Original Git blob | CI SHA-256 |
|---|---|---|
| internal/diyfp.h | b6c2cf5618d4528d9bd22b9c3b37e87fa988ab03 | b7086c604d1e24a64e7a83fb23690e34e28397e82e80f29de115a522e498d806 |
| internal/dtoa.h | bf2e9b2e59a4952c45925e9b77453de417c4b6f7 | 77f2a85c791347e2df5823486651b7c64182b076522a0241bbb443646270d2d8 |
| internal/strtod.h | dfca22b65ac03b9cfae6d684fecd5e0c3dec7946 | 973a6a567707b5d706422d432681eb6d55b33fb6a58f081ea35f1f0f0610232a |
| rapidjson.h | 549936ffe06c4b40a28d15725d222df2f04ea705 | 240f786071b64c28c0a1dae3e3b05fc3ca93fa4882b1e36e56ee49fee3037b0a |
| reader.h | 44a6bcd30cf248b9cb193d1d82bf7451c6b1eed4 | 9312d9cb66f4de4308d01b097e390318128734777f0f26276a1c95e2fe5114bf |
| writer.h | 6f5b6903467adab203bb18c3d96a04465b9fc7ea | 012aee1720a98987ec479f78a1e9c31de1c4ec06a7ef29c92171c3db990cfe97 |

Original rapidjson.h includes msinttypes only under defined(_MSC_VER) && (_MSC_VER < 1800); otherwise it includes standard stdint.h and inttypes.h. Android NDK Clang ARM64 is not legacy Visual Studio; the actual compile input list contains neither of the BSD msinttypes headers. This is concrete evidence against their inclusion in this build, not a general legal clearance of all RapidJSON files or NDK. The other 17 headers, exact source hashes, extracted linker members, and original NDK notices remain to be reviewed before changing the policy.

Sources: https://github.com/alibaba/MNN/tree/d407447ed56c4121a11ccbd266dc184ca1ead0c2/3rd_party/rapidjson and https://github.com/BauRP/pixel-perfect-replica/actions/runs/46769135333/job/143081105439.
