#!/usr/bin/env python3
"""Preserve original license texts and actual native compilation inputs.

Evidence is NOT an independent license decision or proof of final linker
inclusion. It is bound to the exact shared library produced by the build.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shlex
import shutil
import subprocess

SONIVOX_REVISION="d07f6b355fbdfe79d60f0cb9192cbd8a317737e7"
REQUIRED={
    "mnn": {"MNN_LICENSE":"LICENSE.txt",
            "RAPIDJSON_LICENSE":"3rd_party/rapidjson/license.txt",
            "HALF_LICENSE":"3rd_party/half/LICENSE.txt"},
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

def capture(kind,source,build,library,output):
    revision=subprocess.check_output(["git","-C",str(source),"rev-parse","HEAD"],text=True).strip()
    expected=(subprocess.check_output(["git","-C",str(source),"rev-parse","3.6.1^{commit}"],text=True).strip()
              if kind=="mnn" else SONIVOX_REVISION)
    if revision!=expected or len(revision)!=40:
        raise ValueError("Wrong native source revision")
    if subprocess.check_output(["git","-C",str(source),"status","--porcelain","--untracked-files=no"],text=True).strip():
        raise ValueError("Tracked upstream source modified")
    inputs=compiled_inputs(source,build)
    if kind=="sonivox" and "arm-wt-22k/lib_src/wt_22khz.c" not in inputs:
        raise ValueError("Actual wavetable compilation input missing")
    output.mkdir(parents=True,exist_ok=False)
    notices={}
    required=dict(REQUIRED[kind])
    if kind=="mnn" and (source/"NOTICE").is_file():
        required["MNN_NOTICE"]="NOTICE"
    for name,relative in sorted(required.items()):
        original=source/relative
        if not original.is_file() or original.is_symlink() or not 0<original.stat().st_size<=500000:
            raise ValueError("Missing original license evidence: "+relative)
        target=output/name
        shutil.copyfile(original,target)
        notices[name]={"sourcePath":relative,"sha256":digest(target),"sizeBytes":target.stat().st_size}
    groups=sorted({"/".join(path.split("/")[:2]) for path in inputs if path.startswith("3rd_party/")})
    # Record these exact source paths, do not assert that all compiled
    # objects survive archive extraction and linker garbage collection.
    flagged=[path for path in inputs if any(part.lower() in ("msinttypes","jsonchecker","json_checker")
                                            for part in path.split("/"))]
    inventory=[{"path":path,"sha256":digest(source/path)} for path in inputs]
    receipt={"schemaVersion":1,"kind":kind,"sourceRevision":revision,
             "librarySha256":digest(library),"reviewStatus":"UNAPPROVED",
             "scope":"compiler-inputs-not-final-link-inclusion",
             "compiledInputs":inventory,"thirdPartyGroups":groups,
             "additionalLicenseReviewPaths":flagged,"notices":notices}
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
    notices=value.get("notices",{})
    required=REQUIRED[kind]
    allowed={**required,**({"MNN_NOTICE":"NOTICE"} if kind=="mnn" else {})}
    if not required.keys()<=notices.keys() or not notices.keys()<=allowed.keys():
        raise ValueError("Incomplete native license evidence inventory")
    if {p.name for p in folder.iterdir()}!=set(notices)|{"receipt.json"}:
        raise ValueError("Unexpected native evidence files")
    for name,item in notices.items():
        path=folder/name
        if (item.get("sourcePath")!=allowed[name] or not path.is_file() or path.is_symlink() or
            path.stat().st_size!=item.get("sizeBytes") or digest(path)!=item.get("sha256")):
            raise ValueError("Native license evidence changed: "+name)
    return {"sourceRevision":value["sourceRevision"],"librarySha256":value["librarySha256"],
            "receiptSha256":digest(manifest),"compiledInputCount":len(value["compiledInputs"]),
            "scope":value["scope"],"thirdPartyGroups":value["thirdPartyGroups"],
            "additionalLicenseReviewPaths":value["additionalLicenseReviewPaths"],"notices":notices}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--kind",choices=REQUIRED,required=True)
    for flag in ("source","build","library","output"):
        p.add_argument("--"+flag,type=Path,required=True)
    a=p.parse_args()
    result=capture(a.kind,a.source,a.build,a.library,a.output)
    print(json.dumps(verify_evidence(a.kind,a.output,a.library,result["sourceRevision"]),indent=2))

if __name__=="__main__":main()
