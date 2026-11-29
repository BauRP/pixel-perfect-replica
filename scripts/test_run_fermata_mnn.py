import unittest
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

if __name__=="__main__":
    unittest.main()
