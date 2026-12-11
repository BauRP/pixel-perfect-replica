# Historical Skia provenance for MNN CV components

Date: 2026-12-02. Distribution remains BLOCKED.

MNN pinned revision: d407447ed56c4121a11ccbd266dc184ca1ead0c2.
Historical Skia chrome/m69 revision: e110fd1ebd2d559838c49a8821ebf18986bd6ec2 (pinned commit, not mutable branch).
The historical [LICENSE](https://github.com/google/skia/blob/e110fd1ebd2d559838c49a8821ebf18986bd6ec2/LICENSE) Git blob fc53e3ec952a9c665c2cc0671c84930e3c040cd7 contains the three BSD redistribution conditions and warranty disclaimer. Original AOSP 2006 and Google Inc. 2015 copyright declarations occur in the matching files. The generated Matrix and Rect documentation headers retain the same July 13, 2018 timestamps. MNN modifications are identified in four headers.

Comparison method: distinct source lines, trim and collapse whitespace, length >=32, exclude lines beginning with //, /*, *, #; count exact normalized intersections. Counts are not a byte-for-byte ancestry proof or an exhaustive license audit.

| MNN file | Historical Skia file | Matching / MNN distinct lines |
|---|---|---:|
| [include/MNN/Matrix.h](https://github.com/alibaba/MNN/blob/d407447ed56c4121a11ccbd266dc184ca1ead0c2/include/MNN/Matrix.h) | [include/core/SkMatrix.h](https://github.com/google/skia/blob/e110fd1ebd2d559838c49a8821ebf18986bd6ec2/include/core/SkMatrix.h) | 221/412 |
| [include/MNN/Rect.h](https://github.com/alibaba/MNN/blob/d407447ed56c4121a11ccbd266dc184ca1ead0c2/include/MNN/Rect.h) | [include/core/SkRect.h](https://github.com/google/skia/blob/e110fd1ebd2d559838c49a8821ebf18986bd6ec2/include/core/SkRect.h) | 59/158 |
| [source/cv/Matrix_CV.cpp](https://github.com/alibaba/MNN/blob/d407447ed56c4121a11ccbd266dc184ca1ead0c2/source/cv/Matrix_CV.cpp) | [src/core/SkMatrix.cpp](https://github.com/google/skia/blob/e110fd1ebd2d559838c49a8821ebf18986bd6ec2/src/core/SkMatrix.cpp) | 139/279 |
| [source/cv/SkNx.h](https://github.com/alibaba/MNN/blob/d407447ed56c4121a11ccbd266dc184ca1ead0c2/source/cv/SkNx.h) | [src/core/SkNx.h](https://github.com/google/skia/blob/e110fd1ebd2d559838c49a8821ebf18986bd6ec2/src/core/SkNx.h) | 173/174 |
| [source/cv/SkNx_neon.h](https://github.com/alibaba/MNN/blob/d407447ed56c4121a11ccbd266dc184ca1ead0c2/source/cv/SkNx_neon.h) | [src/opts/SkNx_neon.h](https://github.com/google/skia/blob/e110fd1ebd2d559838c49a8821ebf18986bd6ec2/src/opts/SkNx_neon.h) | 257/259 |

Exact Git blob IDs (not SHA256):
- include/MNN/Matrix.h: 0065711f58e80c480ff2179b74a0ae87b877b91e; include/core/SkMatrix.h: fb1cef26620756d333ec49a75e6afd3a5df08cfd
- include/MNN/Rect.h: 87b95479eed4cfd9c9b462d04fd67554d622d632; include/core/SkRect.h: 2ba6b2234ad981b5b3aad1d2c914175f0d72137b
- source/cv/Matrix_CV.cpp: 3d93755b314ae3568656b3ef96c78c6a35873af1; src/core/SkMatrix.cpp: 089e9a9e5b0439aae19135f575c2db53862533c1
- source/cv/SkNx.h: 808bb48729cbf72f9926cd7c0cafb1a5549d39cd; src/core/SkNx.h: 1636dde774adcc869c9cccc02f30b9df92701949
- source/cv/SkNx_neon.h: 4b9bfcb3950839ae4332004b911859372b4ade83; src/opts/SkNx_neon.h: 020c40204935d00b899b123afb12f2765351d97d

Prior actual linked Matrix_CV.cpp.o contribution established in run 53. Confirmed native [run 46902103328](https://github.com/BauRP/pixel-perfect-replica/actions/runs/46902103328), 6/6 jobs success; runtime job 143534221256 confirms only the JNI export. Review-inventory job 143538294721: MNN binary 92,667,120 bytes, SHA256 367b32c4a87411c3ff12b03a3173b94786dbff68191ece60f528606744857e00; prior run 46900886658 had 93,950,880 bytes, SHA256 20b59910888397feea5bf98f2af6732e72a43020c5677104060fd3e32748fc4f. Actual reduction 1,283,760 bytes (~1.37%). Candidate before notices 310,196,938 bytes. Matrix_CV.cpp.o remains in BOTH nonzero contributingArchiveMembers and extractedArchiveMembers. Therefore JNI localization/GC does not resolve BSD inclusion. Do not repeat this same optimization as a licensing solution. No license approval or production inference claim. Compiled header content can still contribute even if an archive object disappears. BSD-3-Clause is not authorized under current user instructions. This evidence must not clear the policy or substitute for a complete review of distributed bytes and applicable notices.

## 11 декабря 2026 — новое разрешение BSD-3-Clause
Пользователь прямо разрешил BSD-3-Clause. Историческое утверждение о запрете типа лицензии выше больше не актуально. Оригинальный [LICENSE](skia-m69-original-LICENSE) сохранён с точным upstream blob fc53e3ec952a9c665c2cc0671c84930e3c040cd7. Повторно получены все пять оригинальных MNN source files с pinned revision: их blob IDs совпали с перечисленными выше, заголовки содержат AOSP 2006 либо Google Inc. 2015 и BSD-style declaration; изменения Alibaba/MNN отмечены в оригиналах. Это не завершённый юридический review всего пакета и не разрешение на другие BSD-варианты. Реальный linked inventory, точные уведомления и независимое подтверждение остаются обязательными.
