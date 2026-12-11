#!/usr/bin/env python3
"""Assemble real CI outputs ONLY when exact hashes are independently reviewed.

The review directory contains the reviewed manifest and local license/bank
evidence. This script never creates approvals or downloads on a phone.
"""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tempfile
import re

def digest(path):
    h=hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda:stream.read(1024*1024),b""):
            h.update(chunk)
    return h.hexdigest()

REQUIRED = {
    "model/config.json":"model", "model/llm_config.json":"model",
    "model/llm.mnn":"model", "model/llm.mnn.weight":"model",
    "model/tokenizer.txt":"model", "tokenizer/vocab.json":"tokenizer",
    "tokenizer/bpe.json":"tokenizer", "tokenizer/codec.json":"tokenizer",
    "libsoundworld_fermata_mnn.so":"mnn-arm64",
    "libsoundworld_sonivox.so":"synth-arm64",
    "instruments/sonivox-embedded-bank.json":"soundbank",
}

ALLOWED_LICENSES = ("Apache-2.0", "MIT", "Apache-2.0 AND MIT", "Apache-2.0 WITH LLVM-exception", "Apache-2.0 AND Apache-2.0 WITH LLVM-exception", "MIT AND Apache-2.0 WITH LLVM-exception", "Apache-2.0 AND MIT AND Apache-2.0 WITH LLVM-exception", "BSD-3-Clause", "Apache-2.0 AND BSD-3-Clause", "MIT AND BSD-3-Clause", "Apache-2.0 AND MIT AND BSD-3-Clause", "Apache-2.0 WITH LLVM-exception AND BSD-3-Clause", "Apache-2.0 AND Apache-2.0 WITH LLVM-exception AND BSD-3-Clause", "MIT AND Apache-2.0 WITH LLVM-exception AND BSD-3-Clause", "Apache-2.0 AND MIT AND Apache-2.0 WITH LLVM-exception AND BSD-3-Clause")
ALLOWED_BASE_LICENSES = ["Apache-2.0","MIT","Apache-2.0 WITH LLVM-exception","BSD-3-Clause"]

def notice_size_limit(path):
    # The two exact original NDK notices exceed the normal 500 KB bound.
    return 2_000_000 if path in ("licenses/NDK_NOTICE","licenses/NDK_TOOLCHAIN_NOTICE") else 500_000

def license_terms(value):
    if value not in ALLOWED_LICENSES:
        raise ValueError("Unsupported license expression")
    return set(value.split(" AND "))

def require_bsd3_notice(license, text):
    """Require actual three-clause terms, not merely a license label."""
    if "BSD-3-Clause" not in license_terms(license):
        return
    normalized=" ".join(re.sub(r"(?m)^\s*(?://|\*)\s?", "", text).lower().split())
    required=["copyright","redistribution and use in source and binary forms","redistributions of source code must retain","redistributions in binary form must reproduce","may be used to endorse or promote","disclaimer","as is"]
    if not all(marker in normalized for marker in required):
        raise ValueError("License evidence does not contain BSD-3-Clause terms")


PRIVATE_TEST_SCOPE="owner-authorized-private-test"
PRIVATE_TEST_MANIFEST=Path(__file__).resolve().parents[1]/"docs/fermata-license-review/recovered-run-9/owner-private-test-manifest.json"

def require_private_music_test(data):
    """Owner-authorized, exact technical evaluation only; never a release grant."""
    expected=json.loads(PRIVATE_TEST_MANIFEST.read_text(encoding="utf-8"))
    if (data!=expected or data.get("reviewScope")!=PRIVATE_TEST_SCOPE
        or data.get("reviewedBuildEvidenceSha256")!="9ad04bd5b62e10b905b2d58933be0d9995628414e24bc70533e626ea950bdc80"
        or data.get("candidateVariant")!="isolated-text-only-mnn"
        or any(data.get(key) is not False for key in
               ("independentReviewVerified","publicDistributionApproved","productionApproved"))):
        raise ValueError("Private test requires the exact owner-authorized candidate manifest")

def preflight(data, *, private_test=False):
    """Check independent review BEFORE copying hundreds of MB."""
    if private_test:
        require_private_music_test(data)
    elif data.get("reviewScope") is not None:
        raise ValueError("Private music test manifest cannot be used for distribution")
    files=data.get("files")
    if (data.get("schemaVersion")!=1 or data.get("model")!="haster/Fermata-0.2B-v1"
        or data.get("runtime")!="Alibaba/MNN"
        or not isinstance(data.get("reviewedBy"),str) or not data["reviewedBy"].strip()
        or not isinstance(data.get("reviewedAt"),str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}",data["reviewedAt"])
        or not isinstance(files,list) or not 12<=len(files)<=128):
        raise ValueError("An independent complete review manifest is required")
    inventory={}
    total=0
    for item in files:
        if not isinstance(item,dict):
            raise ValueError("Invalid reviewed asset")
        name=item.get("path")
        role=item.get("role")
        if (not isinstance(name,str) or not name or len(name)>240 or name.startswith("/")
            or any(part in ("",".","..") for part in name.split("/"))
            or "\\" in name or ":" in name or name=="manifest.json" or name in inventory):
            raise ValueError("Invalid reviewed asset path")
        if role not in ("model","tokenizer","mnn-arm64","synth-arm64","soundbank","notice"):
            raise ValueError("Unknown reviewed role")
        if role=="model" and not re.fullmatch(r"model/[A-Za-z0-9_.-]+",name):
            raise ValueError("Invalid local model filename")
        if role in ("mnn-arm64","synth-arm64","tokenizer","soundbank") and REQUIRED.get(name)!=role:
            raise ValueError("Unexpected reviewed runtime artifact: "+name)
        if role=="notice" and (name.startswith(("model/","tokenizer/","instruments/")) or name.endswith(".so")):
            raise ValueError("Notice cannot occupy a runtime artifact path")
        if (item.get("license") not in ALLOWED_LICENSES
            or not isinstance(item.get("owner"),str) or not item["owner"].strip()
            or not isinstance(item.get("sourceUrl"),str) or not item["sourceUrl"].startswith("https://")
            or not isinstance(item.get("sha256"),str) or not re.fullmatch(r"[a-f0-9]{64}",item["sha256"])
            or type(item.get("sizeBytes")) is not int or item["sizeBytes"]<1):
            raise ValueError("Incomplete authorized license provenance: "+name)
        if role=="notice" and item["sizeBytes"]>notice_size_limit(name):
            raise ValueError("Oversized notice")
        if role=="soundbank" and (name!="instruments/sonivox-embedded-bank.json" or item["sizeBytes"]>4096):
            raise ValueError("Unexpected soundbank evidence")
        total+=item["sizeBytes"]
        if total>900_000_000:
            raise ValueError("Music bundle exceeds 900 MB budget")
        inventory[name]=item
    for name,role in REQUIRED.items():
        if name not in inventory or inventory[name]["role"]!=role:
            raise ValueError("Missing runtime-required artifact: "+name)
    for name,item in inventory.items():
        if item["role"]!="notice":
            notice=item.get("noticePath")
            if not isinstance(notice,str) or notice not in inventory or inventory[notice]["role"]!="notice":
                raise ValueError("License evidence not inventoried: "+name)
            if not license_terms(item["license"]) <= license_terms(inventory[notice]["license"]):
                raise ValueError("License evidence does not cover declared terms: "+name)
    return inventory

PROJECT_VELOCITY_SCOPE="project-compatible-velocity-v1"
PROJECT_VELOCITY_VALUES=list(range(4,125,8))

def reviewed_decoder_status(manifest):
    """The compatible profile must never be represented as original evidence."""
    review=manifest.get("velocityCalibration")
    raw=review.get("reportJson") if isinstance(review,dict) else None
    doc=json.loads(raw) if isinstance(raw,str) else None
    if isinstance(doc,dict) and doc.get("scope")==PROJECT_VELOCITY_SCOPE:
        return "verified-compatible-v1"
    return "verified-original"

def require_reviewed_velocity_calibration(manifest):
    """Bind independently reviewed calibration to the exact original pair report.
    Arithmetic candidate flags stay false; only a human reviewer can establish
    provenance. No report, table, or approval is generated here."""
    review=manifest.get("velocityCalibration")
    if (not isinstance(review,dict) or type(review.get("schemaVersion")) is not int
        or review["schemaVersion"]!=1
        or not isinstance(review.get("reviewedBy"),str) or not review["reviewedBy"].strip()
        or not isinstance(review.get("reviewedAt"),str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}",review["reviewedAt"])
        or not isinstance(review.get("reviewedReportSha256"),str)
        or not re.fullmatch(r"[a-f0-9]{64}",review["reviewedReportSha256"])
        or not isinstance(review.get("reportJson"),str)):
        raise ValueError("Independent Fermata velocity calibration review required")
    raw=review["reportJson"].encode("utf-8")
    if not 1<=len(raw)<=65536 or hashlib.sha256(raw).hexdigest()!=review["reviewedReportSha256"]:
        raise ValueError("Fermata velocity report digest differs from review")
    report=json.loads(raw)
    vocab="40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224"
    if (not isinstance(report,dict) or report.get("model")!="haster/Fermata-0.2B-v1"
        or report.get("revision")!="18b647098f579ee41db67c0ad4c7f7f39ce0eac1"
        or report.get("originalVocabularySha256")!=vocab
        or report.get("scope") not in ("paired-midi-arithmetic-candidate",PROJECT_VELOCITY_SCOPE)
        or report.get("provenanceVerified") is not False or report.get("productionApproved") is not False):
        raise ValueError("Fermata velocity report does not identify original evidence")
    values=report.get("values")
    if (not isinstance(values,list) or len(values)!=16
        or any(type(v) is not int or not 1<=v<=127 for v in values)
        or any(a>=b for a,b in zip(values,values[1:]))):
        raise ValueError("Invalid original Fermata velocity values")
    if report.get("scope")==PROJECT_VELOCITY_SCOPE:
        if (values!=PROJECT_VELOCITY_VALUES or report.get("profile")!="soundworld-linear-midpoints-v1"
            or report.get("userAuthorizationDate")!="2026-12-11"
            or report.get("originalCalibration") is not False or "receipts" in report):
            raise ValueError("Invalid SoundWorld compatible velocity profile")
        return values
    receipts=report.get("receipts")
    if not isinstance(receipts,list) or not 1<=len(receipts)<=64:
        raise ValueError("Missing original paired velocity evidence")
    seen=set()
    seen_midi=set()
    for item in receipts:
        if (not isinstance(item,dict) or not isinstance(item.get("sourceUrl"),str)
            or not item["sourceUrl"].startswith("https://")
            or any(not isinstance(item.get(k),str) or not re.fullmatch(r"[a-f0-9]{64}",item[k])
                   for k in ("receiptSha256","midiSha256"))
            or item["receiptSha256"] in seen or item["midiSha256"] in seen_midi or type(item.get("noteCount")) is not int
            or not 1<=item["noteCount"]<=50000):
            raise ValueError("Invalid paired velocity evidence receipt")
        seen.add(item["receiptSha256"])
        seen_midi.add(item["midiSha256"])
    return values

def read_music_license_policy():
    policy=json.loads(Path(__file__).with_name("music_license_policy.json").read_text(encoding="utf-8"))
    if (policy.get("schemaVersion")!=1 or policy.get("runtime")!="Alibaba/MNN"
        or policy.get("runtimeVersion")!="3.6.1" or policy.get("allowedLicenses")!=ALLOWED_BASE_LICENSES
        or policy.get("allowedExpressions")!=list(ALLOWED_LICENSES)
        or not isinstance(policy.get("blockers"),list)):
        raise ValueError("Invalid pinned music license policy")
    return policy

def require_music_license_clearance():
    """A claimed manifest cannot override a known incompatible dependency."""
    policy=read_music_license_policy()
    if policy.get("status")!="CLEARED" or policy["blockers"]:
        raise ValueError("Music distribution blocked pending complete authorized license evidence: "
                         +", ".join(b["component"]+" ("+b["license"]+")" for b in policy["blockers"]))
    return policy

TEXT_ONLY_VARIANT="isolated-text-only-mnn"
TEXT_ONLY_NOTICE="licenses/MNN_TEXT_ONLY_MODIFICATIONS.txt"

def require_candidate_variant_clearance(manifest,policy):
    """The modified MNN is a distinct distribution, never implied by general clearance."""
    pin=json.loads(Path(__file__).with_name("fermata_text_only_confirmed_evidence.json").read_text(encoding="utf-8"))
    library=next((item for item in manifest["files"] if item["path"]=="libsoundworld_fermata_mnn.so"),{})
    variant=manifest.get("candidateVariant")
    if variant is None:
        if library.get("sha256")==pin["arm64LibrarySha256"]:
            raise ValueError("Modified MNN requires its explicit candidate variant")
        return
    if variant!=TEXT_ONLY_VARIANT or library.get("sha256")!=pin["arm64LibrarySha256"]:
        raise ValueError("Unknown or changed text-only MNN variant")
    notice=next((item for item in manifest["files"] if item["path"]==TEXT_ONLY_NOTICE and item["role"]=="notice"),{})
    fingerprint=manifest.get("reviewedBuildEvidenceSha256")
    if (policy.get("status")!="CLEARED" or policy.get("blockers")!=[]
        or not isinstance(fingerprint,str) or not re.fullmatch(r"[a-f0-9]{64}",fingerprint)
        or not isinstance(notice.get("sha256"),str) or not re.fullmatch(r"[a-f0-9]{64}",notice["sha256"])
        or type(notice.get("sizeBytes")) is not int or not 1<=notice["sizeBytes"]<=500000
        or policy.get("textOnlyClearance")!={"reviewedBuildEvidenceSha256":fingerprint,
            "librarySha256":library["sha256"],"modificationNoticeSha256":notice["sha256"],
            "modificationNoticeSizeBytes":notice["sizeBytes"]}):
        raise ValueError("Independent exact text-only MNN distribution clearance required")


def runtime_inventory(data):
    """Exact non-notice distribution artifacts; review labels are separate."""
    result={}
    for item in data["files"]:
        if item["role"]=="notice":
            continue
        name=item["path"]
        if name in result:
            raise ValueError("Duplicate candidate runtime artifact: "+name)
        result[name]={key:item[key] for key in ("role","sizeBytes","sha256")}
    return result

def build_evidence_fingerprint(candidate):
    """Stable fingerprint of real inputs, excluding policy and review labels."""
    payload={key:candidate[key] for key in (
        "schemaVersion","model","runtime","sourceWeightsSha256",
        "sourceVocabularySha256","mnnRevision","bankEvidence",
        "upstreamEvidence","nativeBuildEvidence")}
    payload["runtimeInventory"]=runtime_inventory(candidate)
    encoded=json.dumps(payload,sort_keys=True,separators=(",",":"),ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()

CODEC_PATH="tokenizer/codec.json"

def require_reviewed_codec_descriptor(review,raw):
    """Bind a verified marker to an independent exact-byte review."""
    codec=json.loads(raw)
    if not isinstance(codec,dict):
        raise ValueError("Invalid Fermata codec descriptor")
    evidence=review.get("decoderReview")
    if codec.get("decoderStatus") not in ("verified-original","verified-compatible-v1"):
        if evidence is not None:
            raise ValueError("Reviewed decoder descriptor is not verified-original")
        return
    if codec.get("decoderStatus")!=reviewed_decoder_status(review):
        raise ValueError("Decoder status differs from reviewed velocity profile")
    if codec.get("decoderStatus")=="verified-compatible-v1":
        require_reviewed_velocity_calibration(review)
    entry=runtime_inventory(review).get(CODEC_PATH,{})
    velocity=review.get("velocityCalibration")
    if (not isinstance(evidence,dict) or type(evidence.get("schemaVersion")) is not int
        or evidence["schemaVersion"]!=1
        or not isinstance(evidence.get("reviewedBy"),str) or not evidence["reviewedBy"].strip()
        or not isinstance(evidence.get("reviewedAt"),str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}",evidence["reviewedAt"])
        or any(not isinstance(evidence.get(k),str) or not re.fullmatch(r"[a-f0-9]{64}",evidence[k])
               for k in ("originalCodecSha256","reviewedCodecSha256","reviewedVelocityReportSha256","reviewedBuildEvidenceSha256"))
        or not isinstance(velocity,dict)
        or evidence["reviewedVelocityReportSha256"]!=velocity.get("reviewedReportSha256")
        or evidence["reviewedBuildEvidenceSha256"]!=review.get("reviewedBuildEvidenceSha256")
        or evidence["reviewedCodecSha256"]!=hashlib.sha256(raw).hexdigest()
        or entry!={"role":"tokenizer","sha256":evidence["reviewedCodecSha256"],"sizeBytes":len(raw)}
        or evidence["originalCodecSha256"]==evidence["reviewedCodecSha256"]):
        raise ValueError("Independent exact decoder descriptor review required")

def prepare_reviewed_codec(review,candidate,original):
    """Derive only the independently reviewed status change. All vocabulary
    and grammar bytes stay unchanged; the reviewer supplies the expected hash."""
    evidence=review.get("decoderReview")
    if evidence is None:
        return None
    entry=runtime_inventory(candidate).get(CODEC_PATH,{})
    if (not isinstance(evidence,dict) or not isinstance(original,bytes)
        or not 1<=len(original)<=4*1024*1024
        or entry!={"role":"tokenizer","sha256":hashlib.sha256(original).hexdigest(),"sizeBytes":len(original)}
        or evidence.get("originalCodecSha256")!=entry["sha256"]):
        raise ValueError("Original decoder descriptor differs from actual conversion")
    codec=json.loads(original)
    marker=b'"decoderStatus":"not-implemented"'
    if (not isinstance(codec,dict) or codec.get("decoderStatus")!="not-implemented"
        or original.count(marker)!=1):
        raise ValueError("Expected original diagnostic codec descriptor")
    decoder_status=reviewed_decoder_status(review)
    derived=original.replace(marker,('"decoderStatus":"'+decoder_status+'"').encode("ascii"),1)
    require_reviewed_codec_descriptor(review,derived)
    return derived

def require_matching_build_review(review,candidate,original_codec=None):
    expected=build_evidence_fingerprint(candidate)
    if candidate.get("buildEvidenceSha256")!=expected:
        raise ValueError("Candidate evidence fingerprint differs")
    if review.get("reviewedBuildEvidenceSha256")!=expected:
        raise ValueError("Independent review is not bound to actual build evidence")
    inventory=runtime_inventory(candidate)
    derived=prepare_reviewed_codec(review,candidate,original_codec)
    if derived is not None:
        inventory[CODEC_PATH]={"role":"tokenizer","sizeBytes":len(derived),"sha256":hashlib.sha256(derived).hexdigest()}
    if runtime_inventory(review)!=inventory:
        raise ValueError("Reviewed runtime inventory differs from actual build evidence")
    return derived

def require_reviewed_native_inputs(review,candidate):
    """Require an explicit decision for every flagged compiled input.

    Until exact exclusion is established by a different verified build, a
    source present in compiler evidence must not disappear from the review.
    This conservative gate does not infer rights from source paths.
    """
    expected={}
    for kind,library in (("mnn","libsoundworld_fermata_mnn.so"),
                         ("sonivox","libsoundworld_sonivox.so")):
        native=candidate["nativeBuildEvidence"][kind]
        paths=native.get("additionalLicenseReviewPaths")
        inputs=native.get("additionalLicenseReviewInputs")
        if not isinstance(paths,list) or not isinstance(inputs,list):
            raise ValueError("Missing exact flagged native input evidence")
        seen=set()
        for item in inputs:
            path=item.get("path")
            sha=item.get("sha256")
            if (not isinstance(path,str) or path in seen or path not in paths
                    or not isinstance(sha,str) or not re.fullmatch(r"[a-f0-9]{64}",sha)):
                raise ValueError("Invalid flagged native input evidence")
            seen.add(path)
            expected[(kind,path)]=(sha,library)
        if len(paths)!=len(seen) or set(paths)!=seen:
            raise ValueError("Incomplete flagged native input evidence")
    decisions=review.get("reviewedNativeInputs")
    if not isinstance(decisions,list) or len(decisions)!=len(expected):
        raise ValueError("Exact flagged native input review required")
    files={item["path"]:item for item in review["files"]}
    seen=set()
    for decision in decisions:
        if not isinstance(decision,dict):
            raise ValueError("Invalid native input decision")
        kind,path=decision.get("kind"),decision.get("path")
        if not isinstance(kind,str) or not isinstance(path,str):
            raise ValueError("Invalid native input decision")
        key=(kind,path)
        if key not in expected or key in seen or decision.get("sha256")!=expected[key][0]:
            raise ValueError("Native input review differs from actual source bytes")
        seen.add(key)
        library=files.get(expected[key][1],{})
        notice=files.get(decision.get("noticePath"),{}) if isinstance(decision.get("noticePath"),str) else {}
        license=decision.get("license")
        if (license not in ALLOWED_LICENSES or library.get("role")!=kind.replace("sonivox","synth")+"-arm64"
                or notice.get("role")!="notice"
                or not isinstance(decision.get("sourceUrl"),str) or not decision["sourceUrl"].startswith("https://")
                or not isinstance(decision.get("owner"),str) or not decision["owner"].strip()):
            raise ValueError("Native input review lacks authorized attribution or notice")
        if (not license_terms(license)<=license_terms(library.get("license"))
                or not license_terms(license)<=license_terms(notice.get("license"))):
            raise ValueError("Native input license not covered by library and notice")


def require_exact_native_notices(review,candidate):
    """Bind distributed original notices to actual native build evidence.

    A reviewer cannot substitute a generic license with the same label or
    omit an original NOTICE. Identical NDK notices from both builds may be
    shared; conflicting bytes require separate resolution before packaging.
    This is an integrity guard, never a license decision.
    """
    expected={}
    for kind in ("mnn","sonivox"):
        notices=candidate["nativeBuildEvidence"][kind]["notices"]
        if not notices:
            raise ValueError("Missing native notice inventory: "+kind)
        for name,record in notices.items():
            path="licenses/"+name
            identity=(record["sha256"],record["sizeBytes"])
            if path in expected and expected[path]!=identity:
                raise ValueError("Conflicting original native notice: "+path)
            expected[path]=identity
    actual={item["path"]:(item["sha256"],item["sizeBytes"])
            for item in review["files"] if item["role"]=="notice"}
    for path,identity in expected.items():
        if actual.get(path)!=identity:
            raise ValueError("Missing or changed original native notice: "+path)


def require_exact_upstream_notices(review,candidate):
    """Keep exact model card and original conversion-runtime license bytes.
    A generic license label cannot replace these upstream provenance
    documents. This is not a determination of the scope of model rights."""
    required={"FERMATA_UPSTREAM_README.md","MNN_LICENSE"}
    upstream=candidate.get("upstreamEvidence",[])
    if (not isinstance(upstream,list) or len(upstream)!=len(required)
            or {item.get("name") for item in upstream}!=required):
        raise ValueError("Incomplete original model/runtime notice inventory")
    actual={item["path"]:(item["sha256"],item["sizeBytes"])
            for item in review["files"] if item["role"]=="notice"}
    for item in upstream:
        path="licenses/"+item["name"]
        if actual.get(path)!=(item["sha256"],item["sizeBytes"]):
            raise ValueError("Missing or changed original upstream notice: "+path)


def text_only_notice_sources(candidate, folder):
    """Only exact original notice paths may come from generated review inputs.
    All other notices must remain with the independent reviewed manifest.
    """
    index_path=folder/"review-input-index.json"
    if folder.is_symlink() or not folder.is_dir() or index_path.is_symlink() or not index_path.is_file():
        raise ValueError("Missing exact text-only review input index")
    index=json.loads(index_path.read_text(encoding="utf-8"))
    if (index.get("schemaVersion")!=1 or index.get("reviewStatus")!="UNAPPROVED"
            or index.get("candidateVariant")!=TEXT_ONLY_VARIANT
            or index.get("buildEvidenceSha256")!=candidate["buildEvidenceSha256"]
            or not isinstance(index.get("files"),list)):
        raise ValueError("Text-only review inputs differ from actual candidate")
    names={TEXT_ONLY_NOTICE}
    names.update("licenses/"+item["name"] for item in candidate["upstreamEvidence"])
    for kind in ("mnn","sonivox"):
        names.update("licenses/"+name for name in candidate["nativeBuildEvidence"][kind]["notices"])
    inventory={}
    for item in index["files"]:
        name=item.get("path")
        if name in names:
            if name in inventory:
                raise ValueError("Duplicate text-only review input: "+name)
            inventory[name]=item
    if set(inventory)!=names:
        raise ValueError("Incomplete original text-only notice inputs")
    sources={}
    for name,item in inventory.items():
        if not re.fullmatch(r"licenses/[A-Za-z0-9_.-]+",name):
            raise ValueError("Invalid original text-only notice path")
        path=folder/name
        if (path.is_symlink() or path.parent.is_symlink() or not path.is_file()
                or path.stat().st_size!=item.get("sizeBytes") or digest(path)!=item.get("sha256")):
            raise ValueError("Text-only review input changed: "+name)
        sources[name]=path
    return sources


def assemble(args):
    review=args.review.resolve()
    data=json.loads(review.read_text(encoding="utf-8"))
    private_test=getattr(args,"private_test",False)
    preflight(data,private_test=private_test)
    if not private_test:
        policy=require_music_license_clearance()
        require_candidate_variant_clearance(data,policy)
    # Reconstruct evidence from the exact restored artifacts before copying.
    # A previous review cannot silently approve a different native build.
    text_only_receipt=getattr(args,"text_only_receipt",None)
    if bool(text_only_receipt)==bool(args.mnn_evidence):
        raise ValueError("Provide exactly one ordinary or text-only MNN evidence source")
    if text_only_receipt:
        if data.get("candidateVariant")!=TEXT_ONLY_VARIANT:
            raise ValueError("Text-only receipt requires explicit reviewed variant")
        if __package__:
            from .create_text_only_music_review import build_text_only_review, modification_notice
        else:
            from create_text_only_music_review import build_text_only_review, modification_notice
        candidate=build_text_only_review(args.conversion,args.mnn,args.synth,args.bank_evidence,
                                         args.synth_evidence,text_only_receipt)
        expected_notice=modification_notice(candidate)
        notice=next(item for item in data["files"] if item["path"]==TEXT_ONLY_NOTICE)
        if (notice["sha256"]!=hashlib.sha256(expected_notice).hexdigest()
            or notice["sizeBytes"]!=len(expected_notice)):
            raise ValueError("Reviewed text-only modification notice differs from actual source changes")
    else:
        if data.get("candidateVariant") is not None:
            raise ValueError("Ordinary MNN evidence cannot authorize a modified variant")
        if __package__:
            from .create_music_review_candidate import build_candidate
        else:
            from create_music_review_candidate import build_candidate
        candidate=build_candidate(args.conversion,args.mnn,args.synth,args.bank_evidence,
                                  args.mnn_evidence,args.synth_evidence)
    # The original conversion and candidate fingerprint remain unchanged.
    original_codec=(args.conversion/CODEC_PATH).read_bytes() if data.get("decoderReview") is not None else None
    reviewed_codec=require_matching_build_review(data,candidate,original_codec)
    require_reviewed_native_inputs(data,candidate)
    require_exact_native_notices(data,candidate)
    require_exact_upstream_notices(data,candidate)
    require_reviewed_velocity_calibration(data)
    review_inputs=getattr(args,"text_only_review_inputs",None)
    if review_inputs and not text_only_receipt:
        raise ValueError("Text-only review inputs require explicit text-only receipt")
    notice_sources=text_only_notice_sources(candidate,review_inputs) if review_inputs else {}
    target=Path("offline-music").resolve()
    if target.exists():
        raise ValueError("Refusing to overwrite an existing music bundle")
    seen=set()
    with tempfile.TemporaryDirectory(prefix="reviewed-music-",dir=target.parent) as temp:
        root=Path(temp)/"offline-music"
        root.mkdir()
        for item in data["files"]:
            name=item["path"]
            relative=PurePosixPath(name)
            if (not name or relative.is_absolute() or ".." in relative.parts or
                "\\" in name or ":" in name or name in seen or
                relative.as_posix()!=name or name=="manifest.json"):
                raise ValueError("Invalid reviewed asset path")
            seen.add(name)
            if item.get("license") not in ALLOWED_LICENSES:
                raise ValueError("Strict license restriction: "+name)
            role=item["role"]
            if name==CODEC_PATH and reviewed_codec is not None:
                dest=root/name
                dest.parent.mkdir(parents=True,exist_ok=True)
                dest.write_bytes(reviewed_codec)
                continue
            if role=="model" and name.startswith("model/"):
                source=args.conversion/name[len("model/"):]
            elif role=="tokenizer":
                source=args.conversion/name
            elif role=="mnn-arm64" and name=="libsoundworld_fermata_mnn.so":
                source=args.mnn
            elif role=="synth-arm64" and name=="libsoundworld_sonivox.so":
                source=args.synth
            elif role=="soundbank" and name=="instruments/sonivox-embedded-bank.json":
                if args.bank_evidence is None:
                    raise ValueError("Exact embedded bank build evidence required")
                source=args.bank_evidence
            elif role=="notice":
                source=notice_sources.get(name,review.parent/name)
            else:
                raise ValueError("Unknown reviewed asset role/path: "+name)
            if not source.is_file() or source.stat().st_size!=item["sizeBytes"] or digest(source)!=item["sha256"]:
                raise ValueError("Build output differs from reviewed asset: "+name)
            dest=root/name
            dest.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(source,dest)
        # Use the SAME full gate as Android staging on the exact copied bytes.
        # Publish no partial bundle even if the source changes while copying.
        shutil.copyfile(review,root/"manifest.json")
        validator=Path(__file__).resolve().with_name("validate-offline-music-assets.mjs")
        command=["node",str(validator),"--require-complete"]
        if private_test:
            command.append("--private-test")
        subprocess.run(command,cwd=temp,check=True)
        root.rename(target)
    print("Exact reviewed bundle assembled; runtime generation not verified.")

def main():
    p=argparse.ArgumentParser(description=__doc__)
    for flag in ("review","conversion","mnn","synth"):
        p.add_argument("--"+flag,type=Path,required=True)
    for flag in ("bank-evidence","synth-evidence"):
        p.add_argument("--"+flag,type=Path,required=True)
    native=p.add_mutually_exclusive_group(required=True)
    native.add_argument("--mnn-evidence",type=Path)
    native.add_argument("--text-only-receipt",type=Path)
    p.add_argument("--text-only-review-inputs",type=Path)
    p.add_argument("--private-test",action="store_true",help="Exact owner-authorized local test only; no distribution")
    assemble(p.parse_args())

if __name__=="__main__":
    main()
