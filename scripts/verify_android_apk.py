#!/usr/bin/env python3
"""Verify the actual compiled APK contains offline YAMNet and Android 12 minSdk.

AndroidManifest.xml is AXML binary XML, so decode the uses-sdk tag directly
rather than depending on aapt2's version-specific human-readable output.
"""
import struct
import hashlib
import json
import re
from html.parser import HTMLParser
import sys
import zipfile
try:
    from .assemble_reviewed_music_bundle import require_music_license_clearance, require_candidate_variant_clearance, preflight, require_reviewed_velocity_calibration, require_reviewed_codec_descriptor, reviewed_decoder_status, require_bsd3_notice
except ImportError:
    from assemble_reviewed_music_bundle import require_music_license_clearance, require_candidate_variant_clearance, preflight, require_reviewed_velocity_calibration, require_reviewed_codec_descriptor, reviewed_decoder_status, require_bsd3_notice

def u16(b,p): return struct.unpack_from("<H",b,p)[0]
def u32(b,p): return struct.unpack_from("<I",b,p)[0]
def length8(b,p):
    k=b[p];p+=1
    if k&128:k=((k&127)<<8)|b[p];p+=1
    return k,p
def length16(b,p):
    k=u16(b,p);p+=2
    if k&32768:k=((k&32767)<<16)|u16(b,p);p+=2
    return k,p
def elf_load_alignment(file, file_size=None):
    # ELF64 little-endian program headers. Android 16 KiB pages require
    # each PT_LOAD segment to be aligned at least to 16384 bytes.
    header=file.read(64)
    if len(header)!=64 or header[:6]!=b"\x7fELF\x02\x01":
        raise ValueError("Expected ELF64 little-endian")
    offset=struct.unpack_from("<Q",header,32)[0]
    entsize,count=struct.unpack_from("<HH",header,54)
    if entsize<56 or count<1 or count>1024:
        raise ValueError("Invalid ELF program header table")
    if offset<64 or entsize>256:
        raise ValueError("Invalid ELF program header offset or size")
    if file_size is not None and offset+entsize*count>file_size:
        raise ValueError("ELF program header table exceeds packaged file")
    file.seek(offset)
    alignments=[]
    for _ in range(count):
        entry=file.read(entsize)
        if len(entry)!=entsize: raise ValueError("Truncated ELF program header")
        if struct.unpack_from("<I",entry,0)[0]==1:
            segment_offset,address=struct.unpack_from("<QQ",entry,8)
            disk_size,memory_size=struct.unpack_from("<QQ",entry,32)
            if disk_size>memory_size or (file_size is not None and disk_size>0 and segment_offset+disk_size>file_size):
                raise ValueError("ELF LOAD segment exceeds file or memory bounds")
            align=struct.unpack_from("<Q",entry,48)[0]
            if align<1 or align&(align-1) or segment_offset%align!=address%align:
                raise ValueError("Invalid ELF LOAD segment alignment")
            alignments.append(align)
    if not alignments: raise ValueError("ELF contains no PT_LOAD segment")
    return min(alignments)

def packaged_music_path(item,root=""):
    return root+("lib/arm64-v8a/" if item["role"] in ("mnn-arm64","synth-arm64")
                 else "assets/offline-music/")+item["path"]

def verify_music_inventory(z,manifest,music_entries,root="",*,private_test=False):
    """Match final packaged files to the reviewed inventory, including ABI."""
    inventory=preflight(manifest,private_test=private_test)
    expected={root+"assets/offline-music/manifest.json"}
    for item in inventory.values():
        expected.add(packaged_music_path(item,root))
    if set(music_entries)!=expected:
        raise ValueError("Packaged music inventory differs from review: "
                         +", ".join(sorted(set(music_entries)^expected)))
    return inventory

def require_packaged_music_manifest(names,required):
    if required and "assets/offline-music/manifest.json" not in names:
        raise ValueError("Required reviewed music bundle is missing from the final APK")

def packaged_music_entries(names,app_bundle=False):
    entries=[]
    for name in names:
        if name.endswith("/"):
            continue
        # For AAB, scan ALL modules, not just base: an unexpected copy in
        # a feature module must not escape the exact base-module inventory.
        relative=name.split("/",1)[-1] if app_bundle else name
        if (relative.startswith("assets/offline-music/") or
            (relative.startswith("lib/") and relative.rsplit("/",1)[-1] in
             ("libsoundworld_fermata_mnn.so","libsoundworld_sonivox.so"))):
            entries.append(name)
    return entries

def verify_reviewed_web_entry(z,manifest_raw,codec_raw,values,root=""):
    """Bind the compiled reviewed web entry to the exact bundled review bytes.
    This is an inventory/build receipt, not proof of successful real playback.
    """
    prefix=root+"assets/public/"
    name=prefix+"reviewed-music-web.json"
    if name not in z.namelist() or not 0<z.getinfo(name).file_size<=4096:
        raise ValueError("Missing compiled reviewed Android music entry receipt")
    receipt=json.loads(z.read(name))
    digest=lambda data:hashlib.sha256(data).hexdigest()
    if (not isinstance(receipt,dict) or type(receipt.get("schemaVersion")) is not int or receipt["schemaVersion"]!=1
        or receipt.get("manifestSha256")!=digest(manifest_raw) or receipt.get("codecSha256")!=digest(codec_raw)
        or not isinstance(receipt.get("calibration"),list)
        or any(type(value) is not int for value in receipt["calibration"])
        or receipt["calibration"]!=values):
        raise ValueError("Compiled reviewed music entry differs from the exact package review")
    mode=json.loads(codec_raw).get("decoderStatus")
    if (mode=="verified-compatible-v1" or "decoderStatus" in receipt) and receipt.get("decoderStatus")!=mode:
        raise ValueError("Compiled decoder mode differs from review")
    entry=receipt.get("entry")
    if not isinstance(entry,str) or not re.fullmatch(r"assets/[A-Za-z0-9_.-]+\.js",entry):
        raise ValueError("Invalid compiled reviewed Android entry path")
    path=prefix+entry
    if path not in z.namelist() or not 0<z.getinfo(path).file_size<=32*1024*1024:
        raise ValueError("Compiled reviewed Android entry is missing")
    if digest(z.read(path))!=receipt.get("entrySha256"):
        raise ValueError("Compiled reviewed Android entry bytes differ")
    class EntryScripts(HTMLParser):
        def __init__(self):
            super().__init__()
            self.sources=[]
        def handle_starttag(self,tag,attrs):
            if tag=="script":
                a=dict(attrs)
                if a.get("type")=="module":self.sources.append(a.get("src"))
    index=prefix+"index.html"
    if index not in z.namelist() or not 0<z.getinfo(index).file_size<=256*1024:
        raise ValueError("Missing reviewed Android entry HTML")
    parser=EntryScripts()
    parser.feed(z.read(index).decode("utf-8"))
    if parser.sources!=["/"+entry]:
        raise ValueError("Reviewed Android HTML does not load the bound module")

def verify_packaged_music(z,music_entries,root="",*,private_test=False):
    """Verify a complete reviewed archive, without granting generation readiness."""
    if private_test and root:
        raise ValueError("Private music test is APK only")
    policy=None if private_test else require_music_license_clearance()
    manifest_name=root+"assets/offline-music/manifest.json"
    if manifest_name not in z.namelist():
        raise ValueError("Music runtime packaged without reviewed manifest")
    if z.getinfo(manifest_name).file_size>256*1024:
        raise ValueError("Oversized packaged music manifest")
    manifest_raw=z.read(manifest_name)
    manifest=json.loads(manifest_raw)
    inventory=verify_music_inventory(z,manifest,music_entries,root,private_test=private_test)
    if not private_test:
        require_candidate_variant_clearance(manifest,policy)
    values=require_reviewed_velocity_calibration(manifest)
    codec_name=root+"assets/offline-music/tokenizer/codec.json"
    if z.getinfo(codec_name).file_size>4*1024*1024:
        raise ValueError("Oversized packaged codec descriptor")
    codec_raw=z.read(codec_name)
    require_reviewed_codec_descriptor(manifest,codec_raw)
    if json.loads(codec_raw).get("decoderStatus")!=reviewed_decoder_status(manifest):
        raise ValueError("Original REMI+ decoder has not been verified for the compiled music entry")
    verify_reviewed_web_entry(z,manifest_raw,codec_raw,values,root)
    for item in inventory.values():
        name=packaged_music_path(item,root)
        if z.getinfo(name).file_size!=item["sizeBytes"]:
            raise ValueError("Incorrect packaged music asset size: "+name)
        digest=hashlib.sha256()
        with z.open(name) as file:
            for chunk in iter(lambda:file.read(1024*1024),b""):
                digest.update(chunk)
        if digest.hexdigest()!=item["sha256"]:
            raise ValueError("Packaged music asset checksum mismatch: "+name)
        if item["role"]=="notice" and "BSD-3-Clause" in item["license"]:
            require_bsd3_notice(item["license"],z.read(name).decode("utf-8"))
        if item["role"] in ("mnn-arm64","synth-arm64"):
            with z.open(name) as library:
                if elf_load_alignment(library,z.getinfo(name).file_size)<16384:
                    raise ValueError("Native music library is not 16 KiB page aligned: "+name)
    print("VERIFIED: actual staged music files preserved; inference not verified")

def native_abi_inventory(names, app_bundle=False):
    """Index native libraries in every packaged module, not just base."""
    result={}
    for name in names:
        parts=name.split("/")
        if app_bundle:
            parts=parts[1:]
        if len(parts)==3 and parts[0]=="lib" and parts[2].endswith(".so"):
            result.setdefault(parts[1],set()).add(parts[2])
    return result

# Android ABI directory names must match the actual ELF identification.
# A renamed binary can pass an alignment-only check but cannot be loaded.
_ELF_ABIS={"arm64-v8a":(2,183),"x86_64":(2,62),"armeabi-v7a":(1,40),"x86":(1,3)}

def verify_elf_abi(archive, name, abi):
    expected=_ELF_ABIS.get(abi)
    if expected is None:
        raise ValueError("Unsupported Android native ABI: "+abi)
    with archive.open(name) as stream:
        header=stream.read(20)
    if (len(header)!=20 or header[:4]!=b"\x7fELF" or header[5:7]!=b"\x01\x01"
            or (header[4],struct.unpack_from("<H",header,18)[0])!=expected
            or struct.unpack_from("<H",header,16)[0]!=3):
        raise ValueError("Native ELF does not match packaged ABI: "+name)

def verify_packaged_elf_abis(archive, names, app_bundle=False):
    for name in names:
        parts=name.split("/")
        if app_bundle:
            parts=parts[1:]
        if len(parts)==3 and parts[0]=="lib" and parts[2].endswith(".so"):
            verify_elf_abi(archive,name,parts[1])
            # A correct x86_64 machine ID alone does not establish a loadable
            # binary. Apply the existing ELF64 segment bounds checks as well;
            # the separate ARM64 16 KiB requirement is unchanged.
            if parts[1]=="x86_64":
                with archive.open(name) as stream:
                    elf_load_alignment(stream,archive.getinfo(name).file_size)

def verify_native_abis(libraries, music):
    if music:
        if set(libraries)!={"arm64-v8a"} or not libraries["arm64-v8a"]:
            raise ValueError("Complete music distribution must contain only ARM64 native libraries")
        required={"libsoundworld_fermata_mnn.so","libsoundworld_sonivox.so"}
        if not required<=libraries["arm64-v8a"]:
            raise ValueError("Complete ARM64 music runtime is missing")
    else:
        if not libraries.get("arm64-v8a") or not libraries.get("x86_64"):
            raise ValueError("Missing ARM64 or x86_64 diagnostic native runtime")
        if libraries["x86_64"]-libraries["arm64-v8a"]:
            raise ValueError("Missing ARM64 counterparts for packaged x86_64 libraries")

def verify(path,require_music=False,*,private_test=False):
    with zipfile.ZipFile(path) as z:
        names=z.namelist()
        if len(names)!=len(set(names)):
            raise ValueError("Duplicate APK entries")
        require_packaged_music_manifest(names,require_music or private_test)
        name="assets/yamnet.tflite"
        assert name in z.namelist(), "YAMNet model missing from final APK"
        assert z.getinfo(name).file_size >= 1000000, "YAMNet asset abnormally small"
        digest=hashlib.sha256()
        with z.open(name) as model:
            for chunk in iter(lambda:model.read(1024*1024),b""):
                digest.update(chunk)
        assert digest.hexdigest()=="4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf", "Packaged YAMNet model differs from the pinned original"
        native_entries = [n for n in names if n.startswith("lib/") and n.endswith(".so")]
        manifest_name="assets/offline-music/manifest.json"
        # Orphaned or unexpected music resources still fail the license and
        # exact inventory gates. An explicitly requested complete bundle
        # must never be distributed to an unsupported processor.
        music_entries=packaged_music_entries(names)
        if music_entries:
            verify_packaged_music(z,music_entries,private_test=private_test)
        elif "assets/public/reviewed-music-web.json" in names:
            raise ValueError("Reviewed music entry in diagnostic APK")
        libs_by_abi=native_abi_inventory(names)
        verify_native_abis(libs_by_abi,bool(music_entries) or require_music)
        verify_packaged_elf_abis(z,names)
        print("VERIFIED: native ABI inventory:",", ".join(
            f"{abi}={len(libs)}" for abi,libs in sorted(libs_by_abi.items())))
        # Every ARM64 APK must satisfy the actual 16 KiB loading contract.
        # This is binary compatibility, not a device or playback test.
        unaligned=[]
        for entry in native_entries:
            if entry.startswith("lib/arm64-v8a/"):
                with z.open(entry) as file:
                    if elf_load_alignment(file,z.getinfo(entry).file_size)<16384: unaligned.append(entry)
        print("ARM64 16 KiB page alignment:", "all ELF LOAD segments aligned" if not unaligned else ", ".join(unaligned))
        if unaligned:
            raise ValueError("APK contains incompatible ARM64 libraries: "+", ".join(unaligned))
        with open(path,"rb") as apk_file:
            for entry in native_entries:
                info=z.getinfo(entry)
                if not entry.startswith("lib/arm64-v8a/") or info.compress_type!=zipfile.ZIP_STORED:
                    continue
                apk_file.seek(info.header_offset)
                local=apk_file.read(30)
                if len(local)!=30 or local[:4]!=b"PK\x03\x04":
                    raise ValueError("Invalid native library ZIP header")
                name_len,extra_len=struct.unpack_from("<HH",local,26)
                offset=info.header_offset+30+name_len+extra_len
                if offset%16384:
                    print("16 KiB ZIP alignment warning:",entry)
                    raise ValueError("APK ARM64 ZIP payload is not 16 KiB aligned: "+entry)
        data=z.read("AndroidManifest.xml")
    assert u16(data,0)==3, "Not an Android binary manifest"
    strings=[]
    sdk={}
    package=None
    pos=8
    while pos<len(data):
        typ,header,size=struct.unpack_from("<HHI",data,pos)
        assert size>=header and size>0 and pos+size<=len(data),"Malformed Android manifest"
        if typ==1:
            count,_,flags,start,_=struct.unpack_from("<IIIII",data,pos+8)
            strings=[]
            for i in range(count):
                off=u32(data,pos+header+i*4)
                p=pos+start+off
                if flags&256:
                    _,p=length8(data,p);n,p=length8(data,p)
                    value=data[p:p+n].decode("utf-8")
                else:
                    n,p=length16(data,p)
                    value=data[p:p+2*n].decode("utf-16le")
                strings.append(value)
        elif typ==0x102 and strings:
            _,_,_,tag_idx,attr_start,attr_size,attr_count=struct.unpack_from("<IIIIHHH",data,pos+8)
            assert tag_idx < len(strings)
            tag=strings[tag_idx]
            if tag in ("uses-sdk","manifest"):
                for i in range(attr_count):
                    q=pos+16+attr_start+i*attr_size
                    _,attr,raw,_,_,value_type,value=struct.unpack_from("<IIIHBBI",data,q)
                    assert attr < len(strings)
                    key=strings[attr]
                    if value_type==0x10:
                        val=value
                    elif raw!=0xFFFFFFFF and raw<len(strings):
                        val=strings[raw]
                    else:
                        continue
                    if tag=="uses-sdk":sdk[key]=val
                    elif key=="package":package=val
        pos+=size
    # The persistent saved-WAV service must be in the COMPILED APK, not just
    # declared in source: Capacitor dynamically regenerates AndroidManifest.
    assert any(value.endswith("SoundWorldClipPlaybackService") for value in strings), "Persistent WAV service not registered in APK"
    assert any(value.endswith("SoundWorldPlaybackService") for value in strings), "Generated PCM service not registered in APK"
    assert "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK" in strings, "Foreground media permission missing"
    assert "android.permission.WAKE_LOCK" in strings, "MediaPlayer wake lock permission missing"
    assert sdk.get("minSdkVersion")==31, f"Expected minSdk 31, actual: {sdk}"
    assert sdk.get("targetSdkVersion")==36, f"Expected current pinned targetSdk 36, actual: {sdk}"
    assert package=="kz.soundworld.ar", f"Unexpected application ID: {package}"
    print(f"VERIFIED: YAMNet bundled; minSdk={sdk['minSdkVersion']}; targetSdk={sdk.get('targetSdkVersion')}; package={package}")
if __name__=="__main__":
    import argparse
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk")
    parser.add_argument("--require-music",action="store_true",
                        help="Reject an APK missing its required reviewed music bundle")
    args=parser.parse_args()
    verify(args.apk,args.require_music)
