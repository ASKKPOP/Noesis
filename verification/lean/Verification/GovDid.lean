/-
Model of GOVERNANCE_DID_RE (grid/src/util/id-patterns.ts; the Brain's commit_reveal.DID_RE is the same
pattern, checked by test_did_parity.py). A DID after `did:noesis:` is a list of colon-separated
segments (each non-empty, [a-z0-9_-]). Governance accepts one segment (the first form, did:noesis:<name>)
or `nous` followed by one or more segments (the existence-DID did:noesis:nous:<id>).
P-GOVDID-01: every Nous DID in either form is accepted; a person's DID (`human` + segments) never is.
Nothing is bounded.
-/
namespace GovDid

def accepts : List String → Bool
  | [_] => true
  | "nous" :: _ :: _ => true
  | _ => false

theorem first_form (name : String) : accepts [name] = true := by simp [accepts]

theorem nous_form (a : String) (rest : List String) : accepts ("nous" :: a :: rest) = true := by
  simp [accepts]

theorem person_never (a : String) (rest : List String) : accepts ("human" :: a :: rest) = false := by
  simp [accepts]

theorem empty_never : accepts [] = false := by simp [accepts]

/-- `did:noesis:nous` alone (no id) is the one-segment name "nous": accepted as a first-form DID, as the
regex does; it names no registered Nous, so the registry check refuses it. -/
theorem bare_nous : accepts ["nous"] = true := by simp [accepts]

end GovDid

#print axioms GovDid.first_form
#print axioms GovDid.nous_form
#print axioms GovDid.person_never
#print axioms GovDid.empty_never
#print axioms GovDid.bare_nous
