#!/usr/bin/env python3
"""Invoke MNN on actual Fermata atomic IDs, on developer/build host only."""
import argparse
import json
from pathlib import Path
import time
if __package__:
    from .prepare_fermata_mnn import read_json, verify_conversion_files
    from .fermata_decoder_evidence import collect_decoder_evidence, continue_saved_context, LONG_CASES, SEQUENCE_CASES, ENSEMBLE_CASES, DRUM_CASES
else:
    from prepare_fermata_mnn import read_json, verify_conversion_files
    from fermata_decoder_evidence import collect_decoder_evidence, continue_saved_context, LONG_CASES, SEQUENCE_CASES, ENSEMBLE_CASES, DRUM_CASES

HEADER = ("<BOS>", "<GENRE_popular>", "<ENSEMBLE_band>", "<TEMPO_130>",
          "<KEY_0:minor>", "<METER_4/4>", "<PLAN>", "<TRACK_30>",
          "<TRACK_29>", "<TRACK_33>", "<DRUM_TRACK>", "<PLAN_END>")

def select_diagnostic_bar_prefix(result, by_id, maximum=256):
    """Choose only a genuine BAR-aligned excerpt for the host experiment.

    A sampled stream can start in the middle of a note. Preserve the full
    original stream separately; do not treat an excerpt as a complete score
    or change the production parser. Never insert a BAR or invent note IDs.
    """
    if type(maximum) is not int or not 1 <= maximum <= 256:
        raise ValueError("Invalid diagnostic prefix limit")
    start = None
    prefix = []
    for index, identifier in enumerate(result):
        token = by_id[identifier]
        if token == "<EOS>":
            break
        if start is None:
            if token != "<BAR>":
                continue
            start = index
        prefix.append(identifier)
        if len(prefix) >= maximum:
            break
    if not prefix:
        raise ValueError("No real BAR prefix for continuation")
    return start, prefix

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model",type=Path)
    parser.add_argument("--output",type=Path,required=True)
    parser.add_argument("--collect-decoder-evidence",action="store_true")
    parser.add_argument("--continue-evidence",type=Path)
    parser.add_argument("--collect-long-evidence",action="store_true")
    parser.add_argument("--collect-sequence-evidence",action="store_true",
                        help="Only run new bounded full-context probes, not old smoke tests")
    parser.add_argument("--collect-ensemble-evidence",action="store_true",
                        help="Only run original multi-instrument and drum full-context probes")
    parser.add_argument("--collect-drum-evidence",action="store_true",
                        help="Only generate new full-context drum ensemble probes")
    args = parser.parse_args()
    model = args.model.resolve()
    vocab = verify_conversion_files(model,read_json(model.parent/"conversion.json"))
    ids = [vocab[t] for t in HEADER]
    by_id = {v:k for k,v in vocab.items()}
    for name in ("llm.mnn","llm.mnn.weight","llm_config.json","config.json","tokenizer.txt"):
        if not (model/name).is_file() or not (model/name).stat().st_size:
            raise ValueError("Converted weights missing: "+name)
    if json.loads((model/"config.json").read_text())["tokenizer_file"]!="tokenizer.txt":
        raise ValueError("MNN configuration does not use the original ID table")
    import MNN.llm as llm
    runtime = llm.create(str(model/"config.json"))
    if not runtime.set_config({"backend_type":"cpu","thread_num":2,"max_new_tokens":512,
        "sampler_type":"mixed","mixed_samplers":["penalty","topK","temperature"],
        "top_k":24,"temperature":0.7,"repetition_penalty":1.12,"frequency_penalty":0.0,
        "timeout_ms":110000,"reuse_kv":False}):
        raise RuntimeError("MNN refused numeric inference configuration")
    runtime.load()
    if args.collect_sequence_evidence or args.collect_ensemble_evidence or args.collect_drum_evidence:
        if (args.collect_decoder_evidence or args.continue_evidence or args.collect_long_evidence
                or sum((args.collect_sequence_evidence,args.collect_ensemble_evidence,args.collect_drum_evidence))!=1):
            parser.error("Full-context probes are separate diagnostic modes")
        receipts=collect_decoder_evidence(runtime,vocab,
                    DRUM_CASES if args.collect_drum_evidence else
                    ENSEMBLE_CASES if args.collect_ensemble_evidence else SEQUENCE_CASES)
        with args.output.open("x",encoding="utf-8") as stream:
            json.dump({"sequenceEvidence":receipts,"androidInferenceVerified":False,
                       "audioGenerated":False},stream,ensure_ascii=False,indent=2)
        return
    runtime.generate_init()
    start = time.monotonic()
    # MNN 3.6.1's public Python generate(ids) passes zero as max_new_tokens.
    # The pinned native binding accepts the second argument explicitly.
    result = list(runtime._c_obj.generate(ids,512))
    # MNN versions can return generated IDs only or the prompt plus output.
    if result[:len(ids)] == ids:
        result = result[len(ids):]
    if not result or len(result)>512 or any(type(i) is not int or i not in by_id for i in result):
        raise ValueError("No valid generated original IDs from real MNN inference")
    tokens = [by_id[i] for i in result]
    if not any(t not in HEADER and t not in ("<EOS>","<PAD>","<UNK>") for t in tokens):
        raise ValueError("MNN did not produce musical continuation tokens")
    # Fixed public-model developer prompt, never user audio or personal data.
    print("FERMATA_REAL_TOKEN_TRACE",json.dumps({"header":HEADER,"ids":result,"tokens":tokens},ensure_ascii=False,separators=(",",":")))
    # Extend a real prefix inside the context window. Do not guess the
    # separate CONTINUE instruction grammar or generate a substitute score.
    prefix_start,prefix=select_diagnostic_bar_prefix(result,by_id)
    # The omitted leading fragment stays in generatedTokenIds. This test
    # exercises inference on a real excerpt, NOT an accepted full score.
    print("FERMATA_PREFIX_START",prefix_start)
    prompt=ids+prefix
    runtime.generate_init()
    suffix=list(runtime._c_obj.generate(prompt,256))
    if suffix[:len(prompt)]==prompt:
        suffix=suffix[len(prompt):]
    if not suffix or len(suffix)>256 or any(type(i) is not int or i not in by_id for i in suffix):
        raise ValueError("Invalid real continuation IDs")
    suffix_tokens=[by_id[i] for i in suffix]
    if not any(t.startswith(("<PITCH_","<DRUM_NOTE_","<BAR>")) for t in suffix_tokens):
        raise ValueError("No musical continuation produced")
    print("FERMATA_PREFIX_EXTENSION",json.dumps({"prefixStart":prefix_start,"prefixIds":prefix,"suffixIds":suffix,
        "suffixTokens":suffix_tokens},ensure_ascii=False,separators=(",",":")))
    decoder_evidence = collect_decoder_evidence(runtime, vocab) if args.collect_decoder_evidence else []
    saved_extension = continue_saved_context(runtime, vocab, read_json(args.continue_evidence)) if args.continue_evidence else None
    long_evidence = collect_decoder_evidence(runtime, vocab, LONG_CASES) if args.collect_long_evidence else []
    args.output.write_text(json.dumps({"generatedTokenIds":result,
        "longDecoderEvidence":long_evidence,
        "savedContextExtension":saved_extension,
        "decoderEvidence":decoder_evidence,
        "continuationPrefixStart":prefix_start,
        "continuationPrefixIds":prefix,"continuationTokenIds":suffix,
        "generatedTokens":tokens,"elapsedSeconds":round(time.monotonic()-start,3),
        "androidInferenceVerified":False,"audioGenerated":False},ensure_ascii=False,indent=2),encoding="utf-8")
if __name__=="__main__":
    main()
