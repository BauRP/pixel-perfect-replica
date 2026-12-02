#!/usr/bin/env python3
"""Observe note-on velocities in original author MIDI demos, never ship them.

The public model card says these samples were decoded by its pipeline.
No paired tokens are available. A histogram can disprove a proposed
velocity alphabet; even an exact match cannot prove bin-to-value mapping
or rule out postprocessing. This report cannot authorize production.
"""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import struct
from scripts.prepare_fermata_mnn import MODEL, REVISION

SAMPLES=("samples/promo_rock.mid","samples/promo_piano_concerto.mid")
MAX_BYTES=4*1024*1024
DIAGNOSTIC_VALUES=tuple(4+8*i for i in range(16))

def vlq(data,pos):
    result=0
    for _ in range(4):
        if pos>=len(data):
            raise ValueError("Truncated MIDI variable length quantity")
        byte=data[pos];pos+=1
        result=(result<<7)|(byte&127)
        if byte<128:
            return result,pos
    raise ValueError("Oversized MIDI variable length quantity")

def scan_track(data,counts):
    pos=0
    running=None
    while pos<len(data):
        _,pos=vlq(data,pos)
        if pos>=len(data):
            raise ValueError("Truncated MIDI event")
        status=data[pos]
        if status<128:
            if running is None:
                raise ValueError("Missing MIDI running status")
            status=running
        else:
            pos+=1
        if 0x80<=status<=0xef:
            running=status
            kind=status&0xf0
            n=1 if kind in (0xc0,0xd0) else 2
            payload=data[pos:pos+n]
            if len(payload)!=n or any(b>=128 for b in payload):
                raise ValueError("Invalid MIDI channel event data")
            pos+=n
            if kind==0x90 and payload[1]>0:
                counts["drums" if status&15==9 else "melodic"][payload[1]]+=1
            continue
        running=None
        if status==0xff:
            if pos>=len(data):
                raise ValueError("Truncated MIDI meta event")
            meta=data[pos];pos+=1
            size,pos=vlq(data,pos)
            if pos+size>len(data):
                raise ValueError("Truncated MIDI meta payload")
            pos+=size
            if meta==0x2f:
                if size!=0 or pos!=len(data):
                    raise ValueError("Invalid MIDI end of track")
                return
        elif status in (0xf0,0xf7):
            size,pos=vlq(data,pos)
            if pos+size>len(data):
                raise ValueError("Truncated MIDI sysex")
            pos+=size
        else:
            raise ValueError("Unsupported MIDI event status")
    raise ValueError("Missing MIDI end of track")

def velocity_histogram(data):
    if not 14<=len(data)<=MAX_BYTES or data[:4]!=b"MThd":
        raise ValueError("Invalid MIDI header or size")
    header_len,fmt,tracks,division=struct.unpack_from(">IHHH",data,4)
    if (header_len!=6 or fmt not in (0,1) or not 1<=tracks<=256
            or (fmt==0 and tracks!=1) or not 0<division<0x8000):
        raise ValueError("Unsupported MIDI header")
    counts={"melodic":Counter(),"drums":Counter()}
    pos=14
    for _ in range(tracks):
        if pos+8>len(data) or data[pos:pos+4]!=b"MTrk":
            raise ValueError("Missing MIDI track")
        size=struct.unpack_from(">I",data,pos+4)[0]
        pos+=8
        if pos+size>len(data):
            raise ValueError("Truncated MIDI track")
        scan_track(data[pos:pos+size],counts)
        pos+=size
    if pos!=len(data) or not any(counts.values()):
        raise ValueError("Invalid MIDI tail or no sounding note-on")
    return {"format":fmt,"ticksPerQuarter":division,"tracks":tracks,
            **{kind:dict(sorted(counter.items())) for kind,counter in counts.items()}}

def describe_samples(samples):
    observed=set()
    result=[]
    if tuple(samples)!=SAMPLES:
        raise ValueError("Unexpected original MIDI sample inventory")
    for name,data in samples.items():
        hist=velocity_histogram(data)
        observed.update(hist["melodic"])
        observed.update(hist["drums"])
        result.append({"path":name,"sha256":hashlib.sha256(data).hexdigest(),
                       "sizeBytes":len(data),**hist})
    return {"model":MODEL,"revision":REVISION,"scope":"author-midi-note-on-values-not-paired-token-proof",
            "samples":result,"observedVelocityValues":sorted(observed),
            "diagnosticValues":list(DIAGNOSTIC_VALUES),
            "outsideDiagnosticAlphabet":sorted(observed-set(DIAGNOSTIC_VALUES)),
            "diagnosticValuesNotObserved":sorted(set(DIAGNOSTIC_VALUES)-observed),
            "binMappingVerified":False,"productionApproved":False}

def fetch_samples():
    # Public developer-side source only. Verify exact revision and the
    # upstream file identity, not a guessed local or latest sample.
    from huggingface_hub import HfApi,hf_hub_download
    info=HfApi().model_info(MODEL,revision=REVISION,files_metadata=True)
    if info.sha!=REVISION:
        raise ValueError("Original model revision changed")
    entries={item.rfilename:item for item in info.siblings}
    samples={}
    for name in SAMPLES:
        entry=entries.get(name)
        if entry is None or not isinstance(entry.size,int) or not 0<entry.size<=MAX_BYTES:
            raise ValueError("Missing or oversized original MIDI sample: "+name)
        data=Path(hf_hub_download(MODEL,name,revision=REVISION)).read_bytes()
        if len(data)!=entry.size:
            raise ValueError("Original MIDI sample size changed")
        if entry.lfs is not None:
            expected=entry.lfs.sha256
            actual=hashlib.sha256(data).hexdigest()
        else:
            expected=entry.blob_id
            actual=hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()
        if not expected or actual!=expected:
            raise ValueError("Original MIDI sample digest changed: "+name)
        samples[name]=data
    return samples

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output",type=Path,required=True)
    args=parser.parse_args()
    result=describe_samples(fetch_samples())
    args.output.write_text(json.dumps(result,indent=2,sort_keys=True)+"\n",encoding="utf-8")
    print(json.dumps(result,sort_keys=True))

if __name__=="__main__":
    main()
