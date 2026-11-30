#!/usr/bin/env python3
"""Inspect the actual release-format diagnostic AAB; never approve music distribution."""
import hashlib
import sys
import zipfile

def verify(path):
    with zipfile.ZipFile(path) as bundle:
        names=bundle.namelist()
        if len(set(names))!=len(names):
            raise ValueError("Duplicate bundle entries")
        required=("BundleConfig.pb","base/manifest/AndroidManifest.xml",
                  "base/assets/public/index.html","base/assets/yamnet.tflite")
        if not all(name in names and bundle.getinfo(name).file_size>0 for name in required):
            raise ValueError("Incomplete diagnostic app bundle")
        if any("/assets/offline-music/" in name or
               name.rsplit("/",1)[-1] in ("libsoundworld_fermata_mnn.so","libsoundworld_sonivox.so")
               for name in names):
            raise ValueError("Unapproved music runtime in diagnostic bundle")
        if not any(name.startswith("base/lib/arm64-v8a/") and name.endswith(".so") for name in names):
            raise ValueError("Missing ARM64 native runtime")
        digest=hashlib.sha256()
        with bundle.open("base/assets/yamnet.tflite") as model:
            for chunk in iter(lambda:model.read(1024*1024),b""):
                digest.update(chunk)
        if digest.hexdigest()!="4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf":
            raise ValueError("YAMNet differs from pinned original")
        if any(name.upper().startswith("META-INF/") and
               name.upper().endswith((".RSA",".DSA",".EC",".SF")) for name in names):
            raise ValueError("Expected unsigned diagnostic AAB")
    print("Verified diagnostic AAB inventory; no claim of release readiness")

if __name__=="__main__":
    if len(sys.argv)!=2:raise SystemExit("Usage: verify_diagnostic_aab.py app-release.aab")
    verify(sys.argv[1])
