/-
Model of scripts/check-portal-transfers.mjs (transferWords, violations), 2026-12-10 (D-MONEY-01:
the chat tip panel that sent mainnet USDT to a placeholder address is removed). A source is
modelled as its list of whole identifiers; the real code splits strings on non-identifier
characters, exercised by the property tests with generated strings.
P-TIP-02: a source is flagged exactly when one of its identifiers is a transfer word.
P-TIP-01: a file is a violation exactly when it is flagged and not allowed; an allowed file is
never a violation; adding files never removes a violation. Nothing is bounded.
-/
namespace PortalTransfers

abbrev Source := List String

/-- Flagged: some identifier of the source is a transfer word. -/
def flagged (words : List String) (src : Source) : Bool := src.any (fun i => words.contains i)

theorem flagged_iff (words : List String) (src : Source) :
    flagged words src = true ↔ ∃ i ∈ src, i ∈ words := by
  simp [flagged]

/-- The paths of the files that fail the gate. -/
def violations (words allowed : List String) (files : List (String × Source)) : List String :=
  (files.filter (fun f => flagged words f.2 && !allowed.contains f.1)).map (·.1)

theorem violation_iff (words allowed : List String) (files : List (String × Source)) (p : String) :
    p ∈ violations words allowed files ↔
      ∃ src, (p, src) ∈ files ∧ p ∉ allowed ∧ ∃ i ∈ src, i ∈ words := by
  simp only [violations, List.mem_map, List.mem_filter, Bool.and_eq_true, Bool.not_eq_true',
    flagged_iff]
  constructor
  · rintro ⟨⟨q, src⟩, ⟨hmem, hfl, hna⟩, rfl⟩
    refine ⟨src, hmem, ?_, hfl⟩
    intro hin
    have : allowed.contains q = true := by simpa using hin
    simp_all
  · rintro ⟨src, hmem, hna, hfl⟩
    refine ⟨(p, src), ⟨hmem, hfl, ?_⟩, rfl⟩
    simpa using hna

theorem allowed_never_violates (words allowed : List String) (files : List (String × Source))
    (p : String) (h : p ∈ allowed) : p ∉ violations words allowed files := by
  intro hv
  obtain ⟨_, _, hna, _⟩ := (violation_iff words allowed files p).1 hv
  exact hna h

theorem clean_files_pass (words allowed : List String) (files : List (String × Source))
    (h : ∀ f ∈ files, ∀ i ∈ f.2, i ∉ words) : violations words allowed files = [] := by
  cases hv : violations words allowed files with
  | nil => rfl
  | cons p _ =>
    have hp : p ∈ violations words allowed files := by rw [hv]; exact List.mem_cons_self ..
    obtain ⟨src, hmem, _, i, hi, hw⟩ := (violation_iff words allowed files p).1 hp
    exact absurd hw (h _ hmem i hi)

theorem more_files_keep_violations (words allowed : List String) (files more : List (String × Source))
    (p : String) (h : p ∈ violations words allowed files) : p ∈ violations words allowed (files ++ more) := by
  obtain ⟨src, hmem, hna, hfl⟩ := (violation_iff words allowed files p).1 h
  exact (violation_iff words allowed (files ++ more) p).2 ⟨src, List.mem_append_left _ hmem, hna, hfl⟩

end PortalTransfers
