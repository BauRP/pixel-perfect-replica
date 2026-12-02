#!/usr/bin/env python3
"""Preserve original license texts and actual native compilation inputs.

Evidence is NOT an independent license decision or proof of final linker
inclusion. It is bound to the exact shared library produced by the build.
"""
import argparse
import hashlib
import json
import re
from pathlib import Path
import shlex
import shutil
import subprocess

SONIVOX_REVISION="d07f6b355fbdfe79d60f0cb9192cbd8a317737e7"
REQUIRED={
    "mnn": {"MNN_LICENSE":"LICENSE.txt",
            "RAPIDJSON_LICENSE":"3rd_party/rapidjson/license.txt",
            "HALF_LICENSE":"3rd_party/half/LICENSE.txt",
            "FLATBUFFERS_LICENSE":"3rd_party/flatbuffers/LICENSE.txt"},
    "sonivox":{"SONIVOX_LICENSE":"LICENSE","SONIVOX_NOTICE":"NOTICE"},
}

def digest(path):
    h=hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda:stream.read(1024*1024),b""):
            h.update(chunk)
    return h.hexdigest()

def compiled_inputs(source,build):
    source=source.resolve()
    depfiles=sorted(build.rglob("*.o.d"))
    if not depfiles:
        raise ValueError("Native compilation dependency files missing")
    inputs=set()
    for dep in depfiles:
        # CMake Unix Makefiles with Clang emit Make-style dependencies.
        body=dep.read_text(encoding="utf-8").replace("\\\n"," ")
        if ":" not in body:
            raise ValueError("Invalid native dependency file")
        for entry in shlex.split(body.split(":",1)[1],comments=False,posix=True):
            path=Path(entry)
            if not path.is_absolute():
                continue
            try:
                relative=path.resolve().relative_to(source)
            except ValueError:
                continue
            if not path.is_file():
                raise ValueError("Missing recorded native input: "+str(relative))
            inputs.add(relative.as_posix())
    if not inputs:
        raise ValueError("No upstream native compilation inputs recorded")
    return sorted(inputs)

LINK_FILES={"linkMap":"soundworld-link.map","archiveExtraction":"soundworld-link-extract.tsv"}
MAX_LINK_BYTES=128*1024*1024

def link_evidence(folder):
    """Keep original lld map/extraction files; summaries are not license approval."""
    records={}
    for role,name in LINK_FILES.items():
        path=folder/name
        if path.is_symlink() or not path.is_file() or not 0<path.stat().st_size<=MAX_LINK_BYTES:
            raise ValueError("Missing or oversized native linker evidence: "+name)
        records[role]={"path":name,"sha256":digest(path),"sizeBytes":path.stat().st_size}
    # The map includes output sections and their contributing input sections.
    # Retain exact bytes, not a guessed mapping from archive names to licenses.
    with (folder/LINK_FILES["linkMap"]).open(encoding="utf-8") as stream:
        header=stream.readline()
        if header.split()!=["VMA","LMA","Size","Align","Out","In","Symbol"]:
            raise ValueError("Unexpected lld map header")
        contributors=set()
        contributing_members=set()
        for line in stream:
            match=re.match(r"^\s*[0-9a-fA-F]+\s+[0-9a-fA-F]+\s+([0-9a-fA-F]+)\s+\d+\s+(.+?):\(",line)
            if match and int(match.group(1),16)>0:
                entry=match.group(2).strip()
                if ".a(" in entry:
                    contributors.add(entry.split(".a(",1)[0]+".a")
                    contributing_members.add(entry)
        if not contributors:
            raise ValueError("No contributing static archives in native linker map")
    with (folder/LINK_FILES["archiveExtraction"]).open(encoding="utf-8") as stream:
        if stream.readline().rstrip("\r\n").split("\t")!=["reference","extracted","symbol"]:
            raise ValueError("Unexpected lld archive extraction header")
        extracted=set()
        for line in stream:
            if not line.strip():continue
            columns=line.rstrip("\r\n").split("\t")
            if len(columns)!=3 or not all(columns):
                raise ValueError("Malformed lld archive extraction row")
            extracted.add(columns[1])
    return {"scope":"lld-input-sections-and-archive-extraction-not-license-approval",
            "files":records,"contributingArchives":sorted(contributors),
            "contributingArchiveMembers":sorted(contributing_members),
            "extractedArchiveMembers":sorted(extracted),
            "extractedMemberCount":len(extracted)}

NDK_REVISION="27.2.12479018"
NDK_REQUIRED={"NDK_NOTICE":"NOTICE","NDK_TOOLCHAIN_NOTICE":"NOTICE.toolchain"}
NDK_ARCHIVES={"libunwind.a","libclang_rt.builtins-aarch64-android.a","libc++_static.a","libc++abi.a"}

def ndk_evidence(ndk,linked):
    ndk=ndk.resolve()
    properties=(ndk/"source.properties").read_text(encoding="utf-8")
    match=re.search(r"(?m)^Pkg\.Revision\s*=\s*(\S+)\s*$",properties)
    if not match or match.group(1)!=NDK_REVISION:
        raise ValueError("Wrong Android NDK revision")
    archives={}
    for name in linked["contributingArchives"]:
        path=Path(name)
        if not path.is_absolute():
            continue
        try:
            relative=path.resolve().relative_to(ndk).as_posix()
        except ValueError as exc:
            raise ValueError("Unreviewed absolute linker archive: "+name) from exc
        if path.name not in NDK_ARCHIVES or not path.is_file() or path.stat().st_size<1:
            raise ValueError("Unexpected Android NDK archive: "+name)
        archives[name]={"path":relative,"sha256":digest(path),"sizeBytes":path.stat().st_size}
    if {Path(name).name for name in archives}!=NDK_ARCHIVES or len(archives)!=len(NDK_ARCHIVES):
        raise ValueError("Actual Android NDK archive inventory differs from reviewed candidate")
    return {"revision":NDK_REVISION,"archives":archives,
            "scope":"linked-archives-not-independent-license-approval"}

DLS_EXCLUDED={"dls.h","dls2.h","eas_mdls.c","eas_dlssynth.c"}

# These exact inputs had BSD-style declarations in actual MNN run 52.
# Flag them for independent review; compilation alone is not final linking.
MNN_BSD_REVIEW_PATHS={"include/MNN/Matrix.h","include/MNN/Rect.h",
    "source/cv/Matrix_CV.cpp","source/cv/SkNx.h","source/cv/SkNx_neon.h"}

def additional_review_paths(kind, paths):
    return sorted(path for path in paths
                  if any(part.lower() in ("msinttypes","jsonchecker","json_checker")
                         for part in path.split("/"))
                  or (kind=="mnn" and path in MNN_BSD_REVIEW_PATHS))

def require_embedded_bank_only(kind, paths):
    if kind=="sonivox" and any(Path(path).name in DLS_EXCLUDED for path in paths):
        raise ValueError("Unreviewed external DLS source in embedded-bank-only build")

def require_pinned_rapidjson_inventory(kind, revision, inputs):
    """Bind the inspected source declarations to the actual recorded build
    inputs; this is not an independent distribution or legal clearance."""
    if kind!="mnn" or revision!="d407447ed56c4121a11ccbd266dc184ca1ead0c2":
        return
    receipt=json.loads(Path(__file__).with_name("rapidjson_compiled_inventory.json").read_text(encoding="utf-8"))
    if receipt.get("schemaVersion")!=1 or receipt.get("sourceRevision")!=revision:
        raise ValueError("Invalid pinned RapidJSON review inventory")
    expected=receipt["inputs"]
    actual=[item for item in inputs if item["path"].startswith("3rd_party/rapidjson/")]
    if len(expected)!=23 or len(actual)!=23 or sorted(actual,key=lambda x:x["path"])!=sorted(expected,key=lambda x:x["path"]):
        raise ValueError("Pinned RapidJSON compiler inputs changed; new license review required")

def require_pinned_remaining_native_inventory(kind, revision, inputs):
    """Bind all actual Sonivox compiler inputs and the other MNN third-party
    inputs to the recorded reviewed scope. This is not license clearance."""
    pin=json.loads(Path(__file__).with_name("remaining_native_compiled_inventory.json").read_text(encoding="utf-8"))
    if pin.get("schemaVersion")!=1:
        raise ValueError("Invalid native compiler review inventory")
    if kind=="sonivox" and revision==SONIVOX_REVISION:
        actual=list(inputs)
        count=62
    elif kind=="mnn" and revision=="d407447ed56c4121a11ccbd266dc184ca1ead0c2":
        actual=[item for item in inputs if item["path"].startswith("3rd_party/")
                and not item["path"].startswith("3rd_party/rapidjson/")]
        count=4
    else:
        return
    expected=pin[kind]["inputs"]
    if (pin[kind]["sourceRevision"]!=revision or len(expected)!=count or len(actual)!=count
            or len({item["path"] for item in actual})!=count
            or sorted(actual,key=lambda item:item["path"])!=sorted(expected,key=lambda item:item["path"])):
        raise ValueError("Pinned native compiler inputs changed; new license review required")

def require_pinned_ndk_inventory(kind, revision, toolchain, notices):
    """Compare the actual archived NDK inputs and notice bytes to the
    recorded stable r27c build. No license decision is made here."""
    if not ((kind=="mnn" and revision=="d407447ed56c4121a11ccbd266dc184ca1ead0c2")
            or (kind=="sonivox" and revision==SONIVOX_REVISION)):
        return
    pin=json.loads(Path(__file__).with_name("ndk_music_inventory.json").read_text(encoding="utf-8"))
    if pin.get("schemaVersion")!=1 or pin.get("revision")!=NDK_REVISION:
        raise ValueError("Invalid pinned NDK music inventory")
    actual=sorted(toolchain["archives"].values(),key=lambda item:item["path"])
    expected=sorted(pin["archives"],key=lambda item:item["path"])
    actual_notices={name:notices.get(name) for name in NDK_REQUIRED}
    if (toolchain.get("revision")!=NDK_REVISION or len(expected)!=4 or actual!=expected
            or actual_notices!=pin["notices"]):
        raise ValueError("Pinned Android NDK archives or notices changed; new license review required")

# Capture review clues from every actual compiler input, not inferred
# license labels from its directory. A bounded excerpt inventory is useful
# to a reviewer but never constitutes license approval or a full legal scan.
DECLARATION_PATTERN=re.compile(r"copyright|spdx-license-identifier|licen[cs]e|permission is hereby|public domain|public use|all rights reserved",re.I)
MAX_DECLARATION_LINES=24
MAX_DECLARATION_CHARS=300

def source_declarations(source,inventory):
    records=[]
    for item in inventory:
        path=source/item["path"]
        if path.is_symlink() or not path.is_file() or digest(path)!=item["sha256"]:
            raise ValueError("Original compiler input changed during source review: "+item["path"])
        count=0
        clues=[]
        with path.open(encoding="utf-8",errors="replace") as stream:
            for lineno,line in enumerate(stream,1):
                if not DECLARATION_PATTERN.search(line):
                    continue
                count+=1
                if len(clues)<MAX_DECLARATION_LINES:
                    clues.append({"line":lineno,"text":line.strip()[:MAX_DECLARATION_CHARS]})
        records.append({"sourcePath":item["path"],"sourceSha256":item["sha256"],
                        "matchingLines":count,"excerpts":clues})
    return {"scope":"source-text-clues-not-license-approval","records":records}

def verify_source_declarations(value,inventory):
    if not isinstance(value,dict) or value.get("scope")!="source-text-clues-not-license-approval":
        raise ValueError("Missing original source declaration inventory")
    records=value.get("records")
    if not isinstance(records,list) or len(records)!=len(inventory):
        raise ValueError("Incomplete original source declaration inventory")
    for entry,original in zip(records,inventory):
        if (not isinstance(entry,dict) or entry.get("sourcePath")!=original["path"]
                or entry.get("sourceSha256")!=original["sha256"]):
            raise ValueError("Source declaration inventory differs from compiler inputs")
        count=entry.get("matchingLines")
        excerpts=entry.get("excerpts")
        if (type(count) is not int or count<0 or not isinstance(excerpts,list)
                or len(excerpts)!=min(count,MAX_DECLARATION_LINES)):
            raise ValueError("Invalid original source declaration excerpts")
        previous=0
        for clue in excerpts:
            if (not isinstance(clue,dict) or type(clue.get("line")) is not int
                    or clue["line"]<=previous or not isinstance(clue.get("text"),str)
                    or not 0<len(clue["text"])<=MAX_DECLARATION_CHARS):
                raise ValueError("Invalid original source declaration excerpt")
            previous=clue["line"]
    return {"inputCount":len(records),
            "inputsWithClues":sum(entry["matchingLines"]>0 for entry in records),
            "inputsWithoutClues":sum(entry["matchingLines"]==0 for entry in records),
            "inputsWithMoreMatches":sum(entry["matchingLines"]>MAX_DECLARATION_LINES for entry in records),
            "scope":value["scope"]}

def capture(kind,source,build,library,output,ndk):
    revision=subprocess.check_output(["git","-C",str(source),"rev-parse","HEAD"],text=True).strip()
    expected=(subprocess.check_output(["git","-C",str(source),"rev-parse","3.6.1^{commit}"],text=True).strip()
              if kind=="mnn" else SONIVOX_REVISION)
    if revision!=expected or len(revision)!=40:
        raise ValueError("Wrong native source revision")
    if subprocess.check_output(["git","-C",str(source),"status","--porcelain","--untracked-files=no"],text=True).strip():
        raise ValueError("Tracked upstream source modified")
    inputs=compiled_inputs(source,build)
    require_embedded_bank_only(kind,inputs)
    if kind=="sonivox" and "arm-wt-22k/lib_src/wt_22khz.c" not in inputs:
        raise ValueError("Actual wavetable compilation input missing")
    output.mkdir(parents=True,exist_ok=False)
    for name in LINK_FILES.values():
        original=build/name
        if original.is_symlink() or not original.is_file() or not 0<original.stat().st_size<=MAX_LINK_BYTES:
            raise ValueError("Missing original linker evidence: "+name)
        shutil.copyfile(original,output/name)
    linked=link_evidence(output)
    toolchain=ndk_evidence(ndk,linked)
    notices={}
    required={**REQUIRED[kind],**NDK_REQUIRED}
    if kind=="mnn" and (source/"NOTICE").is_file():
        required["MNN_NOTICE"]="NOTICE"
    for name,relative in sorted(required.items()):
        original=(ndk if name in NDK_REQUIRED else source)/relative
        limit=16*1024*1024 if name in NDK_REQUIRED else 500000
        if not original.is_file() or original.is_symlink() or not 0<original.stat().st_size<=limit:
            raise ValueError("Missing original license evidence: "+relative)
        target=output/name
        shutil.copyfile(original,target)
        notices[name]={"sourcePath":relative,"sha256":digest(target),"sizeBytes":target.stat().st_size}
    require_pinned_ndk_inventory(kind,revision,toolchain,notices)
    groups=sorted({"/".join(path.split("/")[:2]) for path in inputs if path.startswith("3rd_party/")})
    # Record these exact source paths, do not assert that all compiled
    # objects survive archive extraction and linker garbage collection.
    flagged=additional_review_paths(kind,inputs)
    inventory=[{"path":path,"sha256":digest(source/path)} for path in inputs]
    require_pinned_rapidjson_inventory(kind,revision,inventory)
    require_pinned_remaining_native_inventory(kind,revision,inventory)
    receipt={"schemaVersion":1,"kind":kind,"sourceRevision":revision,
             "librarySha256":digest(library),"reviewStatus":"UNAPPROVED",
             "scope":"compiler-inputs-not-final-link-inclusion",
             "compiledInputs":inventory,"sourceDeclarations":source_declarations(source,inventory),"thirdPartyGroups":groups,
             "additionalLicenseReviewPaths":flagged,"notices":notices,"linkEvidence":linked,"ndkEvidence":toolchain}
    (output/"receipt.json").write_text(json.dumps(receipt,indent=2,sort_keys=True)+"\n",encoding="utf-8")
    return receipt

def verify_evidence(kind,folder,library,revision=None):
    if not folder.is_dir() or folder.is_symlink():
        raise ValueError("Native evidence directory missing")
    manifest=folder/"receipt.json"
    if manifest.is_symlink() or not manifest.is_file():
        raise ValueError("Native evidence receipt missing")
    value=json.loads(manifest.read_text(encoding="utf-8"))
    if (value.get("schemaVersion")!=1 or value.get("kind")!=kind or
        value.get("reviewStatus")!="UNAPPROVED" or
        value.get("scope")!="compiler-inputs-not-final-link-inclusion" or
        value.get("librarySha256")!=digest(library) or
        (revision is not None and value.get("sourceRevision")!=revision) or
        not value.get("compiledInputs")):
        raise ValueError("Native evidence does not match actual library/source")
    require_embedded_bank_only(kind,(item["path"] for item in value["compiledInputs"]))
    require_pinned_rapidjson_inventory(kind,value["sourceRevision"],value["compiledInputs"])
    require_pinned_remaining_native_inventory(kind,value["sourceRevision"],value["compiledInputs"])
    declaration_summary=verify_source_declarations(value.get("sourceDeclarations"),value["compiledInputs"])
    if value.get("additionalLicenseReviewPaths")!=additional_review_paths(kind,(item["path"] for item in value["compiledInputs"])):
        raise ValueError("Native additional license review paths differ from actual compiler inputs")
    notices=value.get("notices",{})
    required={**REQUIRED[kind],**NDK_REQUIRED}
    allowed={**required,**({"MNN_NOTICE":"NOTICE"} if kind=="mnn" else {})}
    if not required.keys()<=notices.keys() or not notices.keys()<=allowed.keys():
        raise ValueError("Incomplete native license evidence inventory")
    if {p.name for p in folder.iterdir()}!=set(notices)|{"receipt.json"}|set(LINK_FILES.values()):
        raise ValueError("Unexpected native evidence files")
    for name,item in notices.items():
        path=folder/name
        if (item.get("sourcePath")!=allowed[name] or not path.is_file() or path.is_symlink() or
            path.stat().st_size!=item.get("sizeBytes") or digest(path)!=item.get("sha256")):
            raise ValueError("Native license evidence changed: "+name)
    linked=link_evidence(folder)
    if value.get("linkEvidence")!=linked:
        raise ValueError("Native linker evidence changed")
    toolchain=value.get("ndkEvidence",{})
    archives=toolchain.get("archives",{})
    absolute={name for name in linked["contributingArchives"] if Path(name).is_absolute()}
    if (toolchain.get("revision")!=NDK_REVISION or
        toolchain.get("scope")!="linked-archives-not-independent-license-approval" or
        set(archives)!=absolute or len(archives)!=len(NDK_ARCHIVES) or
        {Path(name).name for name in archives}!=NDK_ARCHIVES):
        raise ValueError("Missing exact Android NDK archive evidence")
    for name,item in archives.items():
        relative=item.get("path")
        if (not isinstance(relative,str) or Path(relative).is_absolute() or
            ".." in Path(relative).parts or Path(relative).name!=Path(name).name or
            not re.fullmatch(r"[a-f0-9]{64}",str(item.get("sha256"))) or
            type(item.get("sizeBytes")) is not int or item["sizeBytes"]<1):
            raise ValueError("Invalid Android NDK archive receipt")
    require_pinned_ndk_inventory(kind,value["sourceRevision"],toolchain,notices)
    return {"sourceRevision":value["sourceRevision"],"librarySha256":value["librarySha256"],
            "receiptSha256":digest(manifest),"compiledInputCount":len(value["compiledInputs"]),
            "sourceDeclarationSummary":declaration_summary,
            "scope":value["scope"],"thirdPartyGroups":value["thirdPartyGroups"],
            "additionalLicenseReviewPaths":value["additionalLicenseReviewPaths"],
            "additionalLicenseReviewInputs":[item for item in value["compiledInputs"]
                if item["path"] in value["additionalLicenseReviewPaths"]],
            "notices":notices,"linkEvidence":linked,"ndkEvidence":toolchain}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--kind",choices=REQUIRED,required=True)
    for flag in ("source","build","library","output","ndk"):
        p.add_argument("--"+flag,type=Path,required=True)
    a=p.parse_args()
    result=capture(a.kind,a.source,a.build,a.library,a.output,a.ndk)
    print(json.dumps(verify_evidence(a.kind,a.output,a.library,result["sourceRevision"]),indent=2))

if __name__=="__main__":main()
