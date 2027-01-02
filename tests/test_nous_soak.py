"""P-SOAK-23. A failed checkpoint or interruption cannot age into a pass."""
import unittest
from hypothesis import example, given, settings, strategies as st
from nous_soak import complete


class SoakTests(unittest.TestCase):
    @example(86400, [(121, True)], True, True, True)
    @example(86400, [(120, True)], True, True, True)
    @example(86400, [(45, False), (60, True)], True, True, True)
    @settings(max_examples=1000, deadline=None, database=None)
    @given(st.sampled_from([86399, 86400, 86401, 90000]),
           st.lists(st.tuples(st.integers(1, 121), st.booleans()), max_size=20),
           st.booleans(), st.booleans(), st.booleans())
    def test_checkpoint_history(self, elapsed, history, recall, skill, integrity):
        valid = True
        worst = 0
        healthy = True
        self.assertFalse(complete(elapsed, worst, healthy, recall, skill, integrity))
        for gap, ok in history:
            worst = max(worst, gap)
            healthy &= ok
            if gap > 120 or not ok:
                valid = False
            expected = valid and elapsed >= 24 * 3600 and recall and skill and integrity
            self.assertEqual(complete(elapsed, worst, healthy, recall, skill, integrity), expected)
