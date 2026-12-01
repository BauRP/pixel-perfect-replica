#!/usr/bin/env python3
"""Inspect unsigned AAB packaging, never approve music distribution or playback."""
import hashlib
import sys
import zipfile
try:
    from .verify_android_apk import elf_load_alignment, packaged_music_entries, verify_packaged_music
except ImportError:
    from verify_android_apk import elf_load_alignment, packaged_music_entries, verify_packaged_music

def verify(path,require_music=False):
    with zipfile.ZipFile(path) as bundle:
        names=bundle.namelist()
        if len(set(names))!=len(names):
            raise ValueError("Duplicate bundle entries")
        required=("BundleConfig.pb","base/manifest/AndroidManifest.xml",
                  "base/dex/classes.dex","base/assets/public/index.html","base/assets/yamnet.tflite")
        if not all(name in names and bundle.getinfo(name).file_size>0 for name in required):
            raise ValueError("Incomplete diagnostic app bundle")
        music_entries=packaged_music_entries(names,app_bundle=True)
        if require_music:
            if "base/assets/offline-music/manifest.json" not in names:
                raise ValueError("Required reviewed music bundle is missing from the final AAB")
            verify_packaged_music(bundle,music_entries,root="base/")
        elif music_entries:
            raise ValueError("Unapproved music runtime in diagnostic bundle")
        libraries={}
        for name in names:
            parts=name.split("/")
            if len(parts)==4 and parts[:2]==["base","lib"] and parts[3].endswith(".so"):
                libraries.setdefault(parts[2],set()).add(parts[3])
                if parts[2]=="arm64-v8a":
                    with bundle.open(name) as library:
                        if elf_load_alignment(library)<16384:
                            raise ValueError("ARM64 library lacks 16 KiB ELF alignment: "+name)
        if not libraries.get("arm64-v8a") or not libraries.get("x86_64"):
            raise ValueError("Missing ARM64 or x86_64 native runtime")
        if libraries["x86_64"]-libraries["arm64-v8a"]:
            raise ValueError("Missing ARM64 counterparts for packaged x86_64 libraries")
        digest=hashlib.sha256()
        with bundle.open("base/assets/yamnet.tflite") as model:
            for chunk in iter(lambda:model.read(1024*1024),b""):
                digest.update(chunk)
        if digest.hexdigest()!="4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf":
            raise ValueError("YAMNet differs from pinned original")
        if any(name.upper().startswith("META-INF/") and
               name.upper().endswith((".RSA",".DSA",".EC",".SF")) for name in names):
            raise ValueError("Expected unsigned diagnostic AAB")
    print("Verified unsigned "+("reviewed music" if require_music else "diagnostic")+" AAB inventory; no claim of release readiness")

if __name__=="__main__":
    import argparse
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("aab")
    parser.add_argument("--require-music",action="store_true")
    args=parser.parse_args()
    verify(args.aab,args.require_music)
