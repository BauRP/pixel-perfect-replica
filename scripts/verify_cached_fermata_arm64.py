#!/usr/bin/env python3
"""Revalidate an exact ordinary ARM64 cache, never authorize distribution."""
import argparse
import json
import struct
from pathlib import Path

from scripts.collect_native_music_evidence import verify_evidence
from scripts.verify_android_apk import elf_load_alignment

REVISION = "d407447ed56c4121a11ccbd266dc184ca1ead0c2"

def validate_cached_runtime(folder):
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError("Missing ordinary ARM64 cache")
    library=folder/"libsoundworld_fermata_mnn.so"
    if library.is_symlink() or not library.is_file() or library.stat().st_size<64:
        raise ValueError("Missing cached ARM64 runtime")
    if {p.name for p in folder.iterdir()}!={"libsoundworld_fermata_mnn.so","evidence"}:
        raise ValueError("Unexpected cached native files")
    with library.open("rb") as stream:
        header=stream.read(64)
        if header[:6]!=b"\x7fELF\x02\x01" or struct.unpack_from("<HH",header,16)!=(3,183):
            raise ValueError("Expected AArch64 shared library")
        stream.seek(0)
        if elf_load_alignment(stream)<16384:
            raise ValueError("Cached library lacks 16 KiB alignment")
    result=verify_evidence("mnn",folder/"evidence",library,REVISION)
    return {"scope":"ordinary-native-cache-revalidated-not-approval",
            "sourceRevision":REVISION,"librarySha256":result["librarySha256"],
            "receiptSha256":result["receiptSha256"]}

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder",type=Path)
    args=parser.parse_args()
    print(json.dumps(validate_cached_runtime(args.folder),sort_keys=True))
