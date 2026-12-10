#!/usr/bin/env python3
"""Inspect unsigned AAB packaging, never approve music distribution or playback."""
import hashlib
import stat
import sys
import zipfile
try:
    from .aab_manifest import verify_aab_version
    from .configure_android_release_version import validate_version
    from .verify_android_apk import elf_load_alignment, packaged_music_entries, verify_packaged_music, native_abi_inventory, verify_native_abis, verify_packaged_elf_abis
except ImportError:
    from aab_manifest import verify_aab_version
    from configure_android_release_version import validate_version
    from verify_android_apk import elf_load_alignment, packaged_music_entries, verify_packaged_music, native_abi_inventory, verify_native_abis, verify_packaged_elf_abis

def verified_bundle_entries(bundle):
    """Reject ambiguous ZIP paths before inspecting or signing any payload."""
    entries=bundle.infolist()
    names=set()
    files=set()
    for entry in entries:
        name=entry.filename
        parts=name.rstrip("/").split("/")
        mode=stat.S_IFMT(entry.external_attr >> 16)
        if (not name or name.endswith("//") or entry.orig_filename!=name or "\\" in name or
            any(not part or part in (".","..") or ":" in part or
                any(ord(ch)<32 or ord(ch)==127 for ch in part) for part in parts) or
            entry.flag_bits & 1 or
            mode not in (0,stat.S_IFREG,stat.S_IFDIR) or
            (mode==stat.S_IFDIR and not entry.is_dir()) or
            (mode==stat.S_IFREG and entry.is_dir())):
            raise ValueError("Unsafe bundle entry: "+repr(name))
        canonical="/".join(parts)
        if canonical in names:
            raise ValueError("Duplicate bundle entries: "+repr(name))
        names.add(canonical)
        if not entry.is_dir():files.add(canonical)
    for name in names:
        parts=name.split("/")
        if any("/".join(parts[:i]) in files for i in range(1,len(parts))):
            raise ValueError("Bundle path is both file and directory: "+repr(name))
    return entries

def verify_single_base_module(bundle,names):
    """SoundWorld builds only :app; never let another module satisfy base ABI checks."""
    for name in names:
        if name.endswith("/"):
            continue
        parts=name.split("/")
        if parts[0] not in ("base","BUNDLE-METADATA","META-INF") and name!="BundleConfig.pb":
            raise ValueError("Unexpected non-base bundle module: "+name)
        # Metadata directories may not disguise an installable module.
        if parts[0]!="base" and len(parts)>1 and parts[1] in ("manifest","dex","lib","assets"):
            raise ValueError("Unexpected executable module outside base: "+name)
    manifest="base/manifest/AndroidManifest.xml"
    if manifest not in names or not 0<bundle.getinfo(manifest).file_size<=4*1024*1024:
        raise ValueError("Invalid base manifest size")

def verify_matching_offline_assets(apk_path,aab_path):
    """Both build formats must contain the exact same offline web/model payload."""
    def inventory(archive,prefix):
        found={}
        seen=set()
        for entry in archive.infolist():
            if entry.is_dir() or not entry.filename.startswith(prefix):
                continue
            name=entry.filename[len(prefix):]
            if name!="yamnet.tflite" and not name.startswith(("public/","offline-music/")):
                continue
            if name in seen:
                raise ValueError("Duplicate offline asset: "+name)
            seen.add(name)
            digest=hashlib.sha256()
            with archive.open(entry) as stream:
                for chunk in iter(lambda:stream.read(1024*1024),b""):
                    digest.update(chunk)
            found[name]=(entry.file_size,digest.hexdigest())
        if not {"public/index.html","yamnet.tflite"}<=found.keys():
            raise ValueError("Missing offline asset in APK/AAB")
        return found
    with zipfile.ZipFile(apk_path) as apk,zipfile.ZipFile(aab_path) as aab:
        left=inventory(apk,"assets/")
        right=inventory(aab,"base/assets/")
        different=sorted(name for name in left.keys()|right.keys() if left.get(name)!=right.get(name))
        if different:
            raise ValueError("APK/AAB offline assets differ: "+", ".join(different[:8]))
        print("Verified matching APK/AAB offline assets:",len(left))

def verify(path,require_music=False):
    with zipfile.ZipFile(path) as bundle:
        names=[entry.filename for entry in verified_bundle_entries(bundle)]
        required=("BundleConfig.pb","base/manifest/AndroidManifest.xml",
                  "base/dex/classes.dex","base/assets/public/index.html","base/assets/yamnet.tflite")
        if not all(name in names and bundle.getinfo(name).file_size>0 for name in required):
            raise ValueError("Incomplete diagnostic app bundle")
        verify_single_base_module(bundle,names)
        music_entries=packaged_music_entries(names,app_bundle=True)
        if require_music:
            if "base/assets/offline-music/manifest.json" not in names:
                raise ValueError("Required reviewed music bundle is missing from the final AAB")
            verify_packaged_music(bundle,music_entries,root="base/")
        elif music_entries or "base/assets/public/reviewed-music-web.json" in names:
            raise ValueError("Unapproved music runtime in diagnostic bundle")
        libraries=native_abi_inventory(names,app_bundle=True)
        verify_native_abis(libraries,require_music)
        verify_packaged_elf_abis(bundle,names,app_bundle=True)
        for name in names:
            parts=name.split("/")
            if len(parts)==4 and parts[1:3]==["lib","arm64-v8a"] and parts[3].endswith(".so"):
                with bundle.open(name) as library:
                    if elf_load_alignment(library,bundle.getinfo(name).file_size)<16384:
                        raise ValueError("ARM64 library lacks 16 KiB ELF alignment: "+name)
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
    parser.add_argument("--matching-apk",help="Compare exact offline payload with the verified APK")
    parser.add_argument("--version-code")
    parser.add_argument("--version-name")
    args=parser.parse_args()
    expected=None
    if args.require_music or args.version_code is not None or args.version_name is not None:
        expected=validate_version(args.version_code,args.version_name)
    verify(args.aab,args.require_music)
    if expected is not None:
        verify_aab_version(args.aab,expected)
        print("Verified exact AAB package and release version:", *expected)
    if args.matching_apk:
        verify_matching_offline_assets(args.matching_apk,args.aab)
