import struct
import unittest
from scripts.fermata_author_velocity_evidence import SAMPLES, describe_samples, velocity_histogram

def midi(*tracks):
    return (b"MThd"+struct.pack(">IHHH",6,int(len(tracks)>1),len(tracks),480)
            +b"".join(b"MTrk"+struct.pack(">I",len(t))+t for t in tracks))

END=b"\x00\xff\x2f\x00"

class AuthorVelocityEvidenceTests(unittest.TestCase):
    def test_counts_only_positive_note_on_with_running_status_and_drum_channel(self):
        melodic=b"\x00\x90\x3c\x4c\x01\x3e\x0c\x00\x3c\x00\x00\x80\x3e\x40"+END
        drums=b"\x00\x99\x2a\x7f\x00\xff\x01\x03abc"+END
        result=velocity_histogram(midi(melodic,drums))
        self.assertEqual(result["melodic"],{12:1,76:1})
        self.assertEqual(result["drums"],{127:1})
        self.assertEqual(result["ticksPerQuarter"],480)

    def test_alphabet_difference_does_not_claim_verified_mapping(self):
        data=midi(b"\x00\x90\x3c\x4c"+END)
        other=midi(b"\x00\x99\x2a\x7f"+END)
        result=describe_samples(dict(zip(SAMPLES,(data,other))))
        self.assertEqual(result["observedVelocityValues"],[76,127])
        self.assertEqual(result["outsideDiagnosticAlphabet"],[127])
        self.assertFalse(result["binMappingVerified"])
        self.assertFalse(result["productionApproved"])

    def test_rejects_corrupt_or_silent_input(self):
        for data in (midi(END),midi(b"\x00\x90\x3c\x80"+END),
                     midi(b"\x00\x90\x3c\x4c"),midi(b"\x81"*5),
                     midi(b"\x00\x3c\x4c"+END),
                     midi(b"\x00\x90\x3c\x4c"+END)+b"x"):
            with self.subTest(data=data),self.assertRaises(ValueError):
                velocity_histogram(data)
