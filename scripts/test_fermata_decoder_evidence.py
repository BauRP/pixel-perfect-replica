import unittest
from unittest.mock import patch
from scripts.fermata_decoder_evidence import CASES, LONG_CASES, SEQUENCE_CASES, ENSEMBLE_CASES, collect_decoder_evidence, continue_saved_context


class StubRuntime:
    """Test double only; no model inference is asserted by these tests."""
    def __init__(self, outputs):
        self.outputs = iter(outputs)
        self._c_obj = self
        self.calls = []
        self.inits = 0
        self.configs = []

    def set_config(self, config):
        self.configs.append(config)
        return True

    def generate_init(self):
        self.inits += 1

    def generate(self, prompt, maximum):
        self.calls.append((list(prompt), maximum))
        output, echo = next(self.outputs)
        return list(prompt) + output if echo else output


class DecoderEvidenceTests(unittest.TestCase):
    def setUp(self):
        tokens = sorted({t for _, header, _ in CASES for t in header} |
                        {"<BAR>", "<EOS>", "<VELOCITY_9>", "<PITCH_60>"})
        self.vocab = {t: i for i, t in enumerate(tokens)}

    @patch("builtins.print")
    def test_preserves_invalid_prefix_and_distinguishes_natural_eos(self, _):
        v = self.vocab
        original = [v["<VELOCITY_9>"], v["<BAR>"], v["<PITCH_60>"]]
        runtime = StubRuntime([(original, True), ([v["<BAR>"], v["<EOS>"]], False), ([], False)])
        receipts = collect_decoder_evidence(runtime, v)
        self.assertEqual(receipts[0]["ids"], original)
        self.assertFalse(receipts[0]["startsWithBar"])
        self.assertTrue(receipts[0]["promptEchoRemoved"])
        self.assertEqual(receipts[0]["velocityTokens"], ["<VELOCITY_9>"])
        self.assertTrue(receipts[1]["endsWithEos"])
        self.assertEqual(receipts[2]["status"], "empty-output")
        self.assertTrue(all(not r["decoderVerified"] for r in receipts))
        self.assertEqual(runtime.inits, 3)
        self.assertEqual([maximum for _, maximum in runtime.calls], [3072, 768, 768])
        self.assertTrue(all(len(prompt) + maximum <= 4096 for prompt, maximum in runtime.calls))

    @patch("builtins.print")
    def test_missing_meter_is_reported_without_guessing(self, _):
        v = dict(self.vocab)
        del v["<METER_6/8>"]
        runtime = StubRuntime([([v["<BAR>"]], False), ([v["<BAR>"]], False)])
        result = collect_decoder_evidence(runtime, v)
        self.assertEqual(result[-1]["status"], "missing-original-tokens")
        self.assertEqual(result[-1]["missing"], ["<METER_6/8>"])
        self.assertEqual(runtime.inits, 2)

    @patch("builtins.print")
    def test_unknown_ids_and_excessive_output_fail(self, _):
        for output in ([999999], [True], [self.vocab["<BAR>"]] * 3073):
            with self.assertRaisesRegex(ValueError, "Invalid original IDs"):
                collect_decoder_evidence(StubRuntime([(output, False)]), self.vocab)


class SavedContextTests(DecoderEvidenceTests):
    # Inherit the vocabulary setup; these additional cases use test doubles.
    def trace(self, tokens):
        return {"name": CASES[1][0], "header": list(CASES[1][1]),
                "tokens": tokens, "ids": [self.vocab[t] for t in tokens]}

    @patch("builtins.print")
    def test_continues_exact_prefix_and_preserves_natural_eos(self, _):
        v = self.vocab
        trace = self.trace(["<BAR>", "<PITCH_60>"])
        runtime = StubRuntime([([v["<VELOCITY_9>"]], True), ([v["<EOS>"]], False)])
        result = continue_saved_context(runtime, v, trace)
        header_ids = [v[t] for t in trace["header"]]
        self.assertEqual(runtime.calls[0][0], header_ids + trace["ids"])
        self.assertEqual(runtime.calls[1][0], header_ids + trace["ids"] + [v["<VELOCITY_9>"]])
        self.assertEqual(result["tokens"], ["<BAR>", "<PITCH_60>", "<VELOCITY_9>", "<EOS>"])
        self.assertEqual(result["prefixCount"], 2)
        self.assertEqual(len(result["passes"]), 2)

    @patch("builtins.print")
    def test_rejects_tampered_ids_and_never_extends_eos(self, _):
        for trace in (self.trace(["<BAR>", "<EOS>"]), self.trace(["<PITCH_60>"]),
                      {**self.trace(["<BAR>"]), "ids": [self.vocab["<PITCH_60>"]]}):
            runtime = StubRuntime([])
            with self.assertRaisesRegex(ValueError, "Invalid saved original open context"):
                continue_saved_context(runtime, self.vocab, trace)
            self.assertEqual(runtime.calls, [])

    @patch("builtins.print")
    def test_context_limit_and_empty_output(self, _):
        header_len = len(CASES[1][1])
        trace = self.trace(["<BAR>"] + ["<PITCH_60>"] * (4096 - header_len - 2))
        runtime = StubRuntime([([], False)])
        result = continue_saved_context(runtime, self.vocab, trace)
        self.assertEqual(runtime.calls[0][1], 1)
        self.assertEqual(result["ids"], trace["ids"])


class LongProbeTests(unittest.TestCase):
    @patch("builtins.print")
    def test_new_conditioning_not_retiming_saved_music(self, _):
        header=LONG_CASES[0][1]
        vocab={t:i for i,t in enumerate([*header,"<BAR>","<EOS>"])}
        runtime=StubRuntime([([vocab["<BAR>"],vocab["<EOS>"]],False)])
        result=collect_decoder_evidence(runtime,vocab,LONG_CASES)
        self.assertEqual(len(runtime.calls),1)
        self.assertIn("<TEMPO_60>",result[0]["header"])
        self.assertEqual(runtime.calls[0][0],[vocab[t] for t in header])
        self.assertEqual(runtime.calls[0][1],3072)
        self.assertEqual(result[0]["tokens"],["<BAR>","<EOS>"])


class SequenceProbeTests(unittest.TestCase):
    @patch("builtins.print")
    def test_new_probes_use_original_full_context_budget(self, _):
        vocab={t:i for i,t in enumerate(sorted(
            {t for _,header,_ in SEQUENCE_CASES for t in header}|{"<BAR>","<EOS>"}))}
        runtime=StubRuntime([([vocab["<BAR>"],vocab["<EOS>"]],False),
                             ([vocab["<BAR>"]],True)])
        receipts=collect_decoder_evidence(runtime,vocab,SEQUENCE_CASES)
        self.assertEqual(len(receipts),2)
        self.assertTrue(receipts[0]["endsWithEos"])
        self.assertFalse(receipts[1]["endsWithEos"])
        for prompt,budget in runtime.calls:
            self.assertEqual(len(prompt)+budget,4096)
        self.assertNotEqual(runtime.calls[0][0],runtime.calls[1][0])
        self.assertTrue(all(not r["audioGenerated"] for r in receipts))


class EnsembleProbeTests(unittest.TestCase):
    @patch("builtins.print")
    def test_original_ensemble_requests_keep_programs_and_drum_plan(self, _):
        vocab={t:i for i,t in enumerate(sorted(
            {t for _,header,_ in ENSEMBLE_CASES for t in header}|{"<BAR>","<EOS>"}))}
        runtime=StubRuntime([([vocab["<BAR>"],vocab["<EOS>"]],False),
                             ([vocab["<BAR>"],vocab["<EOS>"]],False)])
        receipts=collect_decoder_evidence(runtime,vocab,ENSEMBLE_CASES)
        self.assertEqual(receipts[0]["header"][7:-1],["<TRACK_0>","<TRACK_42>"])
        self.assertEqual(receipts[1]["header"][7:-1],["<TRACK_0>","<TRACK_33>","<DRUM_TRACK>"])
        self.assertTrue(all(len(prompt)+budget==4096 for prompt,budget in runtime.calls))
        self.assertTrue(all(not r["audioGenerated"] for r in receipts))


if __name__ == "__main__":
    unittest.main()
