"""Read the actual AAPT2 protobuf root manifest for release identity.

Schema: https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/tools/aapt2/Resources.proto
No generated protobuf dependency is needed; only the root attributes used by
this release contract are interpreted. References and ambiguous fields fail.
"""
import zipfile

ANDROID = "http://schemas.android.com/apk/res/android"
PACKAGE = "kz.soundworld.ar"
MAX_MANIFEST = 4 * 1024 * 1024


def varint(data, pos):
    value = 0
    for shift in range(0, 70, 7):
        if pos >= len(data):
            raise ValueError("Truncated AAB manifest varint")
        byte = data[pos]
        pos += 1
        if shift == 63 and byte > 1:
            raise ValueError("Oversized AAB manifest varint")
        value |= (byte & 127) << shift
        if byte < 128:
            return value, pos
    raise ValueError("Oversized AAB manifest varint")


def fields(data):
    pos = 0
    while pos < len(data):
        tag, pos = varint(data, pos)
        number, wire = tag >> 3, tag & 7
        if not 0 < number < (1 << 29):
            raise ValueError("Invalid AAB manifest field")
        if wire == 0:
            value, pos = varint(data, pos)
        elif wire in (1, 2, 5):
            size, pos = varint(data, pos) if wire == 2 else (8 if wire == 1 else 4, pos)
            if size > len(data) - pos:
                raise ValueError("Truncated AAB manifest field")
            value = data[pos:pos + size]
            pos += size
        else:
            raise ValueError("Unsupported AAB manifest wire type")
        yield number, wire, value


def one(items, number, wire, required=False):
    matches = [(w, v) for n, w, v in items if n == number]
    if len(matches) > 1 or (matches and matches[0][0] != wire) or (required and not matches):
        raise ValueError("Missing or ambiguous AAB manifest field")
    return matches[0][1] if matches else None


def string(items, number):
    value = one(items, number, 2)
    return value.decode("utf-8") if value is not None else ""


def typed_attribute(items, integer):
    raw = string(items, 3)
    compiled = one(items, 6, 2)
    if compiled is None:
        if integer or not raw or raw.startswith(("@", "?")):
            raise ValueError("Expected literal compiled AAB manifest attribute")
        return raw
    item = list(fields(compiled))
    variants = [(n, w, v) for n, w, v in item if 1 <= n <= 7]
    if len(variants) != 1 or variants[0][1] != 2:
        raise ValueError("Ambiguous AAB manifest typed value")
    kind, _, value = variants[0]
    if integer:
        if kind != 7:
            raise ValueError("Expected compiled AAB manifest integer")
        primitive = list(fields(value))
        if len(primitive) != 1 or primitive[0][0:2] != (6, 0):
            raise ValueError("Expected decimal AAB manifest integer")
        result = primitive[0][2]
        if raw and raw != str(result):
            raise ValueError("Conflicting raw and compiled AAB manifest integer")
        return result
    if kind not in (2, 3):
        raise ValueError("Expected compiled AAB manifest string")
    result = string(list(fields(value)), 1)
    if not result or (raw and raw != result):
        raise ValueError("Conflicting raw and compiled AAB manifest string")
    return result


def verify_version(data, expected):
    if not 0 < len(data) <= MAX_MANIFEST:
        raise ValueError("Invalid AAB manifest size")
    root = list(fields(data))
    element = one(root, 1, 2, required=True)
    if any(n == 2 for n, _, _ in root):
        raise ValueError("Unexpected AAB manifest text root")
    root = list(fields(element))
    if string(root, 3) != "manifest" or string(root, 2):
        raise ValueError("Expected AAB manifest root")
    attrs = {}
    for number, wire, value in root:
        if number != 4:
            continue
        if wire != 2:
            raise ValueError("Invalid AAB manifest attribute")
        item = list(fields(value))
        key = (string(item, 1), string(item, 2))
        if not key[1] or key in attrs:
            raise ValueError("Duplicate or missing AAB manifest attribute name")
        attrs[key] = item
    def attr(ns, name, integer=False):
        item = attrs.get((ns, name))
        return typed_attribute(item, integer) if item is not None else None
    if attr("", "package") != PACKAGE:
        raise ValueError("Unexpected AAB package")
    code = attr(ANDROID, "versionCode", True)
    name = attr(ANDROID, "versionName")
    major = attr(ANDROID, "versionCodeMajor", True)
    if (code, name) != expected or major not in (None, 0):
        raise ValueError("Incorrect compiled AAB release version")
    return code, name


def verify_aab_version(path, expected):
    with zipfile.ZipFile(path) as bundle:
        entries = [e for e in bundle.infolist() if e.filename == "base/manifest/AndroidManifest.xml"]
        if len(entries) != 1 or not 0 < entries[0].file_size <= MAX_MANIFEST:
            raise ValueError("Invalid AAB manifest entry")
        return verify_version(bundle.read(entries[0]), expected)
