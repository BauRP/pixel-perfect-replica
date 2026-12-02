# MNN FlatBuffers / half compiler source declarations — 2026-12-02

Exact pinned MNN d407447ed56c4121a11ccbd266dc184ca1ead0c2. Run 48 [inventory](https://github.com/BauRP/pixel-perfect-replica/actions/runs/46852723540/job/143364128166) records three FlatBuffers inputs and one half input in addition to 23 RapidJSON inputs. Initial source portions independently inspected at this revision:

| Source | Git blob | Observed declaration |
|---|---|---|
| 3rd_party/flatbuffers/include/flatbuffers/base.h | 2e84bd66be9e43183dc677f704253b3908dbdb8e | No file-level declaration in inspected first 60 lines; component Apache-2.0 notice already saved, scope review remains |
| 3rd_party/flatbuffers/include/flatbuffers/flatbuffers.h | 7d2c3e41d9f4d505a7c245801d3d52ce5152800d | Google Inc. Apache-2.0 |
| 3rd_party/flatbuffers/include/flatbuffers/stl_emulation.h | 028cc6fd23ead8ebe17072e26127b1adcbc3adab | Google Inc. Apache-2.0 |
| 3rd_party/half/half.hpp | efe081afdefaf34c3719e040160cb5c7f04d6083 | Christian Rau MIT terms |

No complete file scan or final distribution approval implied. Exact component attribution and remaining MNN/Sonivox/NDK source and linked-artifact review remain. Production policy BLOCKED.

Source: https://github.com/alibaba/MNN/tree/d407447ed56c4121a11ccbd266dc184ca1ead0c2/3rd_party
