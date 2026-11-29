/-
Model of `parseDetails` in `dashboard/src/components/worldmap/crew-detail.ts`: the structure detail of
the crew-built Grid as the crew's viewer reads it — the first 800 parts of a file, and of those only
the parts that are well formed (a known kind, three sizes); every other part is dropped, never an
error. Nothing is bounded: any parts, any validity test. Where a part is placed (its frame on the
hull) needs trigonometry and is checked by the property tests and the TS = Rust parity only.
-/

namespace CrewDetail

variable {α : Type}

/-- `parseDetails` on one file's parts. -/
def parseParts (cap : Nat) (valid : α → Bool) (xs : List α) : List α := (xs.take cap).filter valid

/-- P-CREWDETAIL-01: at most `cap` (800) parts are read from a file. -/
theorem parts_capped (cap : Nat) (valid : α → Bool) (xs : List α) : (parseParts cap valid xs).length ≤ cap :=
  Nat.le_trans (List.length_filter_le _ _) (List.length_take_le cap xs)

/-- P-CREWDETAIL-01: every part read is well formed. -/
theorem parts_valid (cap : Nat) (valid : α → Bool) (xs : List α) : ∀ y ∈ parseParts cap valid xs, valid y = true :=
  fun _ hy => (List.mem_filter.mp hy).2

/-- P-CREWDETAIL-01: a well-formed part among the first `cap` is read (none is lost). -/
theorem parts_kept (cap : Nat) (valid : α → Bool) (xs : List α) (y : α) (hy : y ∈ xs.take cap) (hv : valid y = true) :
    y ∈ parseParts cap valid xs :=
  List.mem_filter.mpr ⟨hy, hv⟩

/-- P-CREWDETAIL-01: the parts read keep the file's order. -/
theorem parts_in_order (cap : Nat) (valid : α → Bool) (xs : List α) : List.Sublist (parseParts cap valid xs) xs :=
  (List.filter_sublist _).trans (List.take_sublist cap xs)

end CrewDetail

#print axioms CrewDetail.parts_capped
#print axioms CrewDetail.parts_valid
#print axioms CrewDetail.parts_kept
#print axioms CrewDetail.parts_in_order
