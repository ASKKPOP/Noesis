/-
How the Rust Brain writes a float the way Python's `repr` does (2026-12-04). P-FLOATREPR-01.

  brain-rs/src/json.rs  `float_repr`

At the shortest length n there are at most two candidate strings: `nearest` (the correctly rounded
n-digit decimal, ties to even) and `shortest` (what Rust's shortest printer gave, which always reads
back to the same double). Python writes the nearest one that reads back. The rule: take `nearest`
when it reads back, else `shortest`. These are statements about this model; the Rust test
brain-rs/tests/float_repr_parity.rs runs the real code against Python's output.
-/

namespace FloatRepr

variable {S : Type}

/-- `float_repr`'s choice. `readsBack s` = parsing `s` gives the same double. -/
def choose (readsBack : S → Bool) (nearest shortest : S) : S :=
  if readsBack nearest then nearest else shortest

/-- P-FLOATREPR-01: what is written always reads back to the same double. -/
theorem chosen_reads_back (readsBack : S → Bool) (nearest shortest : S)
    (hs : readsBack shortest = true) : readsBack (choose readsBack nearest shortest) = true := by
  unfold choose; split <;> simp_all

/-- P-FLOATREPR-01: when the nearest string reads back it is the one written (Python's tie to even). -/
theorem nearest_when_it_reads_back (readsBack : S → Bool) (nearest shortest : S)
    (h : readsBack nearest = true) : choose readsBack nearest shortest = nearest := by
  simp [choose, h]

/-- P-FLOATREPR-01: at a power of two the nearest may not read back; then the shortest is written. -/
theorem shortest_otherwise (readsBack : S → Bool) (nearest shortest : S)
    (h : readsBack nearest = false) : choose readsBack nearest shortest = shortest := by
  simp [choose, h]

end FloatRepr
