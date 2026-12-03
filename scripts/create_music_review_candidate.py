#!/usr/bin/env python3
"""Create an UNAPPROVED inventory from real, verified CI outputs.

This is never offline-music/manifest.json and cannot authorize packaging.
Owners, license decisions and notice assignments need independent review.
"""
import argparse
import json
from pathlib import Path
import shutil
import tempfile
if __package__:
    from .assemble_reviewed_music_bundle import REQUIRED, digest, read_music_license_policy, build_evidence_fingerprint
    from .prepare_fermata_mnn import MODEL, REVISION, verify_conversion_files, read_json
    from .collect_native_music_evidence import verify_evidence
else:
    from assemble_reviewed_music_bundle import REQUIRED, digest, read_music_license_policy, build_evidence_fingerprint
    from prepare_fermata_mnn import MODEL, REVISION, verify_conversion_files, read_json
    from collect_native_music_evidence import verify_evidence

SONIVOX_REVISION="d07f6b355fbdfe79d60f0cb9192cbd8a317737e7"
BANK_SHA="785f4f25f13d050e998ed746e5c8fb4b9eaa3135907032e6a43ba48e70e2e64f"

def build_candidate(conversion, mnn, synth, bank, mnn_evidence, synth_evidence):
    metadata=read_json(conversion.parent/"conversion.json")
    verify_conversion_files(conversion,metadata)
    if not isinstance(metadata.get('mnnRevision'),str) or len(metadata['mnnRevision'])!=40:
        raise ValueError('Conversion source revision missing')
    native_evidence={
        'mnn':verify_evidence('mnn',mnn_evidence,mnn,metadata['mnnRevision']),
        'sonivox':verify_evidence('sonivox',synth_evidence,synth,SONIVOX_REVISION),
    }
    return _build_candidate_inventory(conversion,mnn,synth,bank,metadata,native_evidence)


def _build_candidate_inventory(conversion,mnn,synth,bank,metadata,native_evidence):
    """Shared inventory construction only. Never authorizes distribution."""
    proof=read_json(bank)
    if (proof.get("schemaVersion")!=1 or proof.get("embedded") is not True or
        proof.get("revision")!=SONIVOX_REVISION or
        proof.get("sourcePath")!="arm-wt-22k/lib_src/wt_22khz.c" or
        proof.get("sourceSha256")!=BANK_SHA or
        proof.get("librarySha256")!=digest(synth)):
        raise ValueError("Embedded bank evidence does not match candidate library")
    files=[]
    def add(name,role,path,source):
        if not path.is_file() or path.is_symlink() or path.stat().st_size<1:
            raise ValueError("Missing actual candidate file: "+name)
        files.append({"path":name,"role":role,"sizeBytes":path.stat().st_size,
            "sha256":digest(path),"sourceUrl":source,
            "owner":None,"license":None,"noticePath":None})
    model_url="https://huggingface.co/"+MODEL+"/tree/"+REVISION
    mnn_url="https://github.com/alibaba/MNN/tree/3.6.1"
    synth_url="https://github.com/M-HT/sonivox/tree/"+SONIVOX_REVISION
    for relative in sorted(metadata["files"]):
        source=conversion/relative
        if relative.startswith("tokenizer/"):
            if relative not in REQUIRED:
                raise ValueError("Unexpected tokenizer artifact: "+relative)
            add(relative,"tokenizer",source,model_url)
        elif "/" not in relative:
            add("model/"+relative,"model",source,model_url)
        else:
            raise ValueError("Unexpected nested conversion artifact: "+relative)
    for name,path,role,url in (
        ("libsoundworld_fermata_mnn.so",mnn,"mnn-arm64",mnn_url),
        ("libsoundworld_sonivox.so",synth,"synth-arm64",synth_url),
        ("instruments/sonivox-embedded-bank.json",bank,"soundbank",synth_url)):
        add(name,role,path,url)
    for name,role in REQUIRED.items():
        if not any(f["path"]==name and f["role"]==role for f in files):
            raise ValueError("Missing mandatory candidate artifact: "+name)
    total=sum(f["sizeBytes"] for f in files)
    if total>900_000_000:
        raise ValueError("Candidate already exceeds music package budget before notices")
    # Actual upstream evidence, not a determination of the scope of rights.
    evidence=[]
    for name in ("FERMATA_UPSTREAM_README.md","MNN_LICENSE"):
        path=conversion.parent/name
        if not path.is_file() or not path.stat().st_size:
            raise ValueError("Missing upstream evidence: "+name)
        evidence.append({"name":name,"sha256":digest(path),"sizeBytes":path.stat().st_size})
    result={"schemaVersion":1,"model":MODEL,"runtime":"Alibaba/MNN",
        "reviewedBy":None,"reviewedAt":None,"reviewStatus":"UNAPPROVED",
        "sourceWeightsSha256":metadata.get("sourceWeightsSha256"),
        "sourceVocabularySha256":metadata.get("sourceVocabSha256"),
        "mnnRevision":metadata.get("mnnRevision"),"bankEvidence":proof,
        "upstreamEvidence":evidence,"nativeBuildEvidence":native_evidence,
        "totalBytesBeforeNotices":total,"files":files,
        "distributionPolicy":read_music_license_policy()}
    result["buildEvidenceSha256"]=build_evidence_fingerprint(result)
    return result

def export_review_inputs(candidate, conversion, mnn_evidence, synth_evidence, output):
    """Materialize the actual source texts and receipts for independent review.

    No model weights or native binaries are copied, no manifest is created,
    and no license decisions are inferred from the names of files.
    """
    if candidate.get("reviewStatus")!="UNAPPROVED" or candidate.get("buildEvidenceSha256")!=build_evidence_fingerprint(candidate):
        raise ValueError("Expected exact unapproved candidate")
    if output.exists() or output.is_symlink() or output.name=="offline-music":
        raise ValueError("Review output must be a new non-runtime directory")
    records=[]
    with tempfile.TemporaryDirectory(prefix="music-review-",dir=output.parent) as temp:
        staging=Path(temp)/"review-inputs"
        staging.mkdir()
        def preserve(source,relative,expected):
            target=staging/relative
            target.parent.mkdir(parents=True,exist_ok=True)
            if source.is_symlink() or not source.is_file():
                raise ValueError("Missing original review input: "+relative)
            shutil.copyfile(source,target)
            size=target.stat().st_size
            sha=digest(target)
            if sha!=expected["sha256"] or ("sizeBytes" in expected and size!=expected["sizeBytes"]):
                raise ValueError("Original review input changed: "+relative)
            records.append({"path":relative,"sha256":sha,"sizeBytes":size})
        for item in candidate["upstreamEvidence"]:
            preserve(conversion.parent/item["name"],"upstream/"+item["name"],item)
        for kind,folder in (("mnn",mnn_evidence),("sonivox",synth_evidence)):
            ev=candidate["nativeBuildEvidence"][kind]
            preserve(folder/"receipt.json",kind+"/receipt.json",{"sha256":ev["receiptSha256"]})
            for name,item in ev["notices"].items():
                preserve(folder/name,kind+"/notices/"+name,item)
            for item in ev["linkEvidence"]["files"].values():
                preserve(folder/item["path"],kind+"/link/"+item["path"],item)
        (staging/"candidate-unapproved.json").write_text(json.dumps(candidate,indent=2)+"\n",encoding="utf-8")
        (staging/"review-input-index.json").write_text(json.dumps({
            "schemaVersion":1,"reviewStatus":"UNAPPROVED",
            "buildEvidenceSha256":candidate["buildEvidenceSha256"],"files":records
        },indent=2)+"\n",encoding="utf-8")
        staging.rename(output)
    return records

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for flag in ("conversion","mnn","synth","bank","mnn-evidence","synth-evidence","output"):
        parser.add_argument("--"+flag,type=Path,required=True)
    parser.add_argument("--review-inputs",type=Path)
    a=parser.parse_args()
    if a.output.name=="manifest.json":
        raise ValueError("Unapproved candidate must not be named manifest.json")
    data=build_candidate(a.conversion,a.mnn,a.synth,a.bank,a.mnn_evidence,a.synth_evidence)
    if a.review_inputs is not None:
        export_review_inputs(data,a.conversion,a.mnn_evidence,a.synth_evidence,a.review_inputs)
    with a.output.open("x",encoding="utf-8") as stream:
        json.dump(data,stream,indent=2)
        stream.write("\n")

if __name__=="__main__":main()
