#!/usr/bin/env python3
"""Evidence of the real compiled bank, never automatic license approval."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

REVISION="d07f6b355fbdfe79d60f0cb9192cbd8a317737e7"
BANK="arm-wt-22k/lib_src/wt_22khz.c"
BANK_SHA="785f4f25f13d050e998ed746e5c8fb4b9eaa3135907032e6a43ba48e70e2e64f"

def digest(path):
    h=hashlib.sha256()
    with path.open("rb") as stream:
        for part in iter(lambda:stream.read(1024*1024),b""):
            h.update(part)
    return h.hexdigest()

def create(source,library):
    if subprocess.check_output(["git","-C",str(source),"rev-parse","HEAD"],text=True).strip()!=REVISION:
        raise ValueError("Wrong Sonivox revision")
    bank=source/BANK
    if digest(bank)!=BANK_SHA:
        raise ValueError("Wrong embedded wavetable")
    with bank.open("rb") as stream:
        header=stream.read(4096)
    if b"Copyright (c) 2009 Sonic Network Inc." not in header or b"Licensed under the Apache License, Version 2.0" not in header:
        raise ValueError("Missing original wavetable license")
    with library.open("rb") as stream:
        elf=stream.read(20)
    if len(elf)!=20 or elf[:6]!=b"\x7fELF\x02\x01" or elf[16:20]!=b"\x03\x00\xb7\x00":
        raise ValueError("Sonivox output must be ARM64 shared ELF")
    return {"schemaVersion":1,"embedded":True,"revision":REVISION,
        "sourcePath":BANK,"sourceSha256":BANK_SHA,"librarySha256":digest(library),
        "license":"Apache-2.0"}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("source","library","output"):
        p.add_argument("--"+name,type=Path,required=True)
    a=p.parse_args()
    a.output.write_text(json.dumps(create(a.source,a.library),sort_keys=True,separators=(",",":"))+"\n",encoding="utf-8")

if __name__=="__main__":
    main()
