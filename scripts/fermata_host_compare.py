"""Compare actual deterministic host generation receipts; never approve release."""
import argparse
import hashlib
import json
from pathlib import Path

from scripts.prepare_fermata_mnn import read_json, verify_conversion_files


def prompts(model, fixture, output):
    manifest = read_json(model.parent / "conversion.json")
    vocab = verify_conversion_files(model, manifest)
    if manifest.get("mnnRevision") != "d407447ed56c4121a11ccbd266dc184ca1ead0c2":
        raise ValueError("Unexpected MNN conversion revision")
    cases = read_json(fixture)["sequenceEvidence"]
    if len(cases) < 2:
        raise ValueError("Missing real saved original contexts")
    rows = []
    for sample in cases[:2]:
        header, tokens, ids = sample["header"], sample["tokens"], sample["ids"]
        if len(tokens) != len(ids) or len(ids) < 64 or any(vocab.get(t) != i for t, i in zip(tokens, ids)):
            raise ValueError("Saved original context does not match pinned vocabulary")
        if tokens[0] != "<BAR>" or "<EOS>" in tokens[:64]:
            raise ValueError("Invalid saved continuation prefix")
        head = [vocab[t] for t in header]
        rows.extend((head, head + ids[:64]))
    with output.open("x", encoding="utf-8") as stream:
        for row in rows:
            stream.write(" ".join(map(str, row)) + "\n")


def receipt(path):
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        ids = [int(value) for value in line.split()]
        if not 1 <= len(ids) <= 48 or any(not 0 <= i < 9507 for i in ids):
            raise ValueError("Invalid actual inference output")
        rows.append(ids)
    if len(rows) != 4 or sum(map(len, rows)) < 64:
        raise ValueError("Insufficient real model output for comparison")
    return rows


def compare(baseline, candidate, prompt_file):
    base, changed = receipt(baseline), receipt(candidate)
    if base != changed:
        mismatch = [i + 1 for i, (a, b) in enumerate(zip(base, changed)) if a != b]
        raise ValueError("Actual greedy output changed in probe(s): " + str(mismatch))
    return {"scope": "host-only-greedy-original-id-comparison",
            "promptSha256": hashlib.sha256(prompt_file.read_bytes()).hexdigest(),
            "outputSha256": hashlib.sha256(baseline.read_bytes()).hexdigest(),
            "candidateOutputSha256": hashlib.sha256(candidate.read_bytes()).hexdigest(),
            "cases": len(base), "generatedIds": sum(map(len, base)),
            "exactTokenMatch": True, "androidInferenceVerified": False,
            "productionApproved": False, "licenseApproved": False}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    subs = p.add_subparsers(dest="mode", required=True)
    prepare = subs.add_parser("prompts")
    for name in ("model", "fixture", "output"):
        prepare.add_argument(name, type=Path)
    match = subs.add_parser("compare")
    for name in ("baseline", "candidate", "prompts"):
        match.add_argument(name, type=Path)
    args = p.parse_args()
    if args.mode == "prompts":
        prompts(args.model, args.fixture, args.output)
    else:
        print(json.dumps(compare(args.baseline, args.candidate, args.prompts), indent=2))


if __name__ == "__main__":
    main()
