/-
The Nous Mac app's connectors screen (2026-12-02, D-MIND-13). apps/nous-mac/Sources/NousMac/Connectors.swift

  `adding`, `removing` (mcp.json edits), `brainEnvironment` (what the Brain is given), `secretsToDelete`.

mcp.json is modelled as a list of (server, secret names it references); names are numbers. The property tests
run the Swift code on generated files.
-/

namespace Connectors

abbrev Doc := List (Nat × List Nat)

def removing (name : Nat) (d : Doc) : Doc := d.filter (fun e => e.1 ≠ name)
def adding (name : Nat) (refs : List Nat) (d : Doc) : Doc := removing name d ++ [(name, refs)]

/-- P-CONNAPP-01: removing keeps every other server exactly. -/
theorem connapp_01_remove_keeps_others (name : Nat) (d : Doc) (e : Nat × List Nat) (he : e ∈ d) (hn : e.1 ≠ name) :
    e ∈ removing name d := by
  simp [removing, he, hn]

/-- P-CONNAPP-01: adding keeps every other server exactly, and adds its own. -/
theorem connapp_01_add_keeps_others (name : Nat) (refs : List Nat) (d : Doc) (e : Nat × List Nat) (he : e ∈ d)
    (hn : e.1 ≠ name) : e ∈ adding name refs d ∧ (name, refs) ∈ adding name refs d := by
  simp [adding, removing, he, hn]

def referenced (d : Doc) : List Nat := d.flatMap (·.2)

/-- `brainEnvironment`: the referenced names the Keychain holds. -/
def given (d : Doc) (keychain : Nat → Option Nat) : List Nat := (referenced d).filter (fun n => (keychain n).isSome)

/-- P-CONNAPP-02: every secret given is referenced by mcp.json and held in the Keychain. -/
theorem connapp_02_only_referenced (d : Doc) (k : Nat → Option Nat) (n : Nat) (h : n ∈ given d k) :
    n ∈ referenced d ∧ (k n).isSome := by
  simp [given] at h
  exact h

/-- `secretsToDelete`: its own names that no remaining server references. -/
def toDelete (name : Nat) (d : Doc) : List Nat :=
  (referenced (d.filter (fun e => e.1 = name))).filter (fun n => n ∉ referenced (removing name d))

/-- P-CONNAPP-04: a secret another connector still references is never deleted. -/
theorem connapp_04_keeps_shared (name n : Nat) (d : Doc) (h : n ∈ referenced (removing name d)) :
    n ∉ toDelete name d := by
  simp [toDelete, h]

/-- P-CONNAPP-03: the name rule — non-empty, at most 32, first a letter or digit, then letters, digits, dashes. -/
def nameChar (c : Char) : Bool := ('a' ≤ c && c ≤ 'z') || ('0' ≤ c && c ≤ '9') || c = '-'
def validName : List Char → Bool
  | [] => false
  | c :: cs => c ≠ '-' && nameChar c && cs.all nameChar && cs.length ≤ 31

theorem connapp_03_no_empty : validName [] = false := rfl
theorem connapp_03_no_leading_dash (cs : List Char) : validName ('-' :: cs) = false := by simp [validName]

end Connectors
