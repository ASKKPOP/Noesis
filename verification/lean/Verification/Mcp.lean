/-
MCP connectors (2026-12-02, D-MIND-13). docs/superpowers/specs/2026-12-02-nous-mcp-design.md

  brain-rs/src/mcp.rs   `gate`, `next_backoff`, `fill_secrets`, `search`, `parse` (entries skipped alone)

Text is abstracted: a value is a list of pieces, each literal text or a `${…}` reference; names are numbers.
Behaviour over time (servers failing, searches, the journal) is verification/tla/McpGate.tla; the property
tests run the real hub against a Python connector.
-/

namespace Mcp

/-- `gate`: none (send it) exactly when the server is up, the tool was found and it is allowed. -/
def gate (up found allowed : Bool) : Option Nat :=
  if !found then some 1 else if !allowed then some 2 else if !up then some 3 else none

/-- P-MCP-03, P-MCP-04: a call goes through only with all three. -/
theorem mcp_03_04_gate (up found allowed : Bool) : gate up found allowed = none ↔ (up ∧ found ∧ allowed) := by
  cases up <;> cases found <;> cases allowed <;> simp [gate]

/-- `next_backoff`: 1, 2, 4 … capped at 300. -/
def nextBackoff (prev : Nat) : Nat := if prev = 0 then 1 else min (2 * prev) 300

/-- P-MCP-02: the wait never exceeds 300 and never shrinks while a server keeps failing. -/
theorem mcp_02_capped (p : Nat) : nextBackoff p ≤ 300 := by
  unfold nextBackoff; split <;> omega

theorem mcp_02_grows (p : Nat) (h : p ≤ 300) : p ≤ nextBackoff p := by
  unfold nextBackoff; split <;> omega

/-- A piece of a value in `mcp.json`: literal text, or a `${name}` reference (secret = `NOUS_SECRET_*`). -/
inductive Piece
  | lit (n : Nat)
  | ref (isSecret : Bool) (name : Nat)

/-- `fill_secrets`: every reference must be a secret that is set; the result has no reference left. -/
def fill (secret : Nat → Option Nat) : List Piece → Option (List Nat)
  | [] => some []
  | .lit n :: rest => (fill secret rest).map (n :: ·)
  | .ref false _ :: _ => none
  | .ref true name :: rest =>
      match secret name with
      | none => none
      | some v => (fill secret rest).map (v :: ·)

/-- P-MCP-05: a reference to anything but a secret makes the value invalid. -/
theorem mcp_05_only_secrets (secret : Nat → Option Nat) (pre post : List Piece) (name : Nat)
    (h : ∀ p ∈ pre, ∃ n, p = .lit n) : fill secret (pre ++ .ref false name :: post) = none := by
  induction pre with
  | nil => rfl
  | cons p ps ih =>
    obtain ⟨n, rfl⟩ := h p (by simp)
    simp [fill, ih (fun q hq => h q (by simp [hq]))]

/-- P-MCP-05: a value of only literals is kept as written. -/
theorem mcp_05_literals_kept (secret : Nat → Option Nat) (ns : List Nat) :
    fill secret (ns.map Piece.lit) = some ns := by
  induction ns with
  | nil => rfl
  | cons n ns ih => simp [fill, ih]

/-- `search`: tools with a positive score, at most 5. -/
def search (scored : List (Nat × Nat)) : List Nat :=
  ((scored.filter (fun t => t.2 > 0)).map Prod.fst).take 5

/-- P-MCP-03: a search returns at most 5 tools, each one that matched the query. -/
theorem mcp_03_search (scored : List (Nat × Nat)) :
    (search scored).length ≤ 5 ∧ ∀ t ∈ search scored, ∃ s, (t, s) ∈ scored ∧ s > 0 := by
  refine ⟨by simp [search]; omega, ?_⟩
  intro t ht
  simp [search] at ht
  obtain ⟨s, hs, hpos⟩ := List.mem_of_mem_take ht |> fun h => by simpa using h
  exact ⟨s, hs, hpos⟩

/-- `parse`: each entry is kept or skipped on its own. -/
def keepValid (valid : Nat → Bool) (entries : List Nat) : List Nat := entries.filter valid

/-- P-MCP-01: a bad entry never removes a good one. -/
theorem mcp_01_alone (valid : Nat → Bool) (entries : List Nat) (e : Nat) (he : e ∈ entries) (hv : valid e = true) :
    e ∈ keepValid valid entries := by
  simp [keepValid, he, hv]

/-- `McpHub::call` journals "sent" (true) then "ended" (false) for each call that reaches a server. -/
def journalOf : List Nat → List (Nat × Bool)
  | [] => []
  | c :: cs => (c, true) :: (c, false) :: journalOf cs

/-- P-MCP-06: the journal has an even length and alternates sent, ended for the same call. -/
theorem mcp_06_paired (calls : List Nat) :
    (journalOf calls).length = 2 * calls.length ∧
    ∀ i (h : 2 * i + 1 < (journalOf calls).length),
      ((journalOf calls)[2 * i]'(by omega)).2 = true ∧ ((journalOf calls)[2 * i + 1]'h).2 = false ∧
      ((journalOf calls)[2 * i]'(by omega)).1 = ((journalOf calls)[2 * i + 1]'h).1 := by
  induction calls with
  | nil => simp [journalOf]
  | cons c cs ih =>
    obtain ⟨hl, hp⟩ := ih
    refine ⟨by simp [journalOf, hl]; omega, ?_⟩
    intro i h
    cases i with
    | zero => simp [journalOf]
    | succ k =>
      have h' : 2 * k + 1 < (journalOf cs).length := by simp [journalOf] at h; omega
      have := hp k h'
      simpa [journalOf, Nat.mul_succ, Nat.add_assoc] using this

end Mcp
