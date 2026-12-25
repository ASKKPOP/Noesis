"""Generated checks of the verifier only. These never generate Brain or Grid activity."""
import unittest

from hypothesis import example, given, settings, strategies as st

from verify_autonomous_workshop import crossing, history


class EvidenceRules(unittest.TestCase):
    # P-AWORK-01. A restart can attest only committed outcomes preceding that boot.
    @settings(max_examples=1000, deadline=None, database=None)
    @example([(True, True), (True, False), (False, False)], 2, True)
    @given(st.lists(st.tuples(st.booleans(), st.booleans()), min_size=2, max_size=36),
           st.integers(0, 36), st.booleans())
    def test_crossing(self, updates, split, movement):
        rows = [dict(method='act_move' if m else 'physics_check',
                     outcome='verified_success' if ok else 'verified_failure')
                for m, ok in updates]
        old, new = ('habitual', 'deliberate') if movement else ('deliberate', 'habitual')
        split = min(len(rows), split)
        trace = history(rows)
        last = None
        scores = dict(habitual=5000, deliberate=5000)
        for i, (m, ok) in enumerate(updates):
            self.assertEqual(trace[i], scores)
            leading = scores[old] > scores[new]
            key = 'habitual' if m else 'deliberate'
            delta = (10000 if ok else 0) - scores[key]
            scores[key] += (abs(delta) + 9) // 10 * (1 if delta > 0 else -1)
            if scores[old] >= scores[new]:
                last = None
            elif leading and key == old and not ok and i < split:
                last = i
        self.assertEqual(trace[-1], scores)
        self.assertEqual(crossing(trace, 0, split, len(rows), old, new), last)


if __name__ == '__main__':
    unittest.main()
