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


LONG_CASES = (("slow-3-4-solo", probe_header("3/4", 60, (0,)), 3072),)
# New conditioning, not retiming or duplicating an existing sample.
SEQUENCE_CASES = tuple(
    (name, header, 4096-len(header))
    for name, header in (
        ("sequence-4-4-60", probe_header("4/4", 60, (0,))),
        ("sequence-3-4-45", probe_header("3/4", 45, (0,))),
    )
)


# These are new authentic model requests for the app's existing instruments,
# not transposed, copied or retimed piano samples.
ENSEMBLE_CASES = tuple(
    (name, header, 4096-len(header))
    for name, header in (
        ("ensemble-duo-3-4-60", ("<BOS>", "<GENRE_classical>", "<ENSEMBLE_duo>",
          "<TEMPO_60>", "<KEY_0:major>", "<METER_3/4>", "<PLAN>",
          "<TRACK_0>", "<TRACK_42>", "<PLAN_END>")),
        ("ensemble-band-4-4-60", ("<BOS>", "<GENRE_popular>", "<ENSEMBLE_band>",
          "<TEMPO_60>", "<KEY_0:major>", "<METER_4/4>", "<PLAN>",
          "<TRACK_0>", "<TRACK_33>", "<DRUM_TRACK>", "<PLAN_END>")),
    )
)


# Targeted new requests after the short run48 band. No post-generation
# tempo change or replay of its rejected 20-second result.
DRUM_CASES = tuple(
    (name, header, 4096-len(header))
    for name, header in (
        ("drum-band-4-4-45", ("<BOS>", "<GENRE_popular>", "<ENSEMBLE_band>",
          "<TEMPO_45>", "<KEY_0:major>", "<METER_4/4>", "<PLAN>",
          "<TRACK_0>", "<TRACK_33>", "<DRUM_TRACK>", "<PLAN_END>")),
        ("drum-jazz-4-4-50", ("<BOS>", "<GENRE_jazz>", "<ENSEMBLE_band>",
          "<TEMPO_50>", "<KEY_0:major>", "<METER_4/4>", "<PLAN>",
          "<TRACK_0>", "<TRACK_33>", "<DRUM_TRACK>", "<PLAN_END>")),
    )
)


def collect_decoder_evidence(runtime, vocab, cases=CASES):
    """Run each fixed prompt once and retain the whole real output.

    The native MNN binding uses an explicit maximum. The 4096 context limit
    includes the prompt. A missing vocabulary token is reported, not replaced.
    """
    by_id = {value: key for key, value in vocab.items()}
    if len(by_id) != len(vocab):
        raise ValueError("Original vocabulary contains duplicate IDs")
    evidence = []
    for name, header, budget in cases:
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

def continue_saved_context(runtime, vocab, trace):
    """Extend exactly the saved real 3/4 context from run 37, not a new score.

    All prefix IDs and strings must match the pinned vocabulary. Stop at EOS,
    an empty receipt, or the bounded context. Keep every returned ID even if
    its musical grammar is bad; the existing TS decoder is the acceptance gate.
    """
    header = list(CASES[1][1])
    if trace.get("name") != CASES[1][0] or trace.get("header") != header:
        raise ValueError("Saved continuation header mismatch")
    original = trace.get("ids")
    tokens = trace.get("tokens")
    by_id = {value: key for key, value in vocab.items()}
    if len(by_id) != len(vocab):
        raise ValueError("Original vocabulary contains duplicate IDs")
    if (not isinstance(original, list) or not original or not isinstance(tokens, list)
            or len(original) != len(tokens)
            or any(type(i) is not int or i not in by_id for i in original)
            or [by_id[i] for i in original] != tokens
            or tokens[0] != "<BAR>" or "<EOS>" in tokens
            or len(header) + len(original) >= 4096):
        raise ValueError("Invalid saved original open context")
    header_ids = [vocab[token] for token in header]
    combined = list(original)
    passes = []
    for _ in range(4):
        budget = min(1024, 4096 - len(header_ids) - len(combined))
        if budget < 1:
            break
        prompt = header_ids + combined
        if not runtime.set_config({"max_new_tokens": budget, "timeout_ms": 110000,
                                   "reuse_kv": False}):
            raise RuntimeError("MNN refused saved-context continuation")
        runtime.generate_init()
        raw = list(runtime._c_obj.generate(prompt, budget))
        echoed = raw[:len(prompt)] == prompt
        suffix = raw[len(prompt):] if echoed else raw
        if len(suffix) > budget or any(type(i) is not int or i not in by_id for i in suffix):
            raise ValueError("Invalid saved-context continuation IDs")
        suffix_tokens = [by_id[i] for i in suffix]
        passes.append({"previousCount": len(combined), "maxNewTokens": budget,
                       "promptEchoRemoved": echoed, "suffixIds": suffix,
                       "suffixTokens": suffix_tokens})
        combined.extend(suffix)
        # A natural EOS anywhere is terminal; tokens after EOS remain visible
        # so the strict decoder can reject them. Do not trim/repair the sample.
        if not suffix or "<EOS>" in suffix_tokens:
            break
        # For the pinned 90 BPM 3/4 header, 33 BAR markers cover at least
        # 64 seconds of closed bars. The actual TS score gate decides validity.
        if sum(by_id[i] == "<BAR>" for i in combined) >= 33:
            break
    receipt = {"header": header, "prefixCount": len(original),
               "ids": combined, "tokens": [by_id[i] for i in combined],
               "passes": passes, "decoderVerified": False, "audioGenerated": False}
    print("FERMATA_SAVED_CONTEXT_EXTENSION", json.dumps(receipt, ensure_ascii=False, separators=(",", ":")))
    return receipt
