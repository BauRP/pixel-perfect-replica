"""Prepare and verify only the isolated developer MNN candidate checkout.
The normal MNN build must continue to use unmodified upstream sources.
"""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

REVISION = "d407447ed56c4121a11ccbd266dc184ca1ead0c2"
HEADER = "source/backend/cpu/compute/CommonOptFunction.h"
IMPLEMENTATION = "source/backend/cpu/compute/CommonOptFunction.cpp"
EXPR_HEADER = "include/MNN/expr/NeuralNetWorkOp.hpp"
EXPR_IMPLEMENTATION = "express/NeuralNetWorkOp.cpp"
ORIGINALS = {
    HEADER: "1b5338b42048a05cf31207d4df4fa2a29c5e34fd",
    IMPLEMENTATION: "954f8f499038b9bbc47d6cb9fda5c0a6bb589822",
    EXPR_HEADER: "8932f9e392afd8fdd5176ead0230ed80f56f4a6a",
    EXPR_IMPLEMENTATION: "bbb018fd32243c33a1097a00d60fc3400adc4df6",
}
IMAGE_FIELDS = (
    "MNNRGBAToBGRA", "MNNNV21ToRGBA", "MNNNV21ToRGB", "MNNNV21ToBGRA",
    "MNNNV21ToBGR", "MNNC1ToFloatC1", "MNNC3ToFloatC3", "MNNC3ToFloatRGBA",
    "MNNsampleBilinearCommon", "MNNSamplerC4Nearest", "MNNSamplerC4Bilinear",
    "MNNSampleC4Bilinear", "MNNSampleBilinear",
)
ASSIGNED = tuple(name for name in IMAGE_FIELDS if name not in (
    "MNNsampleBilinearCommon", "MNNSampleC4Bilinear", "MNNSampleBilinear",
))


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError("Unexpected pinned source layout: " + old[:100])
    return text.replace(old, new, 1)


def transform(path, original):
    text = original.decode("utf-8")
    if path == HEADER:
        # Keep the internal dispatch table layout identical. An incomplete
        # Point type suffices for pointer declarations; no BSD body is needed.
        text = replace_once(text, "#include <MNN/Rect.h>\n",
                            "namespace MNN { namespace CV { struct Point; } }\n")
        for field in IMAGE_FIELDS:
            pattern = r"(\(\*" + re.escape(field) + r"\)\([^;]*\));"
            text, count = re.subn(pattern, r"\1 = nullptr;", text)
            if count != 1:
                raise ValueError("Unexpected image dispatch declaration: " + field)
    elif path == IMPLEMENTATION:
        text = replace_once(text, '#include "ImageProcessFunction.hpp"\n', "")
        for field in ASSIGNED:
            text = replace_once(text, f"    gCoreFunction->{field} = {field};\n", "")
    elif path == EXPR_HEADER:
        # Text-only callers do not expose the image construction API.
        text = replace_once(text, "#include <MNN/ImageProcess.hpp>\n", "")
        text = replace_once(text, "MNN_PUBLIC VARP _ImageProcess(VARP input, CV::ImageProcess::Config config, CV::Matrix matrix, int oh, int ow, int oc, int dtype, uint8_t padVal = 0);\n", "")
    elif path == EXPR_IMPLEMENTATION:
        # Remove only the original _ImageProcess factory, not any tensor,
        # math, or transformer operator. The surrounding source stays intact.
        start = text.find("VARP _ImageProcess(")
        end = text.find("\nVARP _Where(", start)
        if start < 0 or end < 0 or text.count("VARP _ImageProcess(") != 1:
            raise ValueError("Unexpected pinned image factory layout")
        original_factory = text[start:end]
        if not original_factory.rstrip().endswith("}") or "OpType_ImageProcess" not in original_factory:
            raise ValueError("Unexpected pinned image factory body")
        text = text[:start] + text[end:]
    else:
        raise ValueError("Unexpected candidate source path")
    return text.encode("utf-8")


def git(source, *args):
    return subprocess.check_output(["git", "-C", str(source), *args])


def verify_base(source):
    if git(source, "rev-parse", "HEAD").decode().strip() != REVISION:
        raise ValueError("Wrong pinned MNN source revision")


def expected_sources(source):
    verify_base(source)
    expected = {}
    for path, blob in ORIGINALS.items():
        if git(source, "rev-parse", "HEAD:" + path).decode().strip() != blob:
            raise ValueError("Unexpected original source blob: " + path)
        original = git(source, "show", "HEAD:" + path)
        expected[path] = (original, transform(path, original))
    return expected


def tracked_changes(source):
    return set(git(source, "diff", "--name-only", "-z", "HEAD").decode().split("\0")) - {""}


def prepare(source):
    expected = expected_sources(source)
    if tracked_changes(source):
        raise ValueError("Candidate requires clean disposable upstream checkout")
    # Verify all inputs before changing any file, preserving original notices.
    for path, (original, _) in expected.items():
        if (source / path).is_symlink() or (source / path).read_bytes() != original:
            raise ValueError("Unexpected candidate file: " + path)
    for path, (_, modified) in expected.items():
        (source / path).write_bytes(modified)
    return verify(source)


def verify(source):
    expected = expected_sources(source)
    if tracked_changes(source) != set(expected):
        raise ValueError("Unexpected modified upstream files in candidate")
    receipt = []
    for path, (original, modified) in expected.items():
        if (source / path).is_symlink() or (source / path).read_bytes() != modified:
            raise ValueError("Unexpected candidate modification: " + path)
        receipt.append({"path": path, "originalGitBlob": ORIGINALS[path],
                        "originalSha256": hashlib.sha256(original).hexdigest(),
                        "candidateSha256": hashlib.sha256(modified).hexdigest()})
    return receipt


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--source", type=Path, required=True)
    args = p.parse_args()
    print(json.dumps(prepare(args.source), indent=2))
