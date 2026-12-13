/-
  Wave-E1 Grid Ownership, Mobility, PQ Border, MySQL JSON, Parcel Shop & P2P Guards:
    - P-BRAINCLAIM-01: claimBrainWithinQuota Type B & cross-registrant/sponsor hijack guard
    - P-BRAINCLAIM-02: NousSponsorStore.claim Type B & cross-registrant hijack guard
    - P-MOBILITY-07: MobilityStore FOR UPDATE atomic adopt / convertToTypeB guard
    - P-MOBILITY-08: MobilityStore brain_tokens.operator_did transfer & Type B revocation
    - P-BORDERPQ-01: Border verifyBrainSig & admitNonCitizenBrain D-PQC-06 / D-SEC-13 guard
    - P-MYSQLJSON-01: Pre-parsed MySQL JSON column normalization
    - P-SHOPBIND-01: ParcelRegistry.bindShop cross-Nous hijack & missing-shop partial-mutation guard
    - P-SHOPBIND-02: Persist bound_shop_id across Grid restarts
    - P-P2PSIG-01: P2P SDP blob size cap & FIFO bounded inbox
    - P-P2PSIG-02: Participant-verified p2p.connection_closed at-most-once guard
-/

namespace WaveE1

-- ============================================================================
-- Part 1: P-BRAINCLAIM-01..02 — Brain & Sponsor Claim Guards
-- ============================================================================

structure ClaimCtx where
  caller : Nat
  currentBrainOwner : Option Nat
  sponsorOwner : Option Nat
  regOwner : Option Nat
  isTypeB : Bool
  underQuota : Bool
  deriving Repr, DecidableEq

inductive BrainClaimVerdict where
  | ok
  | quotaExceeded
  | alreadyClaimed
  | typeBForbidden
  | notBrainSponsor
  deriving Repr, DecidableEq

def decideBrainClaim (c : ClaimCtx) : BrainClaimVerdict :=
  if !c.underQuota then .quotaExceeded
  else if c.currentBrainOwner.isSome then .alreadyClaimed
  else if c.isTypeB then .typeBForbidden
  else match c.sponsorOwner with
    | some s =>
      if s != c.caller then .notBrainSponsor
      else match c.regOwner with
        | some r => if r != c.caller then .notBrainSponsor else .ok
        | none => .ok
    | none =>
      match c.regOwner with
      | some r => if r != c.caller then .notBrainSponsor else .ok
      | none => .ok

theorem claim_brain_no_typeb (c : ClaimCtx) (htb : c.isTypeB = true) :
    decideBrainClaim c ≠ .ok := by
  unfold decideBrainClaim
  cases hq : c.underQuota <;> cases hb : c.currentBrainOwner <;> simp [htb]

theorem claim_brain_no_hijack (c : ClaimCtx) (r : Nat)
    (hr : c.regOwner = some r) (hne : r ≠ c.caller) :
    decideBrainClaim c ≠ .ok := by
  unfold decideBrainClaim
  have hne_b : (r != c.caller) = true := bne_iff_ne.mpr hne
  cases hq : c.underQuota <;> cases hb : c.currentBrainOwner <;> cases htb : c.isTypeB
  all_goals simp [hr, hne_b]
  all_goals cases hs : c.sponsorOwner <;> simp [hr, hne_b]
  all_goals (rename_i s; cases (s != c.caller) <;> simp [hne_b])

inductive SponsorClaimVerdict where
  | ok
  | alreadyClaimed
  | typeBForbidden
  | regMismatch
  deriving Repr, DecidableEq

def decideSponsorClaim (caller : Nat) (isTypeB : Bool)
    (regOwner brainOwner sponsorOwner : Option Nat) : SponsorClaimVerdict :=
  if isTypeB then .typeBForbidden
  else match regOwner with
    | some r =>
      if r != caller then .regMismatch
      else match brainOwner with
        | some b =>
          if b != caller then .alreadyClaimed
          else match sponsorOwner with
            | some s => if s == caller then .ok else .alreadyClaimed
            | none => .ok
        | none =>
          match sponsorOwner with
          | some s => if s == caller then .ok else .alreadyClaimed
          | none => .ok
    | none =>
      match brainOwner with
      | some b =>
        if b != caller then .alreadyClaimed
        else match sponsorOwner with
          | some s => if s == caller then .ok else .alreadyClaimed
          | none => .ok
      | none =>
        match sponsorOwner with
        | some s => if s == caller then .ok else .alreadyClaimed
        | none => .ok

theorem claim_spon_no_typeb (caller : Nat) (reg br spon : Option Nat) :
    decideSponsorClaim caller true reg br spon = .typeBForbidden := by
  rfl

theorem claim_spon_no_hijack (caller r : Nat) (isTypeB : Bool) (br spon : Option Nat)
    (hne : r ≠ caller) :
    decideSponsorClaim caller isTypeB (some r) br spon ≠ .ok := by
  unfold decideSponsorClaim
  cases isTypeB <;> simp [hne]

-- ============================================================================
-- Part 2: P-MOBILITY-07..08 — Atomic Mobility & brain_tokens.operator_did Sync
-- ============================================================================

inductive MobStatus where
  | none
  | pending
  | adopted
  | converted
  deriving Repr, DecidableEq

structure MobState where
  status : MobStatus
  sponsor : Option Nat
  brainOp : Option Nat
  conversions : Nat
  deriving Repr, DecidableEq

def atomicAdopt (s : MobState) (adopter : Nat) (inWindow : Bool) : MobState :=
  match s.status with
  | .pending =>
    if inWindow then
      { s with status := .adopted, sponsor := some adopter, brainOp := some adopter }
    else s
  | _ => s

def atomicConvert (s : MobState) (expired : Bool) : MobState :=
  match s.status with
  | .pending =>
    if expired then
      { status := .converted, sponsor := none, brainOp := none, conversions := s.conversions + 1 }
    else s
  | _ => s

theorem mob_adopt_syncs_tok (s : MobState) (adopter : Nat)
    (hp : s.status = .pending) :
    (atomicAdopt s adopter true).sponsor = some adopter ∧
    (atomicAdopt s adopter true).brainOp = some adopter := by
  unfold atomicAdopt
  simp [hp]

theorem mob_conv_clears_tok (s : MobState) (hp : s.status = .pending) :
    (atomicConvert s true).status = .converted ∧
    (atomicConvert s true).sponsor = none ∧
    (atomicConvert s true).brainOp = none := by
  unfold atomicConvert
  simp [hp]

theorem mob_conv_once (s : MobState) (hp : s.status = .pending) (exp2 : Bool) :
    atomicConvert (atomicConvert s true) exp2 = atomicConvert s true := by
  unfold atomicConvert
  simp [hp]

-- ============================================================================
-- Part 3: P-BORDERPQ-01 — Border PQ No-Downgrade & D-SEC-13 Lockout
-- ============================================================================

inductive KeyState where
  | classical
  | pinnedLockout
  | pqBound
  deriving Repr, DecidableEq

def verifyBorderProof (ks : KeyState) (edValid pqValid : Bool) : Bool :=
  match ks with
  | .pinnedLockout => false
  | .pqBound => pqValid
  | .classical => edValid

theorem border_pinned_locked (edValid pqValid : Bool) :
    verifyBorderProof .pinnedLockout edValid pqValid = false := by
  rfl

theorem border_pq_no_downgrade (edValid : Bool) :
    verifyBorderProof .pqBound edValid false = false := by
  rfl

-- ============================================================================
-- Part 4: P-MYSQLJSON-01 — Pre-Parsed MySQL JSON Normalization
-- ============================================================================

inductive MysqlJsonCell (α : Type) where
  | serialized (decoded : α)
  | preParsed (value : α)
  deriving Repr, DecidableEq

def normalizeJsonCell {α : Type} : MysqlJsonCell α → α
  | .serialized v => v
  | .preParsed v => v

theorem mysql_json_idempotent {α : Type} (v : α) :
    normalizeJsonCell (.serialized v) = v ∧
    normalizeJsonCell (.preParsed v) = v := by
  exact ⟨rfl, rfl⟩

-- ============================================================================
-- Part 5: P-SHOPBIND-01..02 — Shop Ownership Check & Restart Persistence
-- ============================================================================

structure ShopBindState where
  parcelOwner : Nat
  isShopStruct : Bool
  regShopOwner : Option Nat
  boundMem : Option Nat
  boundDb : Option Nat
  deriving Repr, DecidableEq

inductive ShopBindOut where
  | ok (next : ShopBindState)
  | notOwner
  | notAShop
  | shopNotFound
  | notShopOwner
  deriving Repr, DecidableEq

def bindShopChecked (s : ShopBindState) (caller shopId : Nat) : ShopBindOut :=
  if caller != s.parcelOwner then .notOwner
  else if !s.isShopStruct then .notAShop
  else match s.regShopOwner with
    | none => .shopNotFound
    | some owner =>
      if owner != caller || shopId != caller then .notShopOwner
      else .ok { s with boundMem := some shopId, boundDb := some shopId }

def hydrateBoundShop (s : ShopBindState) : ShopBindState :=
  { s with boundMem := s.boundDb }

theorem shop_bind_no_hijack (s : ShopBindState) (caller shopId victim : Nat)
    (hreg : s.regShopOwner = some victim) (hne : victim ≠ caller) :
    ∀ s', bindShopChecked s caller shopId ≠ .ok s' := by
  intro s'
  unfold bindShopChecked
  have hne_b : (victim != caller) = true := bne_iff_ne.mpr hne
  cases (caller != s.parcelOwner) <;> cases s.isShopStruct <;> simp [hreg, hne_b]

theorem shop_bind_missing_nop (s : ShopBindState) (caller shopId : Nat)
    (hmiss : s.regShopOwner = none) :
    ∀ s', bindShopChecked s caller shopId ≠ .ok s' := by
  intro s'
  unfold bindShopChecked
  cases (caller != s.parcelOwner) <;> cases s.isShopStruct <;> simp [hmiss]

theorem shop_bind_persists (s s' : ShopBindState) (caller shopId : Nat)
    (hok : bindShopChecked s caller shopId = .ok s') :
    (hydrateBoundShop s').boundMem = some shopId := by
  unfold bindShopChecked at hok
  split at hok
  · contradiction
  · split at hok
    · contradiction
    · split at hok
      · contradiction
      · split at hok
        · contradiction
        · injection hok with hs'
          rw [← hs']
          rfl

-- ============================================================================
-- Part 6: P-P2PSIG-01..02 — Bounded SDP Inbox, Blob Cap & Close Auth
-- ============================================================================

def acceptBlob (len cap : Nat) : Bool :=
  decide (len > 0 ∧ len ≤ cap)

def fifoPushBounded (q : List Nat) (cap item : Nat) : List Nat :=
  if cap == 0 then []
  else
    let trimmed := if q.length ≥ cap then q.drop (q.length + 1 - cap) else q
    trimmed ++ [item]

theorem p2p_blob_cap_rejects (len cap : Nat) (hover : len > cap) :
    acceptBlob len cap = false := by
  unfold acceptBlob
  have hnot : ¬ (len ≤ cap) := Nat.not_le.mpr hover
  simp [hnot]

theorem p2p_inbox_fifo_cap (q : List Nat) (cap item : Nat) (hcap : cap > 0) :
    (fifoPushBounded q cap item).length ≤ cap := by
  unfold fifoPushBounded
  have hne : (cap == 0) = false := beq_false_of_ne (Nat.ne_of_gt hcap)
  rw [hne]
  by_cases hge : q.length ≥ cap
  · simp [hge, List.length_drop]
    omega
  · simp [hge]
    omega

structure P2pCloseState where
  openConn : Option (Nat × Nat)
  closedCount : Nat
  deriving Repr, DecidableEq

def closeP2pSession (s : P2pCloseState) (caller : Nat) : P2pCloseState × Bool :=
  match s.openConn with
  | none => (s, false)
  | some (a, b) =>
    if caller == a || caller == b then
      ({ openConn := none, closedCount := s.closedCount + 1 }, true)
    else
      (s, false)

theorem p2p_close_auth_only (a b caller : Nat) (cnt : Nat)
    (hna : caller ≠ a) (hnb : caller ≠ b) :
    closeP2pSession ⟨some (a, b), cnt⟩ caller = (⟨some (a, b), cnt⟩, false) := by
  unfold closeP2pSession
  have ha : (caller == a) = false := beq_false_of_ne hna
  have hb : (caller == b) = false := beq_false_of_ne hnb
  simp [ha, hb]

theorem p2p_close_at_most_one (a b c1 c2 : Nat) :
    let (s1, _) := closeP2pSession ⟨some (a, b), 0⟩ c1
    let (s2, _) := closeP2pSession s1 c2
    s2.closedCount ≤ 1 := by
  dsimp [closeP2pSession]
  cases h1 : (c1 == a || c1 == b)
  · dsimp
    cases h2 : (c2 == a || c2 == b) <;> dsimp <;> omega
  · dsimp
    omega

#print axioms claim_brain_no_typeb
#print axioms claim_brain_no_hijack
#print axioms claim_spon_no_typeb
#print axioms claim_spon_no_hijack
#print axioms mob_adopt_syncs_tok
#print axioms mob_conv_clears_tok
#print axioms mob_conv_once
#print axioms border_pinned_locked
#print axioms border_pq_no_downgrade
#print axioms mysql_json_idempotent
#print axioms shop_bind_no_hijack
#print axioms shop_bind_missing_nop
#print axioms shop_bind_persists
#print axioms p2p_blob_cap_rejects
#print axioms p2p_inbox_fifo_cap
#print axioms p2p_close_auth_only
#print axioms p2p_close_at_most_one

end WaveE1
