#!/usr/bin/env python3
"""Require the actual compiled APK's private services and Android permissions.

Read Android binary XML attributes, not just the presence of strings in its
pool. The existing APK/music integrity verifier remains independently mandatory.
"""
import argparse
import struct
import zipfile
from pathlib import Path
from scripts.configure_android_manifest import ANDROID, PACKAGE, PERMISSIONS, SERVICES
from scripts.configure_android_release_version import validate_version

NONE=0xffffffff
STRING=3
INTEGER=0x10
HEX=0x11
BOOLEAN=0x12

def require(ok,message):
    if not ok:
        raise ValueError(message)

def u16(data,pos):
    return struct.unpack_from("<H",data,pos)[0]

def u32(data,pos):
    return struct.unpack_from("<I",data,pos)[0]

def read_pool(chunk,header):
    require(header>=28,"Malformed binary XML string pool")
    count,styles,flags,start,style_start=struct.unpack_from("<IIIII",chunk,8)
    limit=style_start or len(chunk)
    require(count<=65536 and header+4*(count+styles)<=start<=limit<=len(chunk),
            "Invalid binary XML string pool bounds")
    def length(pos,utf8):
        width=1 if utf8 else 2
        require(pos+width<=limit,"Truncated binary XML string length")
        value=chunk[pos] if utf8 else u16(chunk,pos)
        pos+=width
        flag=128 if utf8 else 32768
        if value&flag:
            require(pos+width<=limit,"Truncated binary XML string length")
            value=((value&(flag-1))<<(7 if utf8 else 16))|(chunk[pos] if utf8 else u16(chunk,pos))
            pos+=width
        return value,pos
    strings=[]
    for i in range(count):
        p=start+u32(chunk,header+i*4)
        utf8=bool(flags&256)
        n,p=length(p,utf8)
        if utf8:
            n,p=length(p,True)
        size=n if utf8 else 2*n
        terminator=b"\0" if utf8 else b"\0\0"
        require(p+size+len(terminator)<=limit and chunk[p+size:p+size+len(terminator)]==terminator,
                "Truncated binary XML string")
        strings.append(chunk[p:p+size].decode("utf-8" if utf8 else "utf-16le"))
    return strings

def parse_elements(data):
    require(8<=len(data)<=4*1024*1024,"Invalid compiled manifest size")
    typ,head,size=struct.unpack_from("<HHI",data,0)
    require(typ==3 and head==8 and size==len(data),"Invalid compiled manifest header")
    strings=None
    stack=[]
    nodes=[]
    pos=8
    def string(index):
        if index==NONE:return None
        require(strings is not None and index<len(strings),"Invalid binary XML string index")
        return strings[index]
    while pos<len(data):
        require(pos+8<=len(data),"Truncated binary XML chunk")
        typ,header,size=struct.unpack_from("<HHI",data,pos)
        require(8<=header<=size and pos+size<=len(data),"Invalid binary XML chunk")
        chunk=data[pos:pos+size]
        if typ==1:
            require(strings is None,"Duplicate binary XML string pool")
            strings=read_pool(chunk,header)
        elif typ==0x102:
            require(strings is not None and header>=16 and header+20<=size,"Malformed binary XML element")
            ns,tag,attr_start,attr_size,count=struct.unpack_from("<IIHHH",chunk,header)
            name=string(tag)
            require(name is not None and attr_start>=20 and attr_size>=20 and header+attr_start+attr_size*count<=size,
                    "Invalid binary XML attributes")
            attrs={}
            for i in range(count):
                p=header+attr_start+i*attr_size
                namespace,key,raw,value_size,zero,kind,value=struct.unpack_from("<IIIHBBI",chunk,p)
                require(value_size==8 and zero==0,"Malformed typed Android attribute")
                attr=(string(namespace),string(key))
                require(attr not in attrs,"Duplicate compiled Android attribute")
                attrs[attr]=(kind,string(value) if kind==STRING else value)
            node={"name":name,"namespace":string(ns),"attrs":attrs,"parent":stack[-1] if stack else None}
            nodes.append(node)
            stack.append(len(nodes)-1)
        elif typ==0x103:
            require(header>=16 and header+8<=size and stack,"Unexpected binary XML end element")
            ns,tag=struct.unpack_from("<II",chunk,header)
            node=nodes[stack.pop()]
            require(node["name"]==string(tag) and node["namespace"]==string(ns),"Unbalanced binary XML element")
        pos+=size
    require(not stack and strings is not None,"Incomplete binary XML")
    return nodes

def verify_manifest(data,expected_version=None):
    nodes=parse_elements(data)
    roots=[i for i,n in enumerate(nodes) if n["parent"] is None]
    require(len(roots)==1 and nodes[roots[0]]["name"]=="manifest" and nodes[roots[0]]["namespace"] is None,"Expected single compiled manifest")
    root=roots[0]
    require(nodes[root]["attrs"].get((None,"package"))==(STRING,PACKAGE),"Unexpected compiled package")
    if expected_version is not None:
        code,name=expected_version
        attrs=nodes[root]["attrs"]
        require(attrs.get((ANDROID,"versionCode"))==(INTEGER,code),"Incorrect compiled Android version code")
        require(attrs.get((ANDROID,"versionName"))==(STRING,name),"Incorrect compiled Android version name")
        require(attrs.get((ANDROID,"versionCodeMajor")) in (None,(INTEGER,0)),"Unexpected compiled Android major version code")
    def children(parent,name):
        return [(i,n) for i,n in enumerate(nodes) if n["parent"]==parent and n["name"]==name and n["namespace"] is None]
    apps=children(root,"application")
    require(len(apps)==1,"Expected single compiled application")
    app,app_node=apps[0]
    def attr(node,name):
        return node["attrs"].get((ANDROID,name))
    # The application-level flag overrides an individually enabled service.
    enabled=attr(app_node,"enabled")
    require(enabled is None or enabled in ((BOOLEAN,0xffffffff),(BOOLEAN,1)),"Disabled or invalid compiled application")
    # The real Capacitor activity must share the private services\' process.
    activities=[n for _,n in children(app,"activity") if attr(n,"name") in
                {(STRING,"MainActivity"),(STRING,".MainActivity"),(STRING,PACKAGE+".MainActivity")}]
    require(len(activities)==1,"Missing or duplicate compiled MainActivity")
    activity=activities[0]
    require(attr(activity,"process") in (None,(STRING,PACKAGE)), "MainActivity must use application process")
    require(attr(activity,"enabled") in (None,(BOOLEAN,1),(BOOLEAN,0xffffffff)), "Disabled compiled MainActivity")
    require(attr(activity,"exported")== (BOOLEAN,0xffffffff) or attr(activity,"exported")== (BOOLEAN,1),
            "MainActivity must be exported")
    sdk=children(root,"uses-sdk")
    require(len(sdk)==1,"Expected single compiled uses-sdk")
    sdk_node=sdk[0][1]
    require(attr(sdk_node,"minSdkVersion")==(INTEGER,31) and
            attr(sdk_node,"targetSdkVersion")==(INTEGER,36),
            "Incorrect compiled Android SDK range")
    require(attr(sdk_node,"maxSdkVersion") is None,"Unexpected compiled Android maximum SDK")
    for permission in PERMISSIONS:
        matches=[n for _,n in children(root,"uses-permission")+children(root,"uses-permission-sdk-23")
                 if attr(n,"name")== (STRING,permission)]
        require(len(matches)==1 and matches[0]["name"]=="uses-permission" and attr(matches[0],"maxSdkVersion") is None,
                "Missing, duplicate or restricted compiled permission: "+permission)
    for service in SERVICES:
        names={service,"."+service,PACKAGE+"."+service}
        matches=[(i,n) for i,n in children(app,"service")
                 if attr(n,"name") in {(STRING,name) for name in names}]
        require(len(matches)==1,"Missing or duplicate compiled playback service: "+service)
        index,node=matches[0]
        require(attr(node,"exported")== (BOOLEAN,0),"Compiled playback service must be private: "+service)
        require(attr(node,"foregroundServiceType") in ((INTEGER,2),(HEX,2)),
                "Compiled playback service type must be mediaPlayback: "+service)
        enabled=attr(node,"enabled")
        require(enabled is None or enabled in ((BOOLEAN,0xffffffff),(BOOLEAN,1)),
                "Disabled or invalid compiled playback service: "+service)
        # The JS bridge and service share process-local session ownership.
        require(attr(app_node,"process") in (None,(STRING,PACKAGE)) and
                attr(node,"process") in (None,(STRING,PACKAGE)),
                "Playback service must use application process: "+service)
        for flag in ("isolatedProcess","externalService"):
            require(attr(node,flag) in (None,(BOOLEAN,0)),
                    "Unexpected playback service "+flag+": "+service)
        require(not children(index,"intent-filter"),"Unexpected playback service intent filter: "+service)
    return True

def verify_apk(path,expected_version=None):
    with zipfile.ZipFile(path) as apk:
        entries=[i for i in apk.infolist() if i.filename=="AndroidManifest.xml"]
        require(len(entries)==1 and 0<entries[0].file_size<=4*1024*1024,"Invalid APK manifest entry")
        verify_manifest(apk.read(entries[0]),expected_version)
    print("Verified actual compiled private media services and required Android permissions")

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("apk",type=Path)
    p.add_argument("--version-code")
    p.add_argument("--version-name")
    args=p.parse_args()
    expected=None
    if args.version_code is not None or args.version_name is not None:
        expected=validate_version(args.version_code,args.version_name)
    verify_apk(args.apk,expected)
