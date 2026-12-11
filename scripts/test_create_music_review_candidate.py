import copy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from scripts import create_music_review_candidate as candidate
from scripts import collect_native_music_evidence as evidence
from scripts.assemble_reviewed_music_bundle import preflight, build_evidence_fingerprint, require_matching_build_review, require_exact_native_notices, require_exact_upstream_notices, require_reviewed_native_inputs

class CandidateTests(TestCase):
    def test_inventory_is_bound_to_real_bytes_but_never_approved(self):
        with TemporaryDirectory() as temp:
            root=Path(temp)
            model=root/"mnn"
            model.mkdir()
            names=[name.removeprefix("model/") for name,role in candidate.REQUIRED.items()
                   if role in ("model","tokenizer")]
            for name in names:
                path=model/name
                path.parent.mkdir(parents=True,exist_ok=True)
                path.write_bytes(name.encode())
            (root/"conversion.json").write_text(json.dumps({"files":{n:{} for n in names},"mnnRevision":"a"*40}))
            for name in ("FERMATA_UPSTREAM_README.md","MNN_LICENSE"):
                (root/name).write_text("fixture")
            mnn=root/"mnn.so";mnn.write_bytes(b"runtime-fixture")
            synth=root/"synth.so";synth.write_bytes(b"synth-fixture")
            bank=root/"bank.json"
            proof={"schemaVersion":1,"embedded":True,"revision":candidate.SONIVOX_REVISION,
                "sourcePath":"arm-wt-22k/lib_src/wt_22khz.c","sourceSha256":candidate.BANK_SHA,
                "librarySha256":candidate.digest(synth)}
            bank.write_text(json.dumps(proof))
            with patch.object(candidate,"verify_conversion_files") as verify, \
                 patch.object(candidate,"verify_evidence",return_value={"scope":"compiler-inputs-not-final-link-inclusion"}) as native:
                
                data=candidate.build_candidate(model,mnn,synth,bank,root/'mnn-evidence',root/'synth-evidence')
                verify.assert_called_once()
                self.assertEqual(native.call_count,2)
                self.assertEqual(set(data['nativeBuildEvidence']),{'mnn','sonivox'})
                self.assertIsNone(data["reviewedBy"])
                self.assertEqual(data["reviewStatus"],"UNAPPROVED")
                self.assertEqual(data["distributionPolicy"]["status"],"BLOCKED")
                self.assertEqual(data["distributionPolicy"]["allowedLicenses"],["Apache-2.0","MIT","Apache-2.0 WITH LLVM-exception","BSD-3-Clause"])
                self.assertTrue(any(b["component"]=="RapidJSON" and b["license"]=="MIT"
                                    for b in data["distributionPolicy"]["additionalReview"]))
                self.assertTrue(any(b["component"]=="Exact distribution evidence"
                                    for b in data["distributionPolicy"]["blockers"]))
                self.assertEqual(len(data["files"]),len(candidate.REQUIRED))
                self.assertEqual(data["buildEvidenceSha256"],build_evidence_fingerprint(data))
                self.assertEqual(next(f["sha256"] for f in data["files"] if f["role"]=="synth-arm64"),candidate.digest(synth))
                with self.assertRaises(ValueError):preflight(data)
                synth.write_bytes(b"different")
                with self.assertRaisesRegex(ValueError,"does not match"):candidate.build_candidate(model,mnn,synth,bank,root/'mnn-evidence',root/'synth-evidence')

    def test_flagged_native_inputs_require_exact_authorized_decisions(self):
        sha="a"*64
        actual={"nativeBuildEvidence":{
            "mnn":{"additionalLicenseReviewPaths":["source/cv/Matrix_CV.cpp"],
                   "additionalLicenseReviewInputs":[{"path":"source/cv/Matrix_CV.cpp","sha256":sha}]},
            "sonivox":{"additionalLicenseReviewPaths":[],"additionalLicenseReviewInputs":[]}}}
        review={"files":[
            {"path":"libsoundworld_fermata_mnn.so","role":"mnn-arm64","license":"Apache-2.0 AND MIT"},
            {"path":"licenses/NOTICE","role":"notice","license":"MIT"}],
            "reviewedNativeInputs":[{"kind":"mnn","path":"source/cv/Matrix_CV.cpp","sha256":sha,
                "license":"MIT","noticePath":"licenses/NOTICE","owner":"test fixture owner",
                "sourceUrl":"https://example.invalid/source"}]}
        # Synthetic authorized control only, NOT a license decision for MNN.
        require_reviewed_native_inputs(review,actual)
        bsd=copy.deepcopy(review)
        bsd["files"][0]["license"]="Apache-2.0 AND BSD-3-Clause"
        bsd["files"][1]["license"]="BSD-3-Clause"
        bsd["reviewedNativeInputs"][0]["license"]="BSD-3-Clause"
        require_reviewed_native_inputs(bsd,actual) # synthetic permission contract only
        for field,value in (("sha256","b"*64),("path","other.cpp"),("license","BSD-2-Clause"),
                            ("noticePath","missing"),("owner","")):
            modified=copy.deepcopy(review);modified["reviewedNativeInputs"][0][field]=value
            with self.subTest(field=field),self.assertRaises(ValueError):
                require_reviewed_native_inputs(modified,actual)
        modified=copy.deepcopy(review);modified["reviewedNativeInputs"]=[]
        with self.assertRaisesRegex(ValueError,"Exact flagged native input review required"):
            require_reviewed_native_inputs(modified,actual)
        modified=copy.deepcopy(review);modified["files"][0]["license"]="Apache-2.0"
        with self.assertRaisesRegex(ValueError,"not covered"):
            require_reviewed_native_inputs(modified,actual)
        changed=copy.deepcopy(actual);changed["nativeBuildEvidence"]["mnn"]["additionalLicenseReviewInputs"]=[]
        with self.assertRaisesRegex(ValueError,"Incomplete flagged native input evidence"):
            require_reviewed_native_inputs(review,changed)

    def test_distribution_requires_exact_original_native_notices(self):
        notice={"sha256":"a"*64,"sizeBytes":12}
        other={"sha256":"b"*64,"sizeBytes":24}
        candidate_data={"nativeBuildEvidence":{
            "mnn":{"notices":{"MNN_LICENSE":notice,"NDK_NOTICE":other}},
            "sonivox":{"notices":{"SONIVOX_NOTICE":notice,"NDK_NOTICE":other}}}}
        review={"files":[{"path":"licenses/"+name,"role":"notice",**record}
                         for name,record in (("MNN_LICENSE",notice),("SONIVOX_NOTICE",notice),("NDK_NOTICE",other))]}
        require_exact_native_notices(review,candidate_data)
        incomplete=copy.deepcopy(review)
        incomplete["files"].pop()
        with self.assertRaisesRegex(ValueError,"Missing or changed original native notice"):
            require_exact_native_notices(incomplete,candidate_data)
        changed=copy.deepcopy(review)
        changed["files"][1]["sha256"]="c"*64
        with self.assertRaisesRegex(ValueError,"Missing or changed original native notice"):
            require_exact_native_notices(changed,candidate_data)
        conflicting=copy.deepcopy(candidate_data)
        conflicting["nativeBuildEvidence"]["sonivox"]["notices"]["NDK_NOTICE"]=notice
        with self.assertRaisesRegex(ValueError,"Conflicting original native notice"):
            require_exact_native_notices(review,conflicting)

    def test_original_model_card_and_conversion_license_are_required(self):
        upstream=[{"name":"FERMATA_UPSTREAM_README.md","sha256":"a"*64,"sizeBytes":8278},
                  {"name":"MNN_LICENSE","sha256":"b"*64,"sizeBytes":11346}]
        actual={"upstreamEvidence":upstream}
        review={"files":[{"path":"licenses/"+item["name"],"role":"notice",
                          "sha256":item["sha256"],"sizeBytes":item["sizeBytes"]}
                         for item in upstream]}
        require_exact_upstream_notices(review,actual)
        changed=copy.deepcopy(review);changed["files"][0]["sha256"]="c"*64
        with self.assertRaisesRegex(ValueError,"original upstream notice"):
            require_exact_upstream_notices(changed,actual)
        with self.assertRaisesRegex(ValueError,"original upstream notice"):
            require_exact_upstream_notices({"files":review["files"][1:]},actual)
        with self.assertRaisesRegex(ValueError,"original model/runtime notice inventory"):
            require_exact_upstream_notices(review,{"upstreamEvidence":upstream[:1]})

    def test_actual_mnn_bsd_clues_cannot_be_silently_omitted(self):
        paths=["include/MNN/Matrix.h","include/MNN/Rect.h","source/cv/Matrix_CV.cpp",
               "source/cv/SkNx.h","source/cv/SkNx_neon.h","source/core/example.cpp"]
        self.assertEqual(evidence.additional_review_paths("mnn",paths),sorted(paths[:-1]))
        self.assertEqual(evidence.additional_review_paths("sonivox",paths),[])

    def test_source_review_clues_are_bound_to_actual_inputs_without_approval(self):
        with TemporaryDirectory() as temp:
            root=Path(temp)
            a=root/"a.c";a.write_text("int x;\n/* Copyright example */\n/* SPDX-License-Identifier: Apache-2.0 */\n")
            b=root/"b.h";b.write_text("int y;\n")
            inputs=[{"path":path.name,"sha256":evidence.digest(path)} for path in (a,b)]
            result=evidence.source_declarations(root,inputs)
            summary=evidence.verify_source_declarations(result,inputs)
            self.assertEqual(summary["inputsWithClues"],1)
            self.assertEqual(summary["inputsWithoutClues"],1)
            self.assertEqual(result["records"][0]["excerpts"][0]["line"],2)
            changed=copy.deepcopy(result);changed["records"][0]["sourceSha256"]="0"*64
            with self.assertRaisesRegex(ValueError,"differs from compiler inputs"):
                evidence.verify_source_declarations(changed,inputs)
            changed=copy.deepcopy(result);changed["records"][0]["excerpts"].pop()
            with self.assertRaisesRegex(ValueError,"Invalid original source declaration excerpts"):
                evidence.verify_source_declarations(changed,inputs)
            b.write_text("changed")
            with self.assertRaisesRegex(ValueError,"changed during source review"):
                evidence.source_declarations(root,inputs)

    def test_review_binding_rejects_changed_evidence_or_runtime_inventory(self):
        actual={"schemaVersion":1,"model":"haster/Fermata-0.2B-v1","runtime":"Alibaba/MNN",
                "sourceWeightsSha256":"a"*64,"sourceVocabularySha256":"b"*64,
                "mnnRevision":"c"*40,"bankEvidence":{"embedded":True},
                "upstreamEvidence":[{"name":"LICENSE","sha256":"d"*64}],
                "nativeBuildEvidence":{"mnn":{"receiptSha256":"e"*64}},
                "files":[{"path":"model/llm.mnn","role":"model","sizeBytes":1,"sha256":"f"*64}]}
        actual["buildEvidenceSha256"]=build_evidence_fingerprint(actual)
        review=copy.deepcopy(actual)
        review["reviewedBuildEvidenceSha256"]=actual["buildEvidenceSha256"]
        review["files"][0].update(owner="reviewed owner",license="Apache-2.0")
        review["files"].append({"path":"LICENSE","role":"notice"})
        require_matching_build_review(review,actual)
        changed=copy.deepcopy(actual)
        changed["nativeBuildEvidence"]["mnn"]["receiptSha256"]="0"*64
        with self.assertRaisesRegex(ValueError,"Candidate evidence fingerprint differs"):
            require_matching_build_review(review,changed)
        changed["buildEvidenceSha256"]=build_evidence_fingerprint(changed)
        with self.assertRaisesRegex(ValueError,"not bound"):
            require_matching_build_review(review,changed)
        review["files"][0]["sha256"]="1"*64
        with self.assertRaisesRegex(ValueError,"inventory differs"):
            require_matching_build_review(review,actual)
        review.pop("reviewedBuildEvidenceSha256")
        with self.assertRaisesRegex(ValueError,"not bound"):
            require_matching_build_review(review,actual)

    def test_reviewed_codec_derivation_preserves_original_candidate_and_every_other_byte(self):
        import hashlib
        from scripts.assemble_reviewed_music_bundle import require_reviewed_codec_descriptor
        original=b'{"decoderStatus":"not-implemented","tokensById":["<BAR>","<EOS>"]}'
        derived=original.replace(b'not-implemented',b'verified-original',1)
        def sha(raw):return hashlib.sha256(raw).hexdigest()
        actual={"schemaVersion":1,"model":"haster/Fermata-0.2B-v1","runtime":"Alibaba/MNN",
                "sourceWeightsSha256":"a"*64,"sourceVocabularySha256":"b"*64,
                "mnnRevision":"c"*40,"bankEvidence":{},"upstreamEvidence":[],
                "nativeBuildEvidence":{},"files":[
                    {"path":"tokenizer/codec.json","role":"tokenizer","sizeBytes":len(original),"sha256":sha(original)},
                    {"path":"model/llm.mnn","role":"model","sizeBytes":1,"sha256":"f"*64}]}
        actual["buildEvidenceSha256"]=build_evidence_fingerprint(actual)
        review=copy.deepcopy(actual)
        review["reviewedBuildEvidenceSha256"]=actual["buildEvidenceSha256"]
        review["velocityCalibration"]={"reviewedReportSha256":"e"*64}
        self.assertIsNone(require_matching_build_review(review,actual))
        review["files"][0].update(sizeBytes=len(derived),sha256=sha(derived))
        with self.assertRaisesRegex(ValueError,"inventory differs"):
            require_matching_build_review(review,actual,original)
        with self.assertRaisesRegex(ValueError,"descriptor review required"):
            require_reviewed_codec_descriptor(review,derived)
        review["decoderReview"]={"schemaVersion":1,"reviewedBy":"test-only","reviewedAt":"2026-12-08",
            "originalCodecSha256":sha(original),"reviewedCodecSha256":sha(derived),
            "reviewedVelocityReportSha256":"e"*64,"reviewedBuildEvidenceSha256":actual["buildEvidenceSha256"]}
        self.assertEqual(require_matching_build_review(review,actual,original),derived)
        require_reviewed_codec_descriptor(review,derived)
        self.assertEqual(actual["files"][0]["sha256"],sha(original))
        # A separate user-authorized compatible report requires the distinct
        # marker. Original and compatible approvals cannot be interchanged.
        profile=json.loads((Path(__file__).parent/"fermata_project_velocity_v1.json").read_text())
        compatible=original.replace(b'not-implemented',b'verified-compatible-v1',1)
        raw=json.dumps(profile)
        project=copy.deepcopy(review)
        project["velocityCalibration"]={"schemaVersion":1,"reviewedBy":"test-only","reviewedAt":"2026-12-11",
            "reportJson":raw,"reviewedReportSha256":sha(raw.encode())}
        project["files"][0].update(sizeBytes=len(compatible),sha256=sha(compatible))
        project["decoderReview"].update(reviewedCodecSha256=sha(compatible),
            reviewedVelocityReportSha256=sha(raw.encode()))
        self.assertEqual(require_matching_build_review(project,actual,original),compatible)
        require_reviewed_codec_descriptor(project,compatible)
        with self.assertRaisesRegex(ValueError,"status differs"):
            require_reviewed_codec_descriptor(project,derived)
        with self.assertRaisesRegex(ValueError,"status differs"):
            require_reviewed_codec_descriptor(review,compatible)

        for key in ("originalCodecSha256","reviewedCodecSha256","reviewedVelocityReportSha256","reviewedBuildEvidenceSha256"):
            changed=copy.deepcopy(review)
            changed["decoderReview"][key]="0"*64
            with self.subTest(key=key),self.assertRaises(ValueError):
                require_matching_build_review(changed,actual,original)
        with self.assertRaises(ValueError):
            require_matching_build_review(review,actual,original+b" ")
        with self.assertRaises(ValueError):
            require_reviewed_codec_descriptor(review,derived.replace(b"<BAR>",b"<EOS>"))
        changed=copy.deepcopy(review)
        changed["files"][1]["sha256"]="0"*64
        with self.assertRaisesRegex(ValueError,"inventory differs"):
            require_matching_build_review(changed,actual,original)

    def test_export_preserves_original_review_inputs_without_approval(self):
        with TemporaryDirectory() as temp:
            root=Path(temp)
            conversion=root/"conversion";conversion.mkdir()
            model=conversion/"mnn";model.mkdir()
            def record(path,data):
                path.parent.mkdir(parents=True,exist_ok=True)
                path.write_bytes(data)
                return {"sha256":candidate.digest(path),"sizeBytes":len(data)}
            upstream=record(conversion/"README",b"original upstream")
            native={}
            for kind in ("mnn","sonivox"):
                folder=root/kind
                receipt=record(folder/"receipt.json",b"original receipt")
                notice=record(folder/"LICENSE",b"original license")
                link=record(folder/"map",b"original link map")
                native[kind]={"receiptSha256":receipt["sha256"],"notices":{"LICENSE":notice},
                              "linkEvidence":{"files":{"linkMap":{"path":"map",**link}}}}
            actual={"schemaVersion":1,"model":"haster/Fermata-0.2B-v1","runtime":"Alibaba/MNN",
                    "sourceWeightsSha256":"a"*64,"sourceVocabularySha256":"b"*64,
                    "mnnRevision":"c"*40,"bankEvidence":{},"reviewStatus":"UNAPPROVED",
                    "upstreamEvidence":[{"name":"README",**upstream}],"nativeBuildEvidence":native,"files":[]}
            actual["buildEvidenceSha256"]=build_evidence_fingerprint(actual)
            out=root/"review"
            files=candidate.export_review_inputs(actual,model,root/"mnn",root/"sonivox",out)
            self.assertEqual(len(files),7)
            self.assertEqual((out/"mnn/notices/LICENSE").read_bytes(),b"original license")
            self.assertFalse((out/"manifest.json").exists())
            self.assertEqual(json.loads((out/"review-input-index.json").read_text())["reviewStatus"],"UNAPPROVED")
            (root/"mnn/LICENSE").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError,"review input changed"):
                candidate.export_review_inputs(actual,model,root/"mnn",root/"sonivox",root/"changed")
            self.assertFalse((root/"changed").exists())

    def test_exact_rapidjson_compiler_inputs_are_pinned_not_approved(self):
        review=json.loads(Path(evidence.__file__).with_name("rapidjson_compiled_inventory.json").read_text())
        revision=review["sourceRevision"]
        inputs=review["inputs"]
        evidence.require_pinned_rapidjson_inventory("mnn",revision,inputs)
        for changed in (inputs[:-1],inputs+[{"path":"3rd_party/rapidjson/msinttypes/stdint.h","sha256":"a"*64}],
                        [{**inputs[0],"sha256":"0"*64},*inputs[1:]]):
            with self.assertRaisesRegex(ValueError,"new license review"):
                evidence.require_pinned_rapidjson_inventory("mnn",revision,changed)

    def test_remaining_exact_native_inventory_rejects_added_removed_or_changed_sources(self):
        pin=json.loads(Path(evidence.__file__).with_name("remaining_native_compiled_inventory.json").read_text())
        for kind in ("sonivox","mnn"):
            revision=pin[kind]["sourceRevision"]
            inputs=pin[kind]["inputs"]
            evidence.require_pinned_remaining_native_inventory(kind,revision,inputs)
            for changed in (inputs[:-1],inputs+[{"path":"3rd_party/new/header.h","sha256":"a"*64}],
                            [{**inputs[0],"sha256":"0"*64},*inputs[1:]],
                            [inputs[0],*inputs[:-1]]):
                with self.assertRaisesRegex(ValueError,"new license review"):
                    evidence.require_pinned_remaining_native_inventory(kind,revision,changed)
        mnn=pin["mnn"]
        evidence.require_pinned_remaining_native_inventory("mnn",mnn["sourceRevision"],
            mnn["inputs"]+[{"path":"source/core/example.cpp","sha256":"a"*64},
                          {"path":"3rd_party/rapidjson/rapidjson.h","sha256":"b"*64}])

    def test_pinned_ndk_archive_and_notice_integrity(self):
        pin=json.loads(Path(evidence.__file__).with_name("ndk_music_inventory.json").read_text())
        toolchain={"revision":pin["revision"],"archives":{a["path"]:a for a in pin["archives"]}}
        revision="d407447ed56c4121a11ccbd266dc184ca1ead0c2"
        evidence.require_pinned_ndk_inventory("mnn",revision,toolchain,pin["notices"])
        evidence.require_pinned_ndk_inventory("sonivox",evidence.SONIVOX_REVISION,toolchain,pin["notices"])
        changed={**pin["notices"],"NDK_NOTICE":{**pin["notices"]["NDK_NOTICE"],"sha256":"0"*64}}
        with self.assertRaisesRegex(ValueError,"new license review"):
            evidence.require_pinned_ndk_inventory("mnn",revision,toolchain,changed)
        first=pin["archives"][0]
        changed_archives={**toolchain["archives"],first["path"]:{**first,"sizeBytes":1}}
        with self.assertRaisesRegex(ValueError,"new license review"):
            evidence.require_pinned_ndk_inventory("sonivox",evidence.SONIVOX_REVISION,
                {**toolchain,"archives":changed_archives},pin["notices"])

    def test_capture_original_notice_and_bind_to_library(self):
        with TemporaryDirectory() as temp:
            root=Path(temp)
            source=root/"source";source.mkdir()
            build=root/"build";build.mkdir()
            for relative in evidence.REQUIRED["mnn"].values():
                p=source/relative;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(relative.encode())
            header=source/"3rd_party/rapidjson/include/msinttypes/test.h"
            header.parent.mkdir(parents=True);header.write_text("fixture header")
            (build/"test.o.d").write_text("test.o: "+str(header)+"\n")
            ndk=root/"ndk";ndk.mkdir()
            (ndk/"source.properties").write_text("Pkg.Revision = "+evidence.NDK_REVISION+"\n")
            for relative in evidence.NDK_REQUIRED.values():
                (ndk/relative).write_text("fixture notice")
            for name in evidence.NDK_ARCHIVES:
                (ndk/name).write_bytes(name.encode())
            toolchain_rows="".join(" 134 134 8 4 "+str(ndk/name)+"(member.o):(.text)\n"
                                    for name in sorted(evidence.NDK_ARCHIVES))
            (build/evidence.LINK_FILES["linkMap"]).write_text(
                " VMA LMA Size Align Out In Symbol\n"
                " 123 123 10 4 libnative.a(test.o):(.text)\n"
                " 133 133 0 4 libunused.a(other.o):(.text)\n"+toolchain_rows)
            (build/evidence.LINK_FILES["archiveExtraction"]).write_text(
                "reference\textracted\tsymbol\nbridge.o\tlibnative.a(test.o)\tfunction\n")
            lib=build/"lib.so";lib.write_bytes(b"native fixture")
            folder=root/"evidence"
            with patch.object(evidence.subprocess,"check_output",side_effect=["a"*40,"a"*40,""]):
                evidence.capture("mnn",source,build,lib,folder,ndk)
            report=evidence.verify_evidence("mnn",folder,lib,"a"*40)
            self.assertEqual(report["compiledInputCount"],1)
            self.assertEqual(report["linkEvidence"]["contributingArchives"],sorted(["libnative.a"]+[str(ndk/name) for name in evidence.NDK_ARCHIVES]))
            self.assertEqual(set(report["ndkEvidence"]["archives"]),{str(ndk/name) for name in evidence.NDK_ARCHIVES})
            self.assertEqual(report["ndkEvidence"]["revision"],evidence.NDK_REVISION)
            self.assertEqual((folder/"FLATBUFFERS_LICENSE").read_bytes(),(source/evidence.REQUIRED["mnn"]["FLATBUFFERS_LICENSE"]).read_bytes())
            self.assertEqual((folder/"NDK_TOOLCHAIN_NOTICE").read_bytes(),(ndk/"NOTICE.toolchain").read_bytes())
            self.assertEqual(report["linkEvidence"]["extractedMemberCount"],1)
            self.assertEqual(report["linkEvidence"]["extractedArchiveMembers"],["libnative.a(test.o)"])
            self.assertIn("libnative.a(test.o)",report["linkEvidence"]["contributingArchiveMembers"])
            self.assertNotIn("libunused.a(other.o)",report["linkEvidence"]["contributingArchiveMembers"])
            receipt=folder/"receipt.json"
            original_receipt=receipt.read_text()
            changed=json.loads(original_receipt);changed["additionalLicenseReviewPaths"]=[]
            receipt.write_text(json.dumps(changed))
            with self.assertRaisesRegex(ValueError,"review paths differ"):
                evidence.verify_evidence("mnn",folder,lib)
            receipt.write_text(original_receipt)
            link=folder/evidence.LINK_FILES["linkMap"]
            original=link.read_bytes()
            link.write_bytes(original+b"\n")
            with self.assertRaisesRegex(ValueError,"linker evidence changed"):
                evidence.verify_evidence("mnn",folder,lib)
            link.write_bytes(original)
            self.assertEqual(report["additionalLicenseReviewPaths"],["3rd_party/rapidjson/include/msinttypes/test.h"])
            self.assertEqual((folder/"RAPIDJSON_LICENSE").read_bytes(),(source/evidence.REQUIRED["mnn"]["RAPIDJSON_LICENSE"]).read_bytes())
            with self.assertRaisesRegex(ValueError,"does not match"):
                evidence.verify_evidence("mnn",folder,lib,"b"*40)
            lib.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError,"does not match"):
                evidence.verify_evidence("mnn",folder,lib)
            lib.write_bytes(b"native fixture")
            (folder/"RAPIDJSON_LICENSE").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError,"evidence changed"):
                evidence.verify_evidence("mnn",folder,lib)
