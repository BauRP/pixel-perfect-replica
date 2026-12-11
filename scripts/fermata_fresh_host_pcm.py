"""Fresh Fermata host inference -> app MIDI decoder -> actual Sonivox PCM.

No saved compositions, Android playback claims, release or licensing approval.
Run once on explicit developer request; reject invalid scores without repairing.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import time

from scripts.prepare_fermata_mnn import read_json, verify_conversion_files
from scripts.fermata_decoder_evidence import SEQUENCE_CASES, ENSEMBLE_CASES, DRUM_CASES

# Each batch is a new model call with original conditioning, never a repaired
# or replayed score. Stop as soon as an entire composition is accepted.
FRESH_BATCHES = (("--collect-sequence-evidence", SEQUENCE_CASES),
                 ("--collect-ensemble-evidence", ENSEMBLE_CASES),
                 ("--collect-drum-evidence", DRUM_CASES))
TOTAL_SECONDS = 900

def remaining_timeout(deadline, limit):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError("Fresh composition search exhausted its time budget")
    return min(remaining, limit)

def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def render_fresh(model, synth, out):
    if out.exists() or out.is_symlink():
        raise ValueError("Fresh output directory must not exist")
    if not synth.is_file():
        raise ValueError("Missing actual Sonivox executable")
    metadata=model.parent/"conversion.json"
    vocab=verify_conversion_files(model,read_json(metadata))
    out.mkdir(mode=0o700)
    deadline=time.monotonic()+TOTAL_SECONDS
    velocity=out/"velocity.json"
    velocity.write_text(json.dumps(list(range(4,125,8)))+"\n",encoding="utf-8")
    attempts=[]
    for phase,(mode,cases) in enumerate(FRESH_BATCHES):
        generated=out/f"fresh-inference-{phase}.json"
        subprocess.run([sys.executable,"-m","scripts.run_fermata_mnn",str(model),
                        mode,"--output",str(generated)],
                       check=True,timeout=remaining_timeout(deadline,300))
        raw=read_json(generated)
        samples=raw["sequenceEvidence"]
        if len(samples)!=len(cases):
            raise ValueError("Unexpected fresh generation cases")
        for index,(sample,(case,header,budget)) in enumerate(zip(samples,cases)):
            if sample.get("case")!=case or sample.get("header")!=list(header):
                raise ValueError("Fresh inference conditioning differs")
            ids=sample.get("ids",[])
            tokens=sample.get("tokens",[])
            if (not isinstance(ids,list) or not isinstance(tokens,list) or len(ids)!=len(tokens)
                    or len(ids)>budget or any(type(i) is not int or not isinstance(token,str)
                    or vocab.get(token)!=i for i,token in zip(ids,tokens))):
                raise ValueError("Fresh model returned invalid original IDs")
            if sample.get("status")!="raw-output" or not ids:
                attempts.append({"case":case,"batch":mode,"inferenceSha256":sha(generated),"status":"no-original-output"})
                continue
            receipt=out/f"fresh-{phase}-{index}.json"
            receipt.write_text(json.dumps(sample,ensure_ascii=False)+"\n",encoding="utf-8")
            target=out/f"render-{phase}-{index}"
            run=subprocess.run(["bun","scripts/fermata-render-original.ts",str(model/"tokenizer/vocab.json"),
                                str(receipt),str(velocity),str(synth),str(target)],
                               timeout=remaining_timeout(deadline,180),check=False)
            if run.returncode:
                attempts.append({"case":case,"batch":mode,"inferenceSha256":sha(generated),"status":"decoder-or-render-rejected","exitCode":run.returncode})
                continue
            report=read_json(target/"render-receipt.json")
            pcm=target/"composition.pcm"
            frames=report.get("frames")
            if (type(frames) is not int or frames<60*48000 or report.get("notes",0)<1
                or report.get("sampleRate")!=48000 or report.get("channels")!=2
                or report.get("format")!="s16le" or report.get("receiptSha256")!=sha(receipt)
                or pcm.stat().st_size!=frames*4 or report.get("pcmSha256")!=sha(pcm)):
                raise ValueError("Fresh PCM does not match original generation and render receipt")
            result={"schemaVersion":1,"scope":"fresh-host-inference-midi-sonivox-pcm",
                    "case":case,"batch":mode,"conversionSha256":sha(metadata),"inferenceSha256":sha(generated),
                    "renderInputSha256":sha(receipt),"renderReceiptSha256":sha(target/"render-receipt.json"),
                    "pcmSha256":report["pcmSha256"],"frames":frames,"notes":report["notes"],
                    "durationSeconds":frames/48000,"attempts":attempts,
                    "androidInferenceVerified":False,"playbackVerified":False,
                    "licenseApproved":False,"productionApproved":False}
            (out/"fresh-pcm-receipt.json").write_text(json.dumps(result,indent=2)+"\n",encoding="utf-8")
            return result
    raise ValueError("No fresh model composition admitted for real rendering: "+json.dumps(attempts))

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("model","synth","output"):
        parser.add_argument(name,type=Path)
    args=parser.parse_args()
    print(json.dumps(render_fresh(args.model,args.synth,args.output),indent=2))
