/-
Re-issuing credentials made before D-PQC-03 with the hybrid proof set (D-PQC-11, 2026-12-06):
P-REISSUE-01, -02, -03.

  grid/src/civic-registry/reissue.ts  `decideReissue`, `reissuedProof`, `reissueCredentials`
  grid/src/civic-registry/civic-did-store.ts, business-did-store.ts  `replaceProof`
  grid/src/civic-registry/vc-builder.ts  `proofOver`

`P` is the bytes a JWS payload carries and `B` a credential body; `parse` reads bytes as a body
(none when they are not a JSON object). A proof is missing, unreadable (not three parts, or a header
without `alg`), one JWS (whether its alg is post-quantum, and its payload bytes), or a proof set.
Signatures are ideal: a proof set made over some bytes verifies to exactly those bytes, and only a
proof set passes a verifier that requires the set. `replaceProof` is the stores' conditional write;
`run` is one pass with no other writer. Interleavings, crashes and two runs at once are the TLA+
spec verification/tla/CredentialReissue.tla; the property tests run the real code.
-/

namespace CredentialReissue

inductive Proof (P : Type) where
  | missing
  | unreadable
  | one (pqAlg : Bool) (payload : P)
  | set (payload : P)
deriving DecidableEq

structure Cred (P B : Type) where
  body : B
  proof : Proof P
deriving DecidableEq

/-- A registry row: whether it is in force (a Civic-DID active and not frozen, a Business-DID
    active) and its credential. -/
structure Row (P B : Type) where
  inForce : Bool
  cred : Cred P B
deriving DecidableEq

inductive Skip where
  | noPqSuite | notInForce | proofSet | postQuantum
deriving DecidableEq

inductive Refuse where
  | noProof | badProof | bodyMismatch
deriving DecidableEq

inductive Verdict (P : Type) where
  | reissue (payload : P)
  | skip (why : Skip)
  | refuse (why : Refuse)
deriving DecidableEq

variable {P B : Type} [DecidableEq P] [DecidableEq B]

/-- `decideReissue`, in its order: the Grid's suite set, in force, the proof's shape, its alg,
    then whether its payload is the stored body. -/
def decideReissue (parse : P → Option B) (r : Row P B) (pq : Bool) : Verdict P :=
  match pq, r.inForce, r.cred.proof with
  | false, _, _ => .skip .noPqSuite
  | true, false, _ => .skip .notInForce
  | true, true, .set _ => .skip .proofSet
  | true, true, .missing => .refuse .noProof
  | true, true, .unreadable => .refuse .badProof
  | true, true, .one true _ => .skip .postQuantum
  | true, true, .one false p =>
    match parse p with
    | none => .refuse .badProof
    | some b => if b = r.cred.body then .reissue p else .refuse .bodyMismatch

/-- `proofOver` on a ring with a post-quantum suite: the proof set over exactly these bytes. -/
def proofOver (p : P) : Proof P := .set p

/-- A verifier that requires the set: the bytes a proof set signs; nothing for any other proof. -/
def verifySet : Proof P → Option P
  | .set p => some p
  | _ => none

/-- `replaceProof`: sets the proof and nothing else, only while the row is in force and still
    holds the credential read. The Bool is whether it wrote. -/
def replaceProof (r : Row P B) (read : Cred P B) (q : Proof P) : Row P B × Bool :=
  if r.inForce = true ∧ r.cred = read then ({ r with cred := { r.cred with proof := q } }, true)
  else (r, false)

/-- One row of `reissueCredentials` with no other writer: decide on the row as read, then the
    conditional write over the credential read. -/
def step (parse : P → Option B) (pq : Bool) (r : Row P B) : Row P B :=
  match decideReissue parse r pq with
  | .reissue p => (replaceProof r r.cred (proofOver p)).1
  | _ => r

/-- One pass over a registry. -/
def run (parse : P → Option B) (pq : Bool) (rows : List (Row P B)) : List (Row P B) :=
  rows.map (step parse pq)

/-! ### P-REISSUE-01: only the proof changes, and the new proof signs the old bytes -/

/-- The write changes neither the body nor whether the row is in force (status, freeze). -/
theorem replace_only_proof (r : Row P B) (c : Cred P B) (q : Proof P) :
    (replaceProof r c q).1.inForce = r.inForce ∧ (replaceProof r c q).1.cred.body = r.cred.body := by
  unfold replaceProof; split <;> simp

omit [DecidableEq P] in
/-- Re-issue is chosen only on a Grid that signs with a post-quantum suite, for a row in force whose
    one classical proof's payload is exactly the stored body. -/
theorem decide_reissue_sound {parse : P → Option B} {r : Row P B} {pq : Bool} {p : P}
    (h : decideReissue parse r pq = .reissue p) :
    pq = true ∧ r.inForce = true ∧ r.cred.proof = .one false p ∧ parse p = some r.cred.body := by
  obtain ⟨inForce, body, proof⟩ := r
  cases pq <;> cases inForce <;> simp [decideReissue] at h
  cases proof with
  | missing => simp at h
  | unreadable => simp at h
  | set q => simp at h
  | one a q =>
    cases a
    · simp only at h
      cases hq : parse q with
      | none => simp [hq] at h
      | some b =>
        simp only [hq] at h
        split at h
        · rename_i hb; cases h; subst hb; simp [hq]
        · simp at h
    · simp at h

omit [DecidableEq P] in
/-- The proof written verifies, under a verifier that requires the set, to exactly the bytes the
    old proof signed, and those bytes are the stored body. -/
theorem reissued_proof_signs_payload {parse : P → Option B} {r : Row P B} {pq : Bool} {p : P}
    (h : decideReissue parse r pq = .reissue p) :
    verifySet (proofOver p) = some p ∧ parse p = some r.cred.body :=
  ⟨rfl, (decide_reissue_sound h).2.2.2⟩

omit [DecidableEq P] in
/-- A holder's old copy (one proof) is refused by a verifier that requires the set. -/
theorem old_copy_refused (a : Bool) (p : P) : verifySet (Proof.one a p) = none := rfl

omit [DecidableEq P] in
/-- A row whose stored body is not what its proof signed is never re-issued. -/
theorem mismatch_refused {parse : P → Option B} {r : Row P B} {p : P} {b : B}
    (hp : r.cred.proof = .one false p) (hb : parse p = some b) (hne : b ≠ r.cred.body) (hf : r.inForce = true) :
    decideReissue parse r true = .refuse .bodyMismatch := by
  obtain ⟨inForce, body, proof⟩ := r
  simp only at hp hf hne; subst hp hf
  simp [decideReissue, hb, hne]

/-! ### P-REISSUE-02: only a row in force is written -/

/-- A write happens only on a row in force that still holds the credential read. -/
theorem replace_needs_in_force {r : Row P B} {c : Cred P B} {q : Proof P}
    (h : (replaceProof r c q).2 = true) : r.inForce = true ∧ r.cred = c := by
  unfold replaceProof at h
  split at h
  · rename_i hc; exact hc
  · simp at h

/-- A revoked, frozen or dissolved row is left exactly as it is. -/
theorem out_of_force_untouched (r : Row P B) (c : Cred P B) (q : Proof P) (h : r.inForce = false) :
    replaceProof r c q = (r, false) := by
  unfold replaceProof; simp [h]

/-- A row changed since it was read (another run wrote it first) is left as it is. -/
theorem stale_untouched (r : Row P B) (c : Cred P B) (q : Proof P) (h : r.cred ≠ c) :
    replaceProof r c q = (r, false) := by
  unfold replaceProof; simp [h]

omit [DecidableEq P] in
/-- The decision never chooses a row that is not in force. -/
theorem not_in_force_skipped (parse : P → Option B) (r : Row P B) (pq : Bool) (h : r.inForce = false) :
    ∀ p, decideReissue parse r pq ≠ .reissue p := by
  intro p hd; have := (decide_reissue_sound hd).2.1; rw [h] at this; cases this

/-! ### P-REISSUE-03: once each, safe to run again, complete -/

omit [DecidableEq P] in
/-- A row that holds a proof set is never chosen again. -/
theorem reissue_not_chosen_again (parse : P → Option B) (r : Row P B) (pq : Bool) (q : P)
    (h : r.cred.proof = .set q) : ∀ p, decideReissue parse r pq ≠ .reissue p := by
  intro p hd; have := (decide_reissue_sound hd).2.2.1; rw [h] at this; cases this

/-- One row: what a step chose it writes, and the result holds the proof set over the old bytes. -/
theorem step_reissues {parse : P → Option B} {pq : Bool} {r : Row P B} {p : P}
    (h : decideReissue parse r pq = .reissue p) :
    step parse pq r = { r with cred := { r.cred with proof := .set p } } := by
  have hf := (decide_reissue_sound h).2.1
  simp [step, h, replaceProof, hf, proofOver]

/-- A step never changes the body or whether the row is in force. -/
theorem step_only_proof (parse : P → Option B) (pq : Bool) (r : Row P B) :
    (step parse pq r).inForce = r.inForce ∧ (step parse pq r).cred.body = r.cred.body := by
  unfold step; split
  · exact replace_only_proof _ _ _
  · exact ⟨rfl, rfl⟩

/-- After a step the row is not chosen. -/
theorem step_done (parse : P → Option B) (pq : Bool) (r : Row P B) :
    ∀ p, decideReissue parse (step parse pq r) pq ≠ .reissue p := by
  intro p hd
  cases hr : decideReissue parse r pq with
  | reissue p' =>
    rw [step_reissues hr] at hd
    exact reissue_not_chosen_again parse _ pq p' rfl p hd
  | skip w => simp [step, hr] at hd
  | refuse w => simp [step, hr] at hd

/-- A step on a row it does not choose is the identity. -/
theorem step_fixed (parse : P → Option B) (pq : Bool) (r : Row P B)
    (h : ∀ p, decideReissue parse r pq ≠ .reissue p) : step parse pq r = r := by
  unfold step; split
  · rename_i p hp; exact absurd hp (h p)
  · rfl

/-- Running again changes nothing: a second pass writes nothing. -/
theorem run_idempotent (parse : P → Option B) (pq : Bool) (rows : List (Row P B)) :
    run parse pq (run parse pq rows) = run parse pq rows := by
  unfold run; rw [List.map_map]
  apply List.map_congr_left
  intro r _
  exact step_fixed parse pq _ (step_done parse pq r)

/-- A pass leaves no row eligible: every credential it should re-issue it did. -/
theorem complete (parse : P → Option B) (pq : Bool) (rows : List (Row P B)) :
    ∀ r ∈ run parse pq rows, ∀ p, decideReissue parse r pq ≠ .reissue p := by
  intro r hr
  obtain ⟨r0, _, rfl⟩ := List.mem_map.1 hr
  exact step_done parse pq r0

/-- A pass adds no row, removes none, and keeps every body and every row's force. -/
theorem run_keeps_rows (parse : P → Option B) (pq : Bool) (rows : List (Row P B)) :
    (run parse pq rows).map (fun r => (r.inForce, r.cred.body)) = rows.map (fun r => (r.inForce, r.cred.body)) := by
  unfold run; rw [List.map_map]
  apply List.map_congr_left
  intro r _
  simp [(step_only_proof parse pq r).1, (step_only_proof parse pq r).2]

end CredentialReissue

#print axioms CredentialReissue.replace_only_proof
#print axioms CredentialReissue.decide_reissue_sound
#print axioms CredentialReissue.reissued_proof_signs_payload
#print axioms CredentialReissue.mismatch_refused
#print axioms CredentialReissue.replace_needs_in_force
#print axioms CredentialReissue.out_of_force_untouched
#print axioms CredentialReissue.stale_untouched
#print axioms CredentialReissue.reissue_not_chosen_again
#print axioms CredentialReissue.run_idempotent
#print axioms CredentialReissue.complete
#print axioms CredentialReissue.run_keeps_rows
