import unittest
from unittest.mock import patch
from scripts.fermata_decoder_evidence import CASES, collect_decoder_evidence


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


if __name__ == "__main__":
    unittest.main()
