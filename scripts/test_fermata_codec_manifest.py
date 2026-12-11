import unittest
import json
import tempfile
from pathlib import Path
from unittest.mock import patch
from scripts import prepare_fermata_mnn as exporter

from scripts.prepare_fermata_mnn import (
    VOCAB_SIZE, BPE_MERGE_COUNT, BASE_TOKEN_COUNT, BOUNDARY_TOKEN_COUNT,
    build_codec_manifest,
)


def fixture():
    base = ["<PAD>", "<MASK>", "<INFILL>", "<CONTINUE>", "<BOS>", "<EOS>",
            "<BAR>", "<DRUM_TRACK>", "<PLAN>", "<PLAN_END>", "<TRACK_0>"]
    base += [f"<BASE_{i}>" for i in range(BASE_TOKEN_COUNT-len(base))]
    symbols = [f"<BPE_{i}>" for i in range(BPE_MERGE_COUNT)]
    extras = [f"<EXTRA_{i}>" for i in range(VOCAB_SIZE-len(base)-len(symbols))]
    tokens = base + symbols + extras
    vocab = {token: index for index, token in enumerate(tokens)}
    bpe = {
        "merges": [["a", "b"] for _ in range(BPE_MERGE_COUNT)],
        "symbols": symbols,
        "base_tokens": base,
        "boundary_tokens": base[:BOUNDARY_TOKEN_COUNT],
        "rust_tokens": {symbol: chr(0xE000 + (index % 0x1900)) for index, symbol in enumerate(symbols)},
    }
    return vocab, bpe


class FermataCodecManifestTests(unittest.TestCase):
    def test_preserves_atomic_training_ids_and_known_model_limitations(self):
        vocab, bpe = fixture()
        manifest = build_codec_manifest(vocab, bpe)
        self.assertEqual(manifest["vocabularySize"], 9507)
        self.assertEqual(manifest["ticksPerQuarter"], 24)
        self.assertEqual(manifest["tokenizationForCheckpoint"], "atomic")
        self.assertFalse(manifest["bpeMergesAppliedDuringTraining"])
        self.assertEqual(manifest["bpeMetadata"]["mergeCount"], 7348)
        self.assertEqual(manifest["knownCheckpointIssues"]["drumPitchOffset"], -1)
        self.assertFalse(manifest["knownCheckpointIssues"]["drumPitchCorrectionApplied"])
        self.assertEqual(manifest["decoderStatus"], "not-implemented")
        self.assertEqual(len(manifest["tokensById"]), VOCAB_SIZE)
        self.assertEqual(manifest["tokensById"][0], "<PAD>")

    def test_rejects_changed_bpe_sizes_and_missing_symbols(self):
        vocab, bpe = fixture()
        vocab.pop(next(reversed(vocab)))
        with self.assertRaisesRegex(ValueError, "complete ID mapping"):
            build_codec_manifest(vocab, bpe)
        vocab, bpe = fixture()
        old_symbol = bpe["symbols"][0]
        missing_symbol = "<NOT_IN_VOCAB>"
        bpe["symbols"][0] = missing_symbol
        # Keep the Rust map consistent so this reaches the vocabulary check.
        bpe["rust_tokens"][missing_symbol] = bpe["rust_tokens"].pop(old_symbol)
        with self.assertRaisesRegex(ValueError, "missing from original"):
            build_codec_manifest(vocab, bpe)

    def test_rejects_noncontiguous_original_ids(self):
        vocab, bpe = fixture()
        vocab[next(reversed(vocab))] = VOCAB_SIZE
        with self.assertRaisesRegex(ValueError, "complete ID mapping"):
            build_codec_manifest(vocab, bpe)

    def test_rejects_inconsistent_rust_symbol_map(self):
        vocab, bpe = fixture()
        symbol = bpe["symbols"][0]
        bpe["rust_tokens"]["<WRONG_RUST_SYMBOL>"] = bpe["rust_tokens"].pop(symbol)
        with self.assertRaisesRegex(ValueError, "Rust symbol map mismatch"):
            build_codec_manifest(vocab, bpe)

    def test_writes_codec_before_validation_and_rejects_altered_cached_export(self):
        vocab,bpe=fixture()
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            mnn=root/"mnn"
            mnn.mkdir()
            original_bpe=root/"bpe.json"
            original_bpe.write_text(json.dumps(bpe),encoding="utf-8")
            original_vocab=root/"vocab.json"
            original_vocab.write_text(json.dumps(vocab,indent=2),encoding="utf-8")
            with patch.object(exporter,"ORIGINAL_BPE_SHA256",exporter.sha256(original_bpe)), \
                 patch.object(exporter,"ORIGINAL_VOCAB_SHA256",exporter.sha256(original_vocab)):
                codec=build_codec_manifest(vocab,bpe)
                for name in exporter.CONVERSION_REQUIRED_FILES:
                    if not name.startswith("tokenizer/"):
                        (mnn/name).write_bytes(b"fixture")
                inventory=exporter.finish_conversion_files(mnn,vocab,original_bpe,codec,original_vocab)
                self.assertEqual((mnn/"tokenizer/vocab.json").read_bytes(),original_vocab.read_bytes())
                manifest={"model":exporter.MODEL,"revision":exporter.REVISION,"quantBits":8,
                          "sourceVocabSha256":exporter.ORIGINAL_VOCAB_SHA256,
                          "sourceBpeSha256":exporter.ORIGINAL_BPE_SHA256,
                          "codecManifestSha256":exporter.sha256(mnn/"tokenizer/codec.json"),
                          "files":inventory}
                self.assertEqual(exporter.verify_conversion_files(mnn,manifest),vocab)
                copied=mnn/"tokenizer/vocab.json"
                copied.write_text(json.dumps(vocab),encoding="utf-8")
                manifest["files"]["tokenizer/vocab.json"]={"sha256":exporter.sha256(copied),"sizeBytes":copied.stat().st_size}
                with self.assertRaisesRegex(ValueError,"Original codec integrity mismatch"):
                    exporter.verify_conversion_files(mnn,manifest)
                inventory=exporter.finish_conversion_files(mnn,vocab,original_bpe,codec,original_vocab)
                manifest["files"]=inventory
                (mnn/"llm.mnn.weight").write_bytes(b"changed")
                with self.assertRaisesRegex(ValueError,"integrity mismatch"):
                    exporter.verify_conversion_files(mnn,manifest)
                (mnn/"llm.mnn").unlink()
                with self.assertRaisesRegex(ValueError,"Missing MNN conversion output"):
                    exporter.finish_conversion_files(mnn,vocab,original_bpe,codec,original_vocab)

    def test_rejects_wrong_merge_and_rust_symbol_counts(self):
        vocab, bpe = fixture()
        bpe["merges"].pop()
        with self.assertRaisesRegex(ValueError, "metadata shape"):
            build_codec_manifest(vocab, bpe)
        vocab, bpe = fixture()
        bpe["rust_tokens"].pop(next(iter(bpe["rust_tokens"])))
        with self.assertRaisesRegex(ValueError, "metadata shape"):
            build_codec_manifest(vocab, bpe)



class CompatibleReviewInputTests(unittest.TestCase):
    def test_review_input_is_exact_and_does_not_approve_or_write_codec(self):
        import hashlib
        import json
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from unittest.mock import patch
        from scripts import fermata_compatible_review_input as module
        from scripts.assemble_reviewed_music_bundle import build_evidence_fingerprint
        with TemporaryDirectory() as directory:
            root=Path(directory)
            model=root/"mnn"
            (model/"tokenizer").mkdir(parents=True)
            codec=model/"tokenizer/codec.json"
            original=b'{"decoderStatus":"not-implemented","vocab":9507}'
            codec.write_bytes(original)
            metadata={"sourceWeightsSha256":"a"*64}
            meta=root/"conversion.json"
            meta.write_text(json.dumps(metadata))
            pin={"conversionSha256":hashlib.sha256(meta.read_bytes()).hexdigest(),
                 "arm64LibrarySha256":"b"*64}
            candidate={"schemaVersion":1,"model":module.MODEL,"runtime":"Alibaba/MNN",
                "reviewStatus":"UNAPPROVED","reviewedBy":None,"reviewedAt":None,
                "candidateVariant":"isolated-text-only-mnn","sourceWeightsSha256":"a"*64,
                "sourceVocabularySha256":module.VOCAB_SHA,"mnnRevision":"c"*40,
                "bankEvidence":{},"upstreamEvidence":[],"nativeBuildEvidence":{},
                "files":[{"path":"tokenizer/codec.json","role":"tokenizer",
                          "sha256":hashlib.sha256(original).hexdigest(),"sizeBytes":len(original)},
                         {"path":"libsoundworld_fermata_mnn.so","role":"mnn-arm64",
                          "sha256":"b"*64,"sizeBytes":1}]}
            candidate["buildEvidenceSha256"]=build_evidence_fingerprint(candidate)
            cp=root/"candidate.json"
            cp.write_text(json.dumps(candidate))
            def read(path):
                return pin if path.name=="fermata_text_only_confirmed_evidence.json" else json.loads(path.read_text())
            with patch.object(module,"read_json",side_effect=read),patch.object(module,"verify_conversion_files"), \
                 patch.object(module,"CANDIDATE_FINGERPRINT",candidate["buildEvidenceSha256"]):
                result=module.build_review_input(model,cp)
                self.assertEqual(result["proposedCodecSha256"],hashlib.sha256(
                    original.replace(b"not-implemented",b"verified-compatible-v1")).hexdigest())
                self.assertEqual(json.loads(result["velocityReportJson"])["values"],list(range(4,125,8)))
                self.assertFalse(result["independentReviewVerified"] or result["licenseApproved"] or result["productionApproved"])
                self.assertEqual(codec.read_bytes(),original)
                # Even a correctly recomputed fingerprint cannot authorize a changed package.
                candidate["files"][1]["sizeBytes"]=2
                candidate["buildEvidenceSha256"]=build_evidence_fingerprint(candidate)
                cp.write_text(json.dumps(candidate))
                with self.assertRaisesRegex(ValueError,"exact unapproved text-only candidate"):
                    module.build_review_input(model,cp)
                candidate["files"][1]["sizeBytes"]=1
                candidate["buildEvidenceSha256"]=build_evidence_fingerprint(candidate)
                cp.write_text(json.dumps(candidate))
                codec.write_bytes(original+b" ")
                with self.assertRaisesRegex(ValueError,"descriptor differs"):
                    module.build_review_input(model,cp)

if __name__ == "__main__":
    unittest.main()
