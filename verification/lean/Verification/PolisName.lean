/-
Model of `polisNameOf` in `grid/src/registry/grid-record-from-config.ts` (D-V3-31): a Grid's government is
named `<GridName> Polis`, the name's first character upper-cased and the rest kept. Characters are a list;
upper-casing is an arbitrary function `up` (the TypeScript uses `toUpperCase`). Nothing is bounded.
-/

namespace PolisName

def suffix : List Char := " Polis".toList

/-- The Polis name of a Grid name: first character through `up`, the rest as written, then " Polis". -/
def polisNameOf (up : Char → Char) : List Char → List Char
  | [] => suffix
  | c :: cs => up c :: cs ++ suffix

/-- P-POLIS-01: the name always ends with " Polis". -/
theorem ends_with_polis (up : Char → Char) (n : List Char) : ∃ pre, polisNameOf up n = pre ++ suffix := by
  cases n with
  | nil => exact ⟨[], rfl⟩
  | cons c cs => exact ⟨up c :: cs, rfl⟩

/-- P-POLIS-01: only the first character changes; the rest of the Grid's name is kept as written. -/
theorem only_first_changes (up : Char → Char) (c : Char) (cs : List Char) :
    polisNameOf up (c :: cs) = up c :: (cs ++ suffix) := rfl

/-- P-POLIS-01: a name whose first character is already upper case is kept whole. -/
theorem upper_kept (up : Char → Char) (c : Char) (cs : List Char) (h : up c = c) :
    polisNameOf up (c :: cs) = (c :: cs) ++ suffix := by
  simp [polisNameOf, h]

end PolisName
