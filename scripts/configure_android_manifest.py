#!/usr/bin/env python3
"""Configure the regenerated Capacitor manifest identically in all builds."""
import argparse
import os
from pathlib import Path
import tempfile
import xml.etree.ElementTree as ET

ANDROID="http://schemas.android.com/apk/res/android"
TOOLS="http://schemas.android.com/tools"
A="{"+ANDROID+"}"
T="{"+TOOLS+"}"
PACKAGE="kz.soundworld.ar"
PERMISSIONS=(
    "android.permission.RECORD_AUDIO",
    "android.permission.ACTIVITY_RECOGNITION",
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
    "android.permission.WAKE_LOCK",
)
SERVICES=("SoundWorldPlaybackService","SoundWorldClipPlaybackService")
MAIN_ACTIVITY_NAMES={".MainActivity","MainActivity",PACKAGE+".MainActivity"}

def configure(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError("Expected generated Android manifest file")
    original=path.read_text(encoding="utf-8")
    if r"\n" in original:
        raise ValueError("Android manifest contains escaped newline text")
    parser=ET.XMLParser(target=ET.TreeBuilder(insert_comments=True))
    root=ET.fromstring(original,parser=parser)
    apps=root.findall("application")
    if root.tag!="manifest" or len(apps)!=1:
        raise ValueError("Expected one Android application")
    app=apps[0]
    if app.get(A+"enabled","true")!="true":
        raise ValueError("Conflicting disabled Android application")
    if app.get(A+"process",PACKAGE)!=PACKAGE:
        raise ValueError("Conflicting Android application process")
    activities=[n for n in app.findall("activity") if n.get(A+"name") in MAIN_ACTIVITY_NAMES]
    if len(activities)>1 or any(n.get(A+"process",PACKAGE)!=PACKAGE or n.get(A+"enabled","true")!="true"
                                or n.get(A+"exported")!="true" for n in activities):
        raise ValueError("Conflicting Android MainActivity")
    for permission in PERMISSIONS:
        nodes=[n for n in root if n.tag in ("uses-permission","uses-permission-sdk-23") and n.get(A+"name")==permission]
        if len(nodes)>1:
            raise ValueError("Duplicate permission: "+permission)
        if nodes:
            n=nodes[0]
            if (n.tag!="uses-permission" or n.get(A+"maxSdkVersion") is not None
                    or n.get(T+"node") is not None or n.get(T+"remove") is not None
                    or n.get(T+"replace") is not None):
                raise ValueError("Conflicting permission declaration: "+permission)
        else:
            root.insert(list(root).index(app),ET.Element("uses-permission",{A+"name":permission}))
    for service in SERVICES:
        names={"."+service,PACKAGE+"."+service,service}
        nodes=[n for n in app.findall("service") if n.get(A+"name") in names]
        if len(nodes)>1:
            raise ValueError("Duplicate playback service: "+service)
        if nodes:
            n=nodes[0]
            if (n.get(A+"exported")!="false" or n.get(A+"foregroundServiceType")!="mediaPlayback"
                    or n.get(A+"enabled","true")!="true"
                    or n.get(A+"process",PACKAGE)!=PACKAGE
                    or n.get(A+"isolatedProcess","false")!="false"
                    or n.get(A+"externalService","false")!="false"
                    or n.get(T+"node") is not None
                    or n.get(T+"remove") is not None or n.get(T+"replace") is not None
                    or n.find("intent-filter") is not None):
                raise ValueError("Conflicting private playback service: "+service)
        else:
            ET.SubElement(app,"service",{A+"name":"."+service,A+"exported":"false",
                                        A+"foregroundServiceType":"mediaPlayback"})
    # Preserve existing attributes, unrelated components and comments; never
    # grant extra permissions or add auto-start receivers.
    ET.register_namespace("android",ANDROID)
    ET.register_namespace("tools",TOOLS)
    ET.indent(root,space="    ")
    data=ET.tostring(root,encoding="utf-8",xml_declaration=True)
    ET.fromstring(data)
    fd,temp=tempfile.mkstemp(prefix=".soundworld-manifest-",dir=path.parent)
    try:
        with os.fdopen(fd,"wb") as stream:
            stream.write(data)
        os.chmod(temp,path.stat().st_mode & 0o777)
        os.replace(temp,path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest",type=Path)
    args=parser.parse_args()
    configure(args.manifest)
