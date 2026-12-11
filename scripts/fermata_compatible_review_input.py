#!/usr/bin/env python3
"""Produce exact *unapproved* compatible decoder review inputs.

The independent reviewer needs the proposed descriptor hash before authorizing
it. Compute it from the actual original conversion, never write a descriptor
with an approved marker, create a runtime manifest, or grant permission.
"""
import argparse
import hashlib
import json
from pathlib import Path

from scripts.assemble_reviewed_music_bundle import (
    CODEC_PATH, PROJECT_VELOCITY_SCOPE, PROJECT_VELOCITY_VALUES,
    build_evidence_fingerprint, runtime_inventory,
)
from scripts.prepare_fermata_mnn import MODEL, REVISION, read_json, verify_conversion_files

VOCAB_SHA="40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224"
ROOT=Path(__file__).resolve().parent.parent
CANDIDATE=ROOT/"docs/fermata-license-review/recovered-run-9/candidate-unapproved.json"
# The actual, previously captured combined candidate, not a self-declared hash.
CANDIDATE_FINGERPRINT="9ad04bd5b62e10b905b2d58933be0d9995628414e24bc70533e626ea950bdc80"


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def build_review_input(model, candidate_path):
    candidate=read_json(candidate_path)
    if (type(candidate.get("schemaVersion")) is not int or candidate["schemaVersion"]!=1
        or candidate.get("model")!=MODEL or candidate.get("runtime")!="Alibaba/MNN"
        or candidate.get("reviewStatus")!="UNAPPROVED"
        or candidate.get("candidateVariant")!="isolated-text-only-mnn"
        or candidate.get("reviewedBy") is not None or candidate.get("reviewedAt") is not None
        or candidate.get("buildEvidenceSha256")!=CANDIDATE_FINGERPRINT
        or candidate["buildEvidenceSha256"]!=build_evidence_fingerprint(candidate)):
        raise ValueError("Expected exact unapproved text-only candidate")
    metadata_path=model.parent/"conversion.json"
    metadata=read_json(metadata_path)
    verify_conversion_files(model,metadata)
    pin=read_json(Path(__file__).with_name("fermata_text_only_confirmed_evidence.json"))
    inventory=runtime_inventory(candidate)
    if (sha(metadata_path.read_bytes())!=pin["conversionSha256"]
        or candidate.get("sourceVocabularySha256")!=VOCAB_SHA
        or candidate.get("sourceWeightsSha256")!=metadata.get("sourceWeightsSha256")
        or inventory.get("libsoundworld_fermata_mnn.so",{}).get("sha256")!=pin["arm64LibrarySha256"]):
        raise ValueError("Original conversion or candidate differs from confirmed bytes")
    original=(model/CODEC_PATH).read_bytes()
    if inventory.get(CODEC_PATH)!={"role":"tokenizer","sha256":sha(original),"sizeBytes":len(original)}:
        raise ValueError("Original descriptor differs from exact candidate")
    marker=b'"decoderStatus":"not-implemented"'
    if json.loads(original).get("decoderStatus")!="not-implemented" or original.count(marker)!=1:
        raise ValueError("Expected original diagnostic codec")
    # Calculate the exact proposed byte identity without emitting runnable
    # reviewed descriptor bytes or modifying the original file.
    proposed=original.replace(marker,b'"decoderStatus":"verified-compatible-v1"',1)
    report={"model":MODEL,"revision":REVISION,"originalVocabularySha256":VOCAB_SHA,
            "scope":PROJECT_VELOCITY_SCOPE,"profile":"soundworld-linear-midpoints-v1",
            "userAuthorizationDate":"2026-12-11","originalCalibration":False,
            "values":PROJECT_VELOCITY_VALUES,"provenanceVerified":False,"productionApproved":False}
    raw=json.dumps(report,sort_keys=True,separators=(",",":"))
    return {"schemaVersion":1,"scope":"compatible-decoder-review-input-not-approval",
            "reviewStatus":"UNAPPROVED","candidateBuildEvidenceSha256":candidate["buildEvidenceSha256"],
            "originalCodecSha256":sha(original),"originalCodecSizeBytes":len(original),
            "proposedCodecSha256":sha(proposed),"proposedCodecSizeBytes":len(proposed),
            "proposedStatus":"verified-compatible-v1","velocityReportJson":raw,
            "velocityReportSha256":sha(raw.encode("utf-8")),
            "independentReviewVerified":False,"licenseApproved":False,"productionApproved":False}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("model",type=Path)
    p.add_argument("--candidate",type=Path,default=CANDIDATE)
    p.add_argument("--output",type=Path,required=True)
    args=p.parse_args()
    if args.output.name!="compatible-decoder-unapproved.json" or "offline-music" in args.output.parts or "offline-music-review" in args.output.parts:
        p.error("Write only a non-runtime compatible-decoder-unapproved.json")
    data=build_review_input(args.model,args.candidate)
    with args.output.open("x",encoding="utf-8") as stream:
        json.dump(data,stream,indent=2,sort_keys=True)
        stream.write("\n")
    print(json.dumps(data,indent=2,sort_keys=True))


if __name__=="__main__":
    main()
