#!/usr/bin/env python3
"""Validate exact development-only Sonivox evidence and binary on cache reuse."""
import argparse
import json
import struct
from pathlib import Path
from scripts.collect_native_music_evidence import verify_evidence, SONIVOX_REVISION
from scripts.verify_android_apk import elf_load_alignment

BANK_SHA="785f4f25f13d050e998ed746e5c8fb4b9eaa3135907032e6a43ba48e70e2e64f"

def validate_cached_synth(folder):
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError("Missing exact Sonivox cache")
    if {p.name for p in folder.iterdir()}!={"libsoundworld_sonivox.so","sonivox-embedded-bank.json","evidence"}:
        raise ValueError("Unexpected Sonivox cache inventory")
    library=folder/"libsoundworld_sonivox.so"
    bank=folder/"sonivox-embedded-bank.json"
    if any(p.is_symlink() or not p.is_file() for p in (library,bank)):
        raise ValueError("Missing Sonivox library or bank evidence")
    if not 0<bank.stat().st_size<=4096:
        raise ValueError("Invalid Sonivox bank evidence size")
    with library.open("rb") as stream:
        header=stream.read(64)
        if len(header)!=64 or header[:6]!=b"\x7fELF\x02\x01" or struct.unpack_from("<HH",header,16)!=(3,183):
            raise ValueError("Expected AArch64 shared Sonivox library")
        stream.seek(0)
        if elf_load_alignment(stream)<16384:
            raise ValueError("Sonivox lacks 16 KiB ELF alignment")
    result=verify_evidence("sonivox",folder/"evidence",library,SONIVOX_REVISION)
    proof=json.loads(bank.read_text(encoding="utf-8"))
    expected={"schemaVersion":1,"embedded":True,"revision":SONIVOX_REVISION,
              "sourcePath":"arm-wt-22k/lib_src/wt_22khz.c","sourceSha256":BANK_SHA,
              "librarySha256":result["librarySha256"],"license":"Apache-2.0"}
    if not isinstance(proof,dict) or proof!=expected or type(proof.get("schemaVersion")) is not int or proof.get("embedded") is not True:
        raise ValueError("Embedded Sonivox bank evidence does not match actual library")
    return {"scope":"sonivox-cache-revalidated-not-approval",
            "sourceRevision":SONIVOX_REVISION,"librarySha256":result["librarySha256"],
            "receiptSha256":result["receiptSha256"],"bankSourceSha256":BANK_SHA}

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder",type=Path)
    args=parser.parse_args()
    print(json.dumps(validate_cached_synth(args.folder),sort_keys=True))
