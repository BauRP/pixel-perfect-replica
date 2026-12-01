"""Bounded developer-side probes of the pinned Fermata model, not playback.

Only original vocabulary IDs are accepted. Malformed musical output remains
visible as evidence; these probes do not certify a decoder or repair tokens.
"""
import json


def probe_header(meter, tempo, programs):
    return ("<BOS>", "<GENRE_classical>",
            "<ENSEMBLE_solo>" if len(programs) == 1 else "<ENSEMBLE_chamber>",
            f"<TEMPO_{tempo}>", "<KEY_0:major>", f"<METER_{meter}>", "<PLAN>",
            *(f"<TRACK_{p}>" for p in programs), "<PLAN_END>")


CASES = (
    ("long-4-4-solo", probe_header("4/4", 120, (0,)), 3072),
    ("3-4-solo", probe_header("3/4", 90, (0,)), 768),
    ("6-8-chamber", probe_header("6/8", 90, (40, 42)), 768),
)


def collect_decoder_evidence(runtime, vocab):
    """Run each fixed prompt once and retain the whole real output.

    The native MNN binding uses an explicit maximum. The 4096 context limit
    includes the prompt. A missing vocabulary token is reported, not replaced.
    """
    by_id = {value: key for key, value in vocab.items()}
    if len(by_id) != len(vocab):
        raise ValueError("Original vocabulary contains duplicate IDs")
    evidence = []
    for name, header, budget in CASES:
        if len(header) + budget > 4096:
            raise ValueError("Decoder evidence exceeds Fermata context")
        missing = [token for token in header if token not in vocab]
        if missing:
            receipt = {"case": name, "header": list(header),
                       "status": "missing-original-tokens", "missing": missing}
        else:
            prompt = [vocab[token] for token in header]
            if not runtime.set_config({"max_new_tokens": budget, "timeout_ms": 110000,
                                       "reuse_kv": False}):
                raise RuntimeError("MNN refused decoder evidence configuration")
            runtime.generate_init()
            raw = list(runtime._c_obj.generate(prompt, budget))
            echoed = raw[:len(prompt)] == prompt
            ids = raw[len(prompt):] if echoed else raw
            if len(ids) > budget or any(type(i) is not int or i not in by_id for i in ids):
                raise ValueError("Invalid original IDs in decoder evidence")
            tokens = [by_id[i] for i in ids]
            receipt = {"case": name, "header": list(header),
                       "status": "raw-output" if tokens else "empty-output",
                       "maxNewTokens": budget, "promptEchoRemoved": echoed,
                       "ids": ids, "tokens": tokens,
                       "startsWithBar": bool(tokens and tokens[0] == "<BAR>"),
                       "barCount": tokens.count("<BAR>"),
                       "endsWithEos": bool(tokens and tokens[-1] == "<EOS>"),
                       "velocityTokens": sorted({t for t in tokens if t.startswith("<VELOCITY_")}),
                       "decoderVerified": False, "audioGenerated": False}
        print("FERMATA_DECODER_EVIDENCE", json.dumps(receipt, ensure_ascii=False, separators=(",", ":")))
        evidence.append(receipt)
    return evidence
