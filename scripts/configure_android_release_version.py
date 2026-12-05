#!/usr/bin/env python3
"""Set explicit version metadata in a freshly generated Android app module.

Do not guess the next Play Console version or change diagnostic defaults.
Only the reviewed release-format workflow invokes this configuration.
"""
import argparse
import os
from pathlib import Path
import re
import tempfile

MAX_VERSION_CODE = 2_100_000_000

def validate_version(code, name):
    if not isinstance(code, str) or not re.fullmatch(r"[1-9][0-9]{0,9}", code):
        raise ValueError("Provide an explicit positive Android version code")
    value = int(code)
    if value > MAX_VERSION_CODE:
        raise ValueError("Android version code exceeds Google Play limit")
    # A restricted literal form prevents Gradle/shell injection. Supports
    # ordinary versions and pre-release labels, without choosing one for users.
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,63}", name):
        raise ValueError("Provide a safe explicit Android version name")
    return value, name

def configure(path, code, name):
    value, label = validate_version(code, name)
    if path.is_symlink() or not path.is_file():
        raise ValueError("Expected generated Android app build.gradle")
    original = path.read_text(encoding="utf-8")
    # Capacitor's generated Groovy defaultConfig has exactly one literal
    # versionCode/versionName. Refuse a changed template or variant override.
    block = re.search(r"(?m)^([ \t]*)defaultConfig[ \t]*\{[ \t]*$", original)
    if not block:
        raise ValueError("Missing generated defaultConfig")
    close = re.search(r"(?m)^"+re.escape(block.group(1))+r"\}[ \t]*$", original[block.end():])
    if not close:
        raise ValueError("Missing generated defaultConfig end")
    end = block.end()+close.start()
    result = original
    for key, literal, replacement in (
        ("versionCode", r"[0-9]+", str(value)),
        ("versionName", r"""(?:"[^"\r\n]*"|'[^'\r\n]*')""", '"'+label+'"'),
    ):
        anchors = list(re.finditer(r"(?m)^[ \t]*"+key+r"\b[^\r\n]*", original))
        matches = list(re.finditer(r"(?m)^([ \t]*"+key+r"[ \t]+)("+literal+r")([ \t]*)$", original))
        if len(anchors)!=1 or len(matches)!=1 or not block.end()<=matches[0].start()<end:
            raise ValueError("Unexpected generated version declaration: "+key)
        match = matches[0]
        # Replace the exact complete line, not a global number or substring.
        result = result.replace(match.group(0),match.group(1)+replacement+match.group(3),1)
    if result == original:
        return
    # Never leave a partially modified Gradle file after an error.
    with tempfile.NamedTemporaryFile("w",encoding="utf-8",dir=path.parent,delete=False) as temp:
        try:
            temp.write(result)
            temp.flush()
            os.chmod(temp.name,path.stat().st_mode & 0o777)
            os.replace(temp.name,path)
        finally:
            if os.path.exists(temp.name):
                os.unlink(temp.name)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--version-code",required=True)
    p.add_argument("--version-name",required=True)
    p.add_argument("--gradle",type=Path)
    p.add_argument("--validate-only",action="store_true")
    args=p.parse_args()
    if args.validate_only == (args.gradle is not None):
        p.error("Choose --validate-only or --gradle")
    if args.validate_only:
        validate_version(args.version_code,args.version_name)
    else:
        configure(args.gradle,args.version_code,args.version_name)

if __name__=="__main__":
    main()
