import unittest
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from unittest import mock
from scripts.run_fermata_mnn import select_diagnostic_bar_prefix

class RealPrefixTests(unittest.TestCase):
    def setUp(self):
        self.by_id={0:"<DURATION_12>",1:"<VELOCITY_9>",2:"<BAR>",3:"<TRK_2>",4:"<BEAT_0>",5:"<EOS>"}

    def test_mid_note_start_is_preserved_but_excluded_from_diagnostic_excerpt(self):
        original=[0,1,2,3,4,0,1]
        self.assertEqual(select_diagnostic_bar_prefix(original,self.by_id,4),(2,[2,3,4,0]))
        self.assertEqual(original,[0,1,2,3,4,0,1])

    def test_bar_at_start_and_eos(self):
        self.assertEqual(select_diagnostic_bar_prefix([2,3,4,5,2],self.by_id),(0,[2,3,4]))

    def test_no_bar_before_end_fails_without_inventing_tokens(self):
        for ids in ([0,1],[0,5,2,3],[]):
            with self.assertRaisesRegex(ValueError,"No real BAR"):
                select_diagnostic_bar_prefix(ids,self.by_id)


class FreshRecoveryTests(unittest.TestCase):
    def run_probe(self, accepted=None, corrupt=False):
        from scripts import fermata_fresh_host_pcm as fresh
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            model=root/"model"
            model.mkdir()
            (root/"conversion.json").write_text("{}")
            synth=root/"synth"
            synth.touch()
            out=root/"fresh"
            calls=[]
            renders=[]
            vocab={"<BAR>":1}

            def run(args, **kwargs):
                self.assertGreater(kwargs["timeout"],0)
                if args[0]==sys.executable:
                    mode=args[-3]
                    calls.append(mode)
                    cases=dict(fresh.FRESH_BATCHES)[mode]
                    samples=[{"case":case,"header":list(header),"ids":[2 if corrupt else 1],
                              "tokens":["<BAR>"],"status":"raw-output"} for case,header,_ in cases]
                    Path(args[-1]).write_text(json.dumps({"sequenceEvidence":samples}))
                    self.assertTrue(kwargs["check"])
                    return subprocess.CompletedProcess(args,0)
                receipt=Path(args[3])
                sample=json.loads(receipt.read_text())
                renders.append(sample["case"])
                self.assertEqual(sample["ids"],[1])
                self.assertEqual(sample["tokens"],["<BAR>"])
                if sample["case"]!=accepted:
                    return subprocess.CompletedProcess(args,1)
                target=Path(args[-1])
                target.mkdir()
                pcm=target/"composition.pcm"
                with pcm.open("wb") as stream:
                    stream.truncate(60*48000*4)
                report={"frames":60*48000,"notes":1,"sampleRate":48000,"channels":2,"format":"s16le",
                        "receiptSha256":fresh.sha(receipt),"pcmSha256":fresh.sha(pcm)}
                (target/"render-receipt.json").write_text(json.dumps(report))
                return subprocess.CompletedProcess(args,0)

            with mock.patch.object(fresh,"verify_conversion_files",return_value=vocab), mock.patch.object(fresh.subprocess,"run",side_effect=run):
                if corrupt or accepted is None:
                    with self.assertRaisesRegex(ValueError,"invalid original IDs" if corrupt else "No fresh model composition"):
                        fresh.render_fresh(model,synth,out)
                    self.assertFalse((out/"fresh-pcm-receipt.json").exists())
                    return calls,renders,None
                result=fresh.render_fresh(model,synth,out)
                self.assertEqual(result["case"],accepted)
                self.assertFalse(result["playbackVerified"])
                self.assertFalse(result["productionApproved"])
                self.assertEqual(result["durationSeconds"],60)
                self.assertTrue((out/"fresh-pcm-receipt.json").is_file())
                return calls,renders,result

    def test_fresh_ensemble_fallback_stops_before_drums(self):
        calls,renders,result=self.run_probe("ensemble-duo-3-4-60")
        self.assertEqual(calls,["--collect-sequence-evidence","--collect-ensemble-evidence"])
        self.assertEqual(len(renders),3)
        self.assertEqual(len(result["attempts"]),2)
        self.assertEqual(result["batch"],calls[-1])
        self.assertTrue(all(len(item["inferenceSha256"])==64 for item in result["attempts"]))

    def test_first_success_does_not_run_other_batches(self):
        calls,renders,_=self.run_probe("sequence-4-4-60")
        self.assertEqual(calls,["--collect-sequence-evidence"])
        self.assertEqual(renders,["sequence-4-4-60"])

    def test_all_original_outputs_rejected(self):
        calls,renders,_=self.run_probe()
        self.assertEqual(len(calls),3)
        self.assertEqual(len(renders),6)

    def test_corrupt_original_ids_fail_without_fallback(self):
        calls,renders,_=self.run_probe(corrupt=True)
        self.assertEqual(len(calls),1)
        self.assertEqual(renders,[])

    def test_total_deadline_is_enforced(self):
        from scripts import fermata_fresh_host_pcm as fresh
        with mock.patch.object(fresh.time,"monotonic",return_value=100):
            self.assertEqual(fresh.remaining_timeout(110,300),10)
            self.assertEqual(fresh.remaining_timeout(500,180),180)
            with self.assertRaises(TimeoutError):
                fresh.remaining_timeout(100,300)


class NativeFreshInputTests(unittest.TestCase):
    def test_native_output_is_bound_to_original_prompts_and_vocabulary(self):
        from scripts import fermata_fresh_host_pcm as fresh
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            executable=root/"native"
            executable.write_bytes(b"fixture executable, not real inference")
            model=root/"model"
            model.mkdir()
            cases=(("native-a",("<BOS>",),4095),("native-b",("<BOS>","<BAR>"),4094))
            vocab={"<BOS>":0,"<BAR>":1,"<EOS>":2}
            output=root/"fresh.json"
            def run(args,**kwargs):
                self.assertEqual(args[-2:],["--fresh","1"])
                self.assertEqual(Path(args[2]).read_text(),"0\n0 1\n")
                self.assertEqual(kwargs["check"],True)
                Path(args[3]).write_text("1 2\n1 2\n")
                return subprocess.CompletedProcess(args,0)
            with mock.patch.object(fresh.subprocess,"run",side_effect=run):
                fresh.collect_native_fresh(model,executable,vocab,cases,output,fresh.time.monotonic()+60)
            raw=json.loads(output.read_text())
            self.assertEqual(raw["sequenceEvidence"][0]["tokens"],["<BAR>","<EOS>"])
            self.assertEqual(raw["sequenceEvidence"][1]["header"],["<BOS>","<BAR>"])
            self.assertEqual(raw["nativeExecutableSha256"],fresh.sha(executable))
            self.assertEqual(raw["nativeOutputSha256"],fresh.sha(output.with_suffix(".native.ids")))
            self.assertFalse(raw["androidInferenceVerified"])

    def test_native_invalid_ids_cannot_be_repaired(self):
        from scripts import fermata_fresh_host_pcm as fresh
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            executable=root/"native"
            executable.touch()
            cases=(("native",("<BAR>",),4095),)
            def run(args,**kwargs):
                Path(args[3]).write_text("9999\n")
                return subprocess.CompletedProcess(args,0)
            output=root/"fresh.json"
            with mock.patch.object(fresh.subprocess,"run",side_effect=run):
                with self.assertRaisesRegex(ValueError,"Invalid original native IDs"):
                    fresh.collect_native_fresh(root,executable,{"<BAR>":1},cases,output,fresh.time.monotonic()+60)
            self.assertFalse(output.exists())

if __name__=="__main__":
    unittest.main()
