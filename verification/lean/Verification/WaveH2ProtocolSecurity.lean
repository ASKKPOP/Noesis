/-
  Wave-H2 Protocol AdapterHost, FederationEngine, RPCClient & A2ABridge
  Security and Resource Bounds — Lean 4 Formal Proofs

  Properties verified:
    - P-ADAPTHOST-01: strict localhost CORS origin parsing + IPv6 / IPv4-mapped IPv6 SSRF refusal
    - P-ADAPTHOST-02: sanitized adapter persistence, maxAdapters cap, and PUT /capabilities field allowlist
    - P-FEDGOV-01: authorized-inviter enforcement, active-only voting, and yesPower ≤ totalEligiblePower
    - P-FEDACL-01: active-only permissions, fail-closed non-member/pending/banned policy & peering inbound checks
    - P-RPCBUF-01: RPCClient pre-append maxBufferBytes guard, pending cleanup on overflow, and maxPending cap
    - P-A2ABRIDGE-01: A2ABridge input validation, active/cross-session non-clobbering, room confinement, and maxTasks bound
-/

namespace WaveH2

-- ============================================================================
-- 1. AdapterHost Strict CORS & IPv6 / IPv4-Mapped SSRF Guard (P-ADAPTHOST-01)
-- ============================================================================

def isLocalhostOriginModel (protocol hostname : String) (hasCredentials : Bool) : Bool :=
  (protocol == "http:" || protocol == "https:") &&
  !hasCredentials &&
  (hostname == "localhost" || hostname == "127.0.0.1" || hostname == "[::1]")

/-- P-ADAPTHOST-01 (CORS): Exact parsed hostname rejects `localhost.evil.tld` and allows only exact loopback hosts. -/
theorem adapt_cors_exact (proto host : String) (creds : Bool) :
    isLocalhostOriginModel proto host creds = true ↔
      ((proto = "http:" ∨ proto = "https:") ∧
       creds = false ∧
       (host = "localhost" ∨ host = "127.0.0.1" ∨ host = "[::1]")) := by
  unfold isLocalhostOriginModel
  simp [Bool.and_eq_true, Bool.or_eq_true, and_assoc, or_assoc]

theorem adapt_cors_blocks_evil (proto : String) (creds : Bool) :
    isLocalhostOriginModel proto "localhost.evil.tld" creds = false := by
  unfold isLocalhostOriginModel
  by_cases hp : (proto == "http:" || proto == "https:") = true <;>
  by_cases hc : (!creds) = true <;>
  simp [hp, hc]

def isPrivateIpv4Octets (a b c d : Nat) : Bool :=
  decide (255 < a ∨ 255 < b ∨ 255 < c ∨ 255 < d) ||
  decide (a = 0) ||
  decide (a = 10) ||
  decide (a = 127) ||
  decide (a = 169 ∧ b = 254) ||
  decide (a = 172 ∧ 16 ≤ b ∧ b ≤ 31) ||
  decide (a = 192 ∧ b = 168) ||
  decide (a = 100 ∧ 64 ≤ b ∧ b ≤ 127)

def isPrivateIpv6Groups (g0 g1 g2 g3 g4 g5 g6 g7 : Nat) : Bool :=
  -- Unspecified :: or loopback ::1
  decide (g0 = 0 ∧ g1 = 0 ∧ g2 = 0 ∧ g3 = 0 ∧ g4 = 0 ∧ g5 = 0 ∧ g6 = 0 ∧ (g7 = 0 ∨ g7 = 1)) ||
  -- Link-local fe80::/10 (top 10 bits = 0xfe80 >>> 6 = 1018)
  decide (g0 / 64 = 1018) ||
  -- Unique local fc00::/7 (top 7 bits = 0xfc00 >>> 9 = 126)
  decide (g0 / 512 = 126) ||
  -- IPv4-mapped ::ffff:w.x.y.z / ::ffff:hhhh:llll
  (decide (g0 = 0 ∧ g1 = 0 ∧ g2 = 0 ∧ g3 = 0 ∧ g4 = 0 ∧ g5 = 65535) &&
   isPrivateIpv4Octets ((g6 / 256) % 256) (g6 % 256) ((g7 / 256) % 256) (g7 % 256))

/-- P-ADAPTHOST-01 (SSRF): URL-normalized hex IPv4-mapped IPv6 (`::ffff:7f00:1`, `::ffff:a9fe:a9fe`, and any mapped private IPv4) is refused as private. -/
theorem adapt_ipv6_ssrf (g6 g7 : Nat) :
    isPrivateIpv6Groups 0 0 0 0 0 0xffff 0x7f00 0x0001 = true ∧
    isPrivateIpv6Groups 0 0 0 0 0 0xffff 0xa9fe 0xa9fe = true ∧
    (isPrivateIpv4Octets ((g6 / 256) % 256) (g6 % 256) ((g7 / 256) % 256) (g7 % 256) = true →
      isPrivateIpv6Groups 0 0 0 0 0 65535 g6 g7 = true) := by
  refine ⟨by decide, by decide, ?_⟩
  intro hPriv
  unfold isPrivateIpv6Groups
  simp [hPriv]

-- ============================================================================
-- 2. AdapterHost Sanitized Persistence, Registry Bound & PUT Allowlist (P-ADAPTHOST-02)
-- ============================================================================

structure AdapterRecord where
  adapterId : Nat
  ownerDid : Nat
  endpoint : Option Nat   -- `none` represents empty/sanitized-away SSRF endpoint
  kindsValid : Bool
  maxConcurrency : Nat
  specialtiesTag : Nat
  deriving Repr, DecidableEq

def sanitizeEndpointModel (rawEndpoint : Option Nat) (isPrivate : Bool) : Option Nat :=
  match rawEndpoint with
  | none => none
  | some ep => if isPrivate then none else some ep

structure AdapterStoreState where
  maxAdapters : Nat
  mem : List AdapterRecord
  db : List AdapterRecord
  deriving Repr, DecidableEq

def upsertAdapterList (recs : List AdapterRecord) (entry : AdapterRecord) : List AdapterRecord :=
  match recs with
  | [] => [entry]
  | r :: rest =>
    if r.adapterId = entry.adapterId then entry :: rest
    else r :: upsertAdapterList rest entry

theorem length_upsert_le (recs : List AdapterRecord) (entry : AdapterRecord) :
    (upsertAdapterList recs entry).length ≤ recs.length + 1 := by
  induction recs with
  | nil => simp [upsertAdapterList]
  | cons r rest ih =>
    unfold upsertAdapterList
    by_cases hEq : r.adapterId = entry.adapterId
    · simp [hEq]
    · simp [hEq]
      omega

def findAdapter (recs : List AdapterRecord) (aid : Nat) : Option AdapterRecord :=
  match recs with
  | [] => none
  | r :: rest => if r.adapterId = aid then some r else findAdapter rest aid

theorem length_upsert_eq_of_some (recs : List AdapterRecord) (entry existing : AdapterRecord)
    (hFound : findAdapter recs entry.adapterId = some existing) :
    (upsertAdapterList recs entry).length = recs.length := by
  induction recs with
  | nil => simp [findAdapter] at hFound
  | cons r rest ih =>
    unfold findAdapter at hFound
    unfold upsertAdapterList
    by_cases hEq : r.adapterId = entry.adapterId
    · simp [hEq]
    · simp [hEq] at hFound ⊢
      exact ih hFound

def registerAdapterModel (st : AdapterStoreState) (aid owner : Nat)
    (rawEp : Option Nat) (epIsPrivate kindsOk : Bool) (maxConc specTag : Nat) :
    Option AdapterStoreState :=
  if !kindsOk || decide (maxConc < 1) then
    none
  else
    let cleanEp := sanitizeEndpointModel rawEp epIsPrivate
    let entry : AdapterRecord := {
      adapterId := aid
      ownerDid := owner
      endpoint := cleanEp
      kindsValid := true
      maxConcurrency := maxConc
      specialtiesTag := specTag
    }
    match findAdapter st.mem aid with
    | some existing =>
      if decide (existing.ownerDid = owner) then
        let next := upsertAdapterList st.mem entry
        some { st with mem := next, db := next }
      else
        none
    | none =>
      if decide (st.mem.length < st.maxAdapters) then
        let next := upsertAdapterList st.mem entry
        some { st with mem := next, db := next }
      else
        none

/-- P-ADAPTHOST-02 (Register): Registration enforces `maxAdapters`, keeps `db = mem`, and strips private SSRF endpoints before persisting. -/
theorem adapt_reg_cap (st st' : AdapterStoreState) (aid owner : Nat)
    (rawEp : Option Nat) (epPriv kindsOk : Bool) (maxConc specTag : Nat)
    (hBound : st.mem.length ≤ st.maxAdapters)
    (hReg : registerAdapterModel st aid owner rawEp epPriv kindsOk maxConc specTag = some st') :
    st'.db = st'.mem ∧
    st'.mem.length ≤ st'.maxAdapters ∧
    (epPriv = true → sanitizeEndpointModel rawEp epPriv = none) := by
  unfold registerAdapterModel at hReg
  by_cases hBad : (!kindsOk || decide (maxConc < 1)) = true
  · rw [if_pos hBad] at hReg
    simp at hReg
  · rw [if_neg hBad] at hReg
    dsimp only at hReg
    let entry : AdapterRecord := {
      adapterId := aid
      ownerDid := owner
      endpoint := sanitizeEndpointModel rawEp epPriv
      kindsValid := true
      maxConcurrency := maxConc
      specialtiesTag := specTag
    }
    cases hFind : findAdapter st.mem aid with
    | some existing =>
      rw [hFind] at hReg
      dsimp only at hReg
      by_cases hOwn : decide (existing.ownerDid = owner) = true
      · rw [if_pos hOwn] at hReg
        simp at hReg
        subst hReg
        have hLenEq := length_upsert_eq_of_some st.mem entry existing hFind
        dsimp only [entry] at hLenEq
        dsimp only
        refine ⟨rfl, by omega, ?_⟩
        intro hP
        unfold sanitizeEndpointModel
        cases rawEp <;> simp [hP]
      · rw [if_neg hOwn] at hReg
        simp at hReg
    | none =>
      rw [hFind] at hReg
      dsimp only at hReg
      by_cases hCap : decide (st.mem.length < st.maxAdapters) = true
      · rw [if_pos hCap] at hReg
        simp at hReg
        subst hReg
        simp only [decide_eq_true_eq] at hCap
        have hLenLe := length_upsert_le st.mem entry
        dsimp only [entry] at hLenLe
        dsimp only
        refine ⟨rfl, by omega, ?_⟩
        intro hP
        unfold sanitizeEndpointModel
        cases rawEp <;> simp [hP]
      · rw [if_neg hCap] at hReg
        simp at hReg

/-- PUT /adapters/:id/capabilities allowlist: ignores hostile `attemptedId`, `attemptedOwner`, `attemptedEp`. -/
def updateCapabilitiesEntry (existing : AdapterRecord)
    (_attemptedId _attemptedOwner : Nat) (_attemptedEp : Option Nat)
    (newKindsValid : Bool) (newMaxConc newSpecTag : Nat) : Option AdapterRecord :=
  if newKindsValid && decide (1 ≤ newMaxConc) then
    some {
      existing with
      kindsValid := true
      maxConcurrency := newMaxConc
      specialtiesTag := newSpecTag
    }
  else
    none

/-- P-ADAPTHOST-02 (PUT /capabilities): Updating capabilities preserves `adapterId`, `ownerDid`, and `endpoint` invariants and validates kinds & positive concurrency. -/
theorem adapt_put_allow (existing updated : AdapterRecord)
    (badId badOwner : Nat) (badEp : Option Nat)
    (kOk : Bool) (conc spec : Nat)
    (hUpd : updateCapabilitiesEntry existing badId badOwner badEp kOk conc spec = some updated) :
    updated.adapterId = existing.adapterId ∧
    updated.ownerDid = existing.ownerDid ∧
    updated.endpoint = existing.endpoint ∧
    kOk = true ∧
    1 ≤ conc := by
  unfold updateCapabilitiesEntry at hUpd
  by_cases hCond : (kOk && decide (1 ≤ conc)) = true
  · rw [if_pos hCond] at hUpd
    simp at hUpd
    subst hUpd
    simp [Bool.and_eq_true] at hCond
    exact ⟨rfl, rfl, rfl, hCond.1, hCond.2⟩
  · rw [if_neg hCond] at hUpd
    simp at hUpd

-- ============================================================================
-- 3. FederationEngine Invitation & Active-Member Voting (P-FEDGOV-01)
-- ============================================================================

inductive FedMemberStatus where
  | pending
  | member
  | moderator
  | admin
  | banned
  deriving Repr, DecidableEq

def isActiveFedStatus : FedMemberStatus → Bool
  | .member => true
  | .moderator => true
  | .admin => true
  | .pending => false
  | .banned => false

def hasFedPermission (st : Option FedMemberStatus) (roleGrantsPerm : Bool) : Bool :=
  match st with
  | none => false
  | some s =>
    if !isActiveFedStatus s then false
    else if s == .admin then true
    else roleGrantsPerm

def canJoinFederation (alreadyMember requireInvite : Bool)
    (inviterStatus : Option FedMemberStatus) (inviterRoleInvitePerm : Bool) : Bool :=
  !alreadyMember &&
  (if requireInvite then hasFedPermission inviterStatus inviterRoleInvitePerm else true)

/-- P-FEDGOV-01 (Join): Invitation-gated federations reject missing, pending, banned, or unpermitted inviters. -/
theorem fed_invite_auth (already : Bool) (invSt : Option FedMemberStatus) (rolePerm : Bool)
    (hJoin : canJoinFederation already true invSt rolePerm = true) :
    already = false ∧
    ∃ s, invSt = some s ∧ isActiveFedStatus s = true ∧ (s = .admin ∨ rolePerm = true) := by
  unfold canJoinFederation hasFedPermission at hJoin
  simp [Bool.and_eq_true] at hJoin
  rcases hJoin with ⟨hNotMember, hInv⟩
  refine ⟨hNotMember, ?_⟩
  cases invSt with
  | none => simp at hInv
  | some s =>
    refine ⟨s, rfl, ?_, ?_⟩
    · by_cases hAct : isActiveFedStatus s = true
      · exact hAct
      · simp [hAct] at hInv
    · by_cases hAct : isActiveFedStatus s = true
      · by_cases hAdm : s = .admin
        · exact Or.inl hAdm
        · simp [hAct, hAdm] at hInv
          exact Or.inr hInv
      · simp [hAct] at hInv

structure FedVoteEntry where
  status : FedMemberStatus
  power : Nat
  votedYes : Bool
  deriving Repr, DecidableEq

def memberEligiblePower (e : FedVoteEntry) : Nat :=
  if isActiveFedStatus e.status then e.power else 0

def memberYesPower (e : FedVoteEntry) : Nat :=
  if isActiveFedStatus e.status && e.votedYes then e.power else 0

def tallyEligiblePower : List FedVoteEntry → Nat
  | [] => 0
  | e :: rest => memberEligiblePower e + tallyEligiblePower rest

def tallyYesPower : List FedVoteEntry → Nat
  | [] => 0
  | e :: rest => memberYesPower e + tallyYesPower rest

/-- P-FEDGOV-01 (Voting): Pending and banned members contribute 0 voting power, and `yesPower ≤ totalEligiblePower` holds for every member list. -/
theorem fed_yes_le_elig (entries : List FedVoteEntry) (p : Nat) (v : Bool) :
    memberEligiblePower { status := .pending, power := p, votedYes := v } = 0 ∧
    memberEligiblePower { status := .banned, power := p, votedYes := v } = 0 ∧
    memberYesPower { status := .pending, power := p, votedYes := v } = 0 ∧
    memberYesPower { status := .banned, power := p, votedYes := v } = 0 ∧
    tallyYesPower entries ≤ tallyEligiblePower entries := by
  refine ⟨rfl, rfl, rfl, rfl, ?_⟩
  induction entries with
  | nil => simp [tallyYesPower, tallyEligiblePower]
  | cons e rest ih =>
    simp only [tallyYesPower, tallyEligiblePower]
    have hHead : memberYesPower e ≤ memberEligiblePower e := by
      unfold memberYesPower memberEligiblePower
      cases isActiveFedStatus e.status <;> cases e.votedYes <;> simp
    omega

-- ============================================================================
-- 4. FederationEngine Fail-Closed ACL, Wildcard Match & Peering Gate (P-FEDACL-01)
-- ============================================================================

/-- P-FEDACL-01 (Permissions): Non-members, `pending`, and `banned` members never hold any permission. -/
theorem fed_perm_active (rolePerm : Bool) :
    hasFedPermission none rolePerm = false ∧
    hasFedPermission (some .pending) rolePerm = false ∧
    hasFedPermission (some .banned) rolePerm = false := by
  exact ⟨rfl, rfl, rfl⟩

inductive ResourcePattern where
  | starAll
  | prefixWildcard (pref : List Nat)
  | exact (res : List Nat)
  deriving Repr, DecidableEq

def matchesResourcePattern (pat : ResourcePattern) (action : List Nat) : Bool :=
  match pat with
  | .starAll => true
  | .prefixWildcard pref => pref.isPrefixOf action
  | .exact res => decide (action = res)

/-- P-FEDACL-01 (Resource matching): Non-wildcard patterns require exact equality rather than prefix matching. -/
theorem fed_res_exact (res action : List Nat) :
    matchesResourcePattern (.exact res) action = true ↔ action = res := by
  unfold matchesResourcePattern
  simp

def checkPolicyModel (actorStatus : Option FedMemberStatus)
    (allowGuestAccess anyDenyMatches allRequireConditionsMet anyAllowConditionMet : Bool) : Bool :=
  let actorAdmitted :=
    match actorStatus with
    | some .banned => false
    | some .pending => false
    | some .member | some .moderator | some .admin => true
    | none => allowGuestAccess
  actorAdmitted && !anyDenyMatches && allRequireConditionsMet && anyAllowConditionMet

/-- P-FEDACL-01 (Fail-closed policy): Pending/banned actors, guests when `allowGuestAccess = false`, matching `deny` rules, and unmet `require` conditions always fail closed. -/
theorem fed_policy_closed (st : Option FedMemberStatus)
    (allowGuest hasDeny reqMet allowMet : Bool) :
    checkPolicyModel (some .pending) allowGuest hasDeny reqMet allowMet = false ∧
    checkPolicyModel (some .banned) allowGuest hasDeny reqMet allowMet = false ∧
    checkPolicyModel none false hasDeny reqMet allowMet = false ∧
    (checkPolicyModel st allowGuest true reqMet allowMet = false) ∧
    (checkPolicyModel st allowGuest hasDeny false allowMet = false) := by
  unfold checkPolicyModel
  refine ⟨by simp, by simp, by simp, ?_, ?_⟩
  · cases st with
    | none => simp
    | some s => cases s <;> simp
  · cases st with
    | none => simp
    | some s => cases s <;> simp

def canRespondPeeringAccept (targetLocallyManaged targetInboundEnabled actorHasRespondPerm : Bool) : Bool :=
  actorHasRespondPerm && (if targetLocallyManaged then targetInboundEnabled else true)

/-- P-FEDACL-01 (Peering): Accepting peering for a local target federation requires both actor permission and `federationInbound = true`. -/
theorem fed_peer_inbound (inboundOk permOk : Bool)
    (hAcc : canRespondPeeringAccept true inboundOk permOk = true) :
    permOk = true ∧ inboundOk = true := by
  unfold canRespondPeeringAccept at hAcc
  simp [Bool.and_eq_true] at hAcc
  exact hAcc

-- ============================================================================
-- 5. RPCClient Stream Buffer & Pending Request Caps (P-RPCBUF-01)
-- ============================================================================

structure RpcClientState where
  connected : Bool
  bufBytes : Nat
  pending : Nat
  deriving Repr, DecidableEq

def rpcCallStep (maxPending : Nat) (st : RpcClientState) : Option RpcClientState :=
  if st.connected && decide (st.pending < maxPending) then
    some { st with pending := st.pending + 1 }
  else
    none

def rpcDataStep (maxBuf : Nat) (st : RpcClientState) (chunkBytes : Nat) (hasNewline : Bool) :
    RpcClientState :=
  if !st.connected then
    { connected := false, bufBytes := 0, pending := 0 }
  else if decide (maxBuf < st.bufBytes + chunkBytes) then
    -- Overflow detected BEFORE string growth: clear buffer, destroy socket, reject all pending
    { connected := false, bufBytes := 0, pending := 0 }
  else if hasNewline then
    { connected := true, bufBytes := 0, pending := st.pending - 1 }
  else
    { connected := true, bufBytes := st.bufBytes + chunkBytes, pending := st.pending }

/-- P-RPCBUF-01: `rpcCallStep` never exceeds `maxPending`, and `rpcDataStep` never exceeds `maxBuf` while resetting `bufBytes = 0` and `pending = 0` on overflow. -/
theorem rpc_buf_pend (maxBuf maxPend chunk : Nat) (nl : Bool) (st : RpcClientState)
    (hBuf : st.bufBytes ≤ maxBuf) (hPend : st.pending ≤ maxPend) :
    (∀ st', rpcCallStep maxPend st = some st' → st'.pending ≤ maxPend ∧ st'.bufBytes ≤ maxBuf) ∧
    (rpcDataStep maxBuf st chunk nl).bufBytes ≤ maxBuf ∧
    (rpcDataStep maxBuf st chunk nl).pending ≤ maxPend ∧
    (st.connected = true → maxBuf < st.bufBytes + chunk →
      rpcDataStep maxBuf st chunk nl = { connected := false, bufBytes := 0, pending := 0 }) := by
  refine ⟨?_, ?_, ?_, ?_⟩
  · intro st' hCall
    unfold rpcCallStep at hCall
    by_cases hOk : (st.connected && decide (st.pending < maxPend)) = true
    · rw [if_pos hOk] at hCall
      simp at hCall
      subst hCall
      simp [Bool.and_eq_true] at hOk ⊢
      omega
    · rw [if_neg hOk] at hCall
      simp at hCall
  · unfold rpcDataStep
    by_cases hConn : (!st.connected) = true
    · rw [if_pos hConn]; simp
    · rw [if_neg hConn]
      by_cases hOver : decide (maxBuf < st.bufBytes + chunk) = true
      · rw [if_pos hOver]; simp
      · rw [if_neg hOver]
        simp only [decide_eq_true_eq] at hOver
        cases nl <;> simp <;> omega
  · unfold rpcDataStep
    by_cases hConn : (!st.connected) = true
    · rw [if_pos hConn]; simp
    · rw [if_neg hConn]
      by_cases hOver : decide (maxBuf < st.bufBytes + chunk) = true
      · rw [if_pos hOver]; simp
      · rw [if_neg hOver]
        cases nl <;> simp <;> omega
  · intro hC hGt
    unfold rpcDataStep
    have hOver : decide (maxBuf < st.bufBytes + chunk) = true := by
      simp only [decide_eq_true_eq]; exact hGt
    simp [hC, hOver]

-- ============================================================================
-- 6. A2ABridge Task Bounds, Non-Clobbering & Room Confinement (P-A2ABRIDGE-01)
-- ============================================================================

def resolveA2ARoom (defaultRoom : Nat) (allowedRooms : List Nat) (requestedRoom : Option Nat) : Nat :=
  match requestedRoom with
  | none => defaultRoom
  | some r => if allowedRooms.contains r then r else defaultRoom

/-- P-A2ABRIDGE-01 (Room confinement): Resolved `roomId` is confined to `defaultRoom` unless explicitly listed in `allowedRooms`. -/
theorem a2a_room_confine (defRoom : Nat) (allowed : List Nat) (req : Option Nat) :
    (resolveA2ARoom defRoom allowed req = defRoom ∨ resolveA2ARoom defRoom allowed req ∈ allowed) ∧
    (∀ r, req = some r → r ∉ allowed → resolveA2ARoom defRoom allowed req = defRoom) := by
  refine ⟨?_, ?_⟩
  · cases req with
    | none =>
      simp [resolveA2ARoom]
    | some r =>
      unfold resolveA2ARoom
      dsimp only
      by_cases hIn : r ∈ allowed
      · have hCont : allowed.contains r = true := by simpa [List.elem_eq_mem] using hIn
        rw [if_pos hCont]
        exact Or.inr hIn
      · have hCont : ¬(allowed.contains r = true) := by simpa [List.elem_eq_mem] using hIn
        rw [if_neg hCont]
        exact Or.inl rfl
  · intro r hReq hNotIn
    subst hReq
    unfold resolveA2ARoom
    dsimp only
    have hCont : ¬(allowed.contains r = true) := by simpa [List.elem_eq_mem] using hNotIn
    rw [if_neg hCont]

structure A2ATaskSlot where
  taskId : Nat
  sessionId : Nat
  active : Bool
  deriving Repr, DecidableEq

def findTaskSlot (slots : List A2ATaskSlot) (tid : Nat) : Option A2ATaskSlot :=
  match slots with
  | [] => none
  | s :: rest => if s.taskId = tid then some s else findTaskSlot rest tid

def evictOldestTerminal : List A2ATaskSlot → Option (List A2ATaskSlot)
  | [] => none
  | s :: rest =>
    if !s.active then some rest
    else match evictOldestTerminal rest with
         | some rest' => some (s :: rest')
         | none => none

theorem evict_length_pred (slots slots' : List A2ATaskSlot)
    (hEv : evictOldestTerminal slots = some slots') :
    slots'.length + 1 = slots.length := by
  induction slots generalizing slots' with
  | nil => simp [evictOldestTerminal] at hEv
  | cons s rest ih =>
    unfold evictOldestTerminal at hEv
    by_cases hTerm : (!s.active) = true
    · rw [if_pos hTerm] at hEv
      simp at hEv
      subst hEv
      simp
    · rw [if_neg hTerm] at hEv
      cases hRec : evictOldestTerminal rest with
      | none => rw [hRec] at hEv; simp at hEv
      | some rest' =>
        rw [hRec] at hEv
        simp at hEv
        subst hEv
        have hSub := ih rest' hRec
        simp
        omega

def eraseTaskSlot (slots : List A2ATaskSlot) (tid : Nat) : List A2ATaskSlot :=
  match slots with
  | [] => []
  | s :: rest =>
    if s.taskId = tid then eraseTaskSlot rest tid
    else s :: eraseTaskSlot rest tid

theorem length_erase_le (slots : List A2ATaskSlot) (tid : Nat) :
    (eraseTaskSlot slots tid).length ≤ slots.length := by
  induction slots with
  | nil => simp [eraseTaskSlot]
  | cons s rest ih =>
    unfold eraseTaskSlot
    by_cases hEq : s.taskId = tid
    · simp [hEq]; omega
    · simp [hEq]; omega

theorem length_erase_lt_of_find (slots : List A2ATaskSlot) (tid : Nat) (found : A2ATaskSlot)
    (hFind : findTaskSlot slots tid = some found) :
    (eraseTaskSlot slots tid).length < slots.length := by
  induction slots with
  | nil => simp [findTaskSlot] at hFind
  | cons s rest ih =>
    unfold findTaskSlot at hFind
    unfold eraseTaskSlot
    by_cases hEq : s.taskId = tid
    · simp [hEq]
      have hRest := length_erase_le rest tid
      omega
    · simp [hEq] at hFind ⊢
      have hSub := ih hFind
      omega

def a2aSendSlotModel (maxTasks : Nat) (slots : List A2ATaskSlot)
    (idLen : Nat) (hasPartsArray : Bool) (tid sess : Nat) : Option (List A2ATaskSlot) :=
  if decide (idLen = 0 ∨ 256 < idLen) || !hasPartsArray then
    none
  else
    let newSlot : A2ATaskSlot := { taskId := tid, sessionId := sess, active := true }
    match findTaskSlot slots tid with
    | some existing =>
      -- Reject if still active OR owned by a different session
      if existing.active || decide (existing.sessionId ≠ sess) then
        none
      else
        some (eraseTaskSlot slots tid ++ [newSlot])
    | none =>
      if decide (slots.length < maxTasks) then
        some (slots ++ [newSlot])
      else
        match evictOldestTerminal slots with
        | some trimmed => some (trimmed ++ [newSlot])
        | none => none

/-- P-A2ABRIDGE-01 (Bounds & non-clobbering): `a2aSendSlotModel` rejects invalid params, active duplicate IDs, cross-session duplicate IDs, and all-active full tables while keeping `slots'.length ≤ maxTasks`. -/
theorem a2a_task_bounds (maxTasks : Nat) (slots : List A2ATaskSlot)
    (idLen : Nat) (partsOk : Bool) (tid sess : Nat)
    (hBound : slots.length ≤ maxTasks) :
    (∀ existing, findTaskSlot slots tid = some existing →
      (existing.active = true ∨ existing.sessionId ≠ sess) →
      a2aSendSlotModel maxTasks slots idLen partsOk tid sess = none) ∧
    (∀ slots', a2aSendSlotModel maxTasks slots idLen partsOk tid sess = some slots' →
      1 ≤ idLen ∧ idLen ≤ 256 ∧ partsOk = true ∧ slots'.length ≤ maxTasks) := by
  refine ⟨?_, ?_⟩
  · intro existing hFind hConflict
    unfold a2aSendSlotModel
    by_cases hBad : (decide (idLen = 0 ∨ 256 < idLen) || !partsOk) = true
    · rw [if_pos hBad]
    · rw [if_neg hBad]
      dsimp only
      rw [hFind]
      dsimp only
      have hGuard : (existing.active || decide (existing.sessionId ≠ sess)) = true := by
        rcases hConflict with hAct | hSess
        · simp [hAct]
        · simp [hSess]
      rw [if_pos hGuard]
  · intro slots' hSend
    unfold a2aSendSlotModel at hSend
    by_cases hBad : (decide (idLen = 0 ∨ 256 < idLen) || !partsOk) = true
    · rw [if_pos hBad] at hSend; simp at hSend
    · rw [if_neg hBad] at hSend
      have hParams : 1 ≤ idLen ∧ idLen ≤ 256 ∧ partsOk = true := by
        cases hP : partsOk
        · simp [hP] at hBad
        · simp [hP] at hBad
          exact ⟨by omega, by omega, rfl⟩
      refine ⟨hParams.1, hParams.2.1, hParams.2.2, ?_⟩
      dsimp only at hSend
      cases hFind : findTaskSlot slots tid with
      | some existing =>
        rw [hFind] at hSend
        dsimp only at hSend
        by_cases hRej : (existing.active || decide (existing.sessionId ≠ sess)) = true
        · rw [if_pos hRej] at hSend; simp at hSend
        · rw [if_neg hRej] at hSend
          simp at hSend
          subst hSend
          have hLt := length_erase_lt_of_find slots tid existing hFind
          simp
          omega
      | none =>
        rw [hFind] at hSend
        dsimp only at hSend
        by_cases hUnder : decide (slots.length < maxTasks) = true
        · rw [if_pos hUnder] at hSend
          simp at hSend
          subst hSend
          simp only [decide_eq_true_eq] at hUnder
          simp
          omega
        · rw [if_neg hUnder] at hSend
          cases hEv : evictOldestTerminal slots with
          | none => rw [hEv] at hSend; simp at hSend
          | some trimmed =>
            rw [hEv] at hSend
            simp at hSend
            subst hSend
            have hEvLen := evict_length_pred slots trimmed hEv
            simp
            omega

#print axioms adapt_cors_exact
#print axioms adapt_cors_blocks_evil
#print axioms adapt_ipv6_ssrf
#print axioms adapt_reg_cap
#print axioms adapt_put_allow
#print axioms fed_invite_auth
#print axioms fed_yes_le_elig
#print axioms fed_perm_active
#print axioms fed_res_exact
#print axioms fed_policy_closed
#print axioms fed_peer_inbound
#print axioms rpc_buf_pend
#print axioms a2a_room_confine
#print axioms a2a_task_bounds

end WaveH2
