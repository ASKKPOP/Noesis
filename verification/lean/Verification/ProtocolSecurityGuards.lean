/-
Protocol Security Guards — Lean 4 Proofs

Proves:
  P-IDPROOF-01: Mutating expiresAt invalidates an IdentityProof challenge/signature.
  P-IDPROOF-02: Mutating roomId or sender DID fails RoomManager proof binding.
  P-SWP-01:     Envelope validation rejects non-positive/oversized TTL and expired envelopes.
  P-SWP-02:     Bounded TTL (ttl <= replayWindow) prevents post-eviction replay.
  P-CAP-01:     Revoking or expiring any ancestor in a delegation chain invalidates all descendants.
  P-CAP-02:     Omitted domain or resource fails closed when caveats restrict them.
  P-CAP-03:     Narrowed resource prefix is a subset of both parent and patch prefixes.

Source files:
  protocol/src/identity-proof.ts
  protocol/src/rooms.ts
  protocol/src/swp.ts
  protocol/src/persona/capabilities.ts
-/

namespace ProtocolSecurityGuards

-- ─── 1. IdentityProof & Room/Sender Binding (P-IDPROOF-01, P-IDPROOF-02) ──

structure ProofChallenge where
  did : String
  roomId : String
  timestamp : Nat
  expiresAt : Nat
  nonce : String
  deriving DecidableEq, Repr

structure IdentityProof where
  did : String
  roomId : String
  timestamp : Nat
  expiresAt : Nat
  nonce : String
  signedChallenge : ProofChallenge
  deriving DecidableEq, Repr

def expectedChallenge (p : IdentityProof) : ProofChallenge :=
  { did := p.did
  , roomId := p.roomId
  , timestamp := p.timestamp
  , expiresAt := p.expiresAt
  , nonce := p.nonce }

def verifyIdentityProof (p : IdentityProof) (now maxProofTtl maxSkew : Nat) : Bool :=
  decide (now ≤ p.expiresAt) &&
  decide (p.timestamp < p.expiresAt) &&
  decide (p.expiresAt - p.timestamp ≤ maxProofTtl) &&
  decide (p.timestamp ≤ now + maxSkew) &&
  decide (p.signedChallenge = expectedChallenge p)

def handleIdentityProof
    (roomId senderDid : String)
    (p : IdentityProof)
    (now maxProofTtl maxSkew : Nat) : Bool :=
  decide (p.roomId = roomId) &&
  decide (p.did = senderDid) &&
  verifyIdentityProof p now maxProofTtl maxSkew

/-- P-IDPROOF-01: Mutating `expiresAt` on a validly signed proof always invalidates verification. -/
theorem mutating_expiresAt_invalidates_proof
    (p : IdentityProof) (newExp now maxProofTtl maxSkew : Nat)
    (hSigned : p.signedChallenge = expectedChallenge p)
    (hDiff : newExp ≠ p.expiresAt) :
    verifyIdentityProof { p with expiresAt := newExp } now maxProofTtl maxSkew = false := by
  unfold verifyIdentityProof expectedChallenge
  have hNe : p.signedChallenge ≠
      { did := p.did, roomId := p.roomId, timestamp := p.timestamp,
        expiresAt := newExp, nonce := p.nonce } := by
    intro hEq
    rw [hSigned] at hEq
    unfold expectedChallenge at hEq
    cases hEq
    exact hDiff rfl
  simp [hNe]

/-- P-IDPROOF-02: A proof whose `roomId` or `did` does not match the envelope room or sender
    is always rejected by `handleIdentityProof`. -/
theorem mismatched_room_or_sender_rejected
    (roomId senderDid : String) (p : IdentityProof) (now maxProofTtl maxSkew : Nat)
    (hMis : p.roomId ≠ roomId ∨ p.did ≠ senderDid) :
    handleIdentityProof roomId senderDid p now maxProofTtl maxSkew = false := by
  unfold handleIdentityProof
  cases hMis with
  | inl hRoom => simp [hRoom]
  | inr hDid => simp [hDid]

-- ─── 2. SWP TTL & Replay Window Alignment (P-SWP-01, P-SWP-02) ───────────

structure SwpEnvelope where
  id : String
  senderDid : String
  ts : Nat
  ttl : Nat
  deriving DecidableEq, Repr

def validateSwpEnvelope (e : SwpEnvelope) (now maxTtl maxSkew : Nat) : Bool :=
  decide (e.id ≠ "") &&
  decide (e.senderDid ≠ "") &&
  decide (0 < e.ttl) &&
  decide (e.ttl ≤ maxTtl) &&
  decide (e.ts ≤ now + maxSkew) &&
  decide (now ≤ e.ts + e.ttl)

/-- P-SWP-01: Any envelope with `ttl = 0`, `ttl > maxTtl`, or `now > ts + ttl` is rejected. -/
theorem swp_invalid_ttl_or_expired_rejected
    (e : SwpEnvelope) (now maxTtl maxSkew : Nat)
    (hBad : e.ttl = 0 ∨ maxTtl < e.ttl ∨ e.ts + e.ttl < now) :
    validateSwpEnvelope e now maxTtl maxSkew = false := by
  unfold validateSwpEnvelope
  rcases hBad with hZero | hTooBig | hExp
  · have hNotPos : ¬ (0 < e.ttl) := by omega
    simp [hNotPos]
  · have hNotLe : ¬ (e.ttl ≤ maxTtl) := by omega
    simp [hNotLe]
  · have hNotFresh : ¬ (now ≤ e.ts + e.ttl) := by omega
    simp [hNotFresh]

/-- P-SWP-02: Once a previously cached envelope (`cachedAt ≥ e.ts`) is evicted after
    `replayWindow ≥ maxTtl` (`now > cachedAt + replayWindow`), it is guaranteed expired
    and rejected by `validateSwpEnvelope`, preventing post-eviction replay. -/
theorem swp_no_post_eviction_replay
    (e : SwpEnvelope) (cachedAt now maxTtl replayWindow maxSkew : Nat)
    (hWindow : maxTtl ≤ replayWindow)
    (hCached : e.ts ≤ cachedAt)
    (hEvicted : cachedAt + replayWindow < now) :
    validateSwpEnvelope e now maxTtl maxSkew = false := by
  by_cases hLe : e.ttl ≤ maxTtl
  · apply swp_invalid_ttl_or_expired_rejected
    right; right; omega
  · apply swp_invalid_ttl_or_expired_rejected
    right; left; omega

-- ─── 3. PersonaCapability Delegation, Caveats & Narrowing (P-CAP-01..03) ─

inductive CapStatus where
  | active
  | revoked
  | expired
  deriving DecidableEq, Repr

/-- A delegation chain listed from the leaf token up to the root token. -/
def chainAllActive (chain : List CapStatus) : Bool :=
  chain.all (fun s => decide (s = .active))

/-- P-CAP-01: If any ancestor in the delegation chain is non-active (`revoked` or `expired`),
    the chain validation fails for the descendant. -/
theorem revoked_ancestor_invalidates_descendant
    (chain : List CapStatus) (anc : CapStatus)
    (hMem : anc ∈ chain)
    (hNotActive : anc ≠ .active) :
    chainAllActive chain = false := by
  unfold chainAllActive
  induction chain with
  | nil => cases hMem
  | cons hd tl ih =>
      simp only [List.all_cons, Bool.and_eq_false_iff]
      cases hMem with
      | head =>
          left
          simp [hNotActive]
      | tail _ hTl =>
          right
          exact ih hTl

/-- P-CAP-02: Domain/resource caveat validation fails closed when the caveat is restricted
    (`some allowed`) and the caller omits the domain/resource (`none`). -/
def checkRestricted (restricted : Option (List String)) (provided : Option String) : Bool :=
  match restricted with
  | none => true
  | some allowed =>
      match provided with
      | none => false
      | some v => allowed.contains v

theorem omitted_caveat_fails_closed
    (allowed : List String) :
    checkRestricted (some allowed) none = false := by
  rfl

/-- P-CAP-03: Resource prefix narrowing keeps the more specific prefix when two prefixes overlap. -/
def isPrefix (p s : List Char) : Prop :=
  ∃ rest, p ++ rest = s

def narrowPrefix (p c : List Char) : Option (List Char) :=
  if p.isPrefixOf c then some c
  else if c.isPrefixOf p then some p
  else none

private theorem isPrefixOf_implies_isPrefix (a b : List Char) (h : a.isPrefixOf b = true) :
    isPrefix a b := by
  induction a generalizing b with
  | nil => exact ⟨b, rfl⟩
  | cons x xs ih =>
      cases b with
      | nil => simp [List.isPrefixOf] at h
      | cons y ys =>
          simp only [List.isPrefixOf, Bool.and_eq_true, beq_iff_eq] at h
          rcases h with ⟨rfl, hTail⟩
          rcases ih ys hTail with ⟨rest, hRest⟩
          exact ⟨rest, by simp [hRest]⟩

private theorem isPrefix_trans {a b c : List Char} (h1 : isPrefix a b) (h2 : isPrefix b c) :
    isPrefix a c := by
  rcases h1 with ⟨r1, rfl⟩
  rcases h2 with ⟨r2, rfl⟩
  exact ⟨r1 ++ r2, by simp [List.append_assoc]⟩

/-- P-CAP-03: Any resource matching the narrowed prefix `n` matches both the parent prefix `p`
    and the attenuation patch prefix `c`. -/
theorem narrowed_prefix_subset_of_both
    (p c n res : List Char)
    (hNarrow : narrowPrefix p c = some n)
    (hMatch : isPrefix n res) :
    isPrefix p res ∧ isPrefix c res := by
  unfold narrowPrefix at hNarrow
  by_cases hpc : p.isPrefixOf c = true
  · simp [hpc] at hNarrow
    subst hNarrow
    exact ⟨isPrefix_trans (isPrefixOf_implies_isPrefix p c hpc) hMatch, hMatch⟩
  · by_cases hcp : c.isPrefixOf p = true
    · simp [hpc, hcp] at hNarrow
      subst hNarrow
      exact ⟨hMatch, isPrefix_trans (isPrefixOf_implies_isPrefix c p hcp) hMatch⟩
    · simp [hpc, hcp] at hNarrow

#print axioms mutating_expiresAt_invalidates_proof
#print axioms mismatched_room_or_sender_rejected
#print axioms swp_invalid_ttl_or_expired_rejected
#print axioms swp_no_post_eviction_replay
#print axioms revoked_ancestor_invalidates_descendant
#print axioms omitted_caveat_fails_closed
#print axioms narrowed_prefix_subset_of_both

end ProtocolSecurityGuards
