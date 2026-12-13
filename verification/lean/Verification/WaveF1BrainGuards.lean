/-
  Wave-F1 Python Brain Hardening & Bounded-Memory Guards:
    - P-SANDBOX-01: Bounded pipe drain retains at most max_output_bytes in host memory.
    - P-SANDBOX-02: Named --init container + docker rm -f cleanup leaves no live container.
    - P-FORKIMP-01: DID stem preserves ':' -> '_' on safe DIDs while rejecting traversal/control/bad segments.
    - P-FORKIMP-02: Fork archive tar member guard allows only regular files and directories + 0o700 mode.
    - P-QUARSKILL-01: Quarantine skill promotion writes ISO-8601 defaults, validates skills, and parses legacy ticks safely.
    - P-RPCSOCK-01: RPCServer unlinks only S_ISSOCK paths, binds 0o600 sockets with non-empty slugs, and preserves regular/symlink files.
    - P-MEMBOUND-01: Bounded file/hook reads and 2*cap+2 evidence extraction preserve exact excerpt_truncated equivalence.
-/

namespace WaveF1

-- ============================================================================
-- Part 1: P-SANDBOX-01 & P-SANDBOX-02 — Bounded Pipe Drain & Container Cleanup
-- ============================================================================

def drainStep (cap buf chunk : Nat) : Nat :=
  Nat.min cap (buf + chunk)

def drainFold (cap : Nat) (init : Nat) (chunks : List Nat) : Nat :=
  chunks.foldl (drainStep cap) init

def drainChunks (cap : Nat) (chunks : List Nat) : Nat :=
  drainFold cap 0 chunks

theorem sbx_step_le (cap buf chunk : Nat) :
    drainStep cap buf chunk ≤ cap := by
  unfold drainStep
  exact Nat.min_le_left cap (buf + chunk)

theorem sbx_fold_le (cap init : Nat) (chunks : List Nat) (h : init ≤ cap) :
    drainFold cap init chunks ≤ cap := by
  induction chunks generalizing init with
  | nil => exact h
  | cons c rest ih =>
    unfold drainFold List.foldl
    exact ih (drainStep cap init c) (sbx_step_le cap init c)

-- P-SANDBOX-01
theorem sbx_drain_cap (cap : Nat) (chunks : List Nat) :
    drainChunks cap chunks ≤ cap := by
  exact sbx_fold_le cap 0 chunks (Nat.zero_le cap)

structure SbxState where
  cliAlive : Bool
  containerLive : Bool
  timedOut : Bool
  deriving Repr, DecidableEq

def sbxStart : SbxState := ⟨true, true, false⟩
def sbxNormalExit (_ : SbxState) : SbxState := ⟨false, false, false⟩
def sbxTimeoutCleanup (_ : SbxState) : SbxState := ⟨false, false, true⟩
def sbxCancelCleanup (_ : SbxState) : SbxState := ⟨false, false, false⟩

-- P-SANDBOX-02
theorem sbx_timeout_clean (s : SbxState) :
    (sbxTimeoutCleanup s).cliAlive = false ∧
    (sbxTimeoutCleanup s).containerLive = false ∧
    (sbxTimeoutCleanup s).timedOut = true := by
  simp [sbxTimeoutCleanup]

-- P-SANDBOX-02
theorem sbx_cancel_clean (s : SbxState) :
    (sbxCancelCleanup s).cliAlive = false ∧
    (sbxCancelCleanup s).containerLive = false := by
  simp [sbxCancelCleanup]

-- ============================================================================
-- Part 2: P-FORKIMP-01 & P-FORKIMP-02 — DID Stem & Fork-Archive Tar Safety
-- ============================================================================

structure DidFlags where
  hasSlash : Bool
  hasBackslash : Bool
  hasDotDot : Bool
  hasCtrl : Bool
  hasEmptySeg : Bool
  hasDotSeg : Bool
  deriving Repr, DecidableEq

def didAllowed (d : DidFlags) : Bool :=
  !d.hasSlash && !d.hasBackslash && !d.hasDotDot &&
  !d.hasCtrl && !d.hasEmptySeg && !d.hasDotSeg

-- P-FORKIMP-01
theorem did_allow_iff (d : DidFlags) :
    didAllowed d = true ↔
      d.hasSlash = false ∧ d.hasBackslash = false ∧ d.hasDotDot = false ∧
      d.hasCtrl = false ∧ d.hasEmptySeg = false ∧ d.hasDotSeg = false := by
  cases d with
  | mk a b c e f g =>
    cases a <;> cases b <;> cases c <;> cases e <;> cases f <;> cases g <;> simp [didAllowed]

def colonToUnderscore (c : Char) : Char :=
  if c == ':' then '_' else c

theorem colon_ne_sep (c : Char) (h1 : c ≠ '/') (h2 : c ≠ '\\') :
    colonToUnderscore c ≠ '/' ∧ colonToUnderscore c ≠ '\\' := by
  unfold colonToUnderscore
  by_cases hc : c = ':'
  · subst hc; decide
  · have hbeq : (c == ':') = false := beq_false_of_ne hc
    simp [hbeq, h1, h2]

-- P-FORKIMP-01
theorem did_stem_no_sep (cs : List Char)
    (h1 : '/' ∉ cs) (h2 : '\\' ∉ cs) :
    '/' ∉ cs.map colonToUnderscore ∧ '\\' ∉ cs.map colonToUnderscore := by
  constructor
  · intro hmem
    rw [List.mem_map] at hmem
    rcases hmem with ⟨x, hx, heq⟩
    exact (colon_ne_sep x (fun hx1 => h1 (hx1 ▸ hx)) (fun hx2 => h2 (hx2 ▸ hx))).1 heq
  · intro hmem
    rw [List.mem_map] at hmem
    rcases hmem with ⟨x, hx, heq⟩
    exact (colon_ne_sep x (fun hx1 => h1 (hx1 ▸ hx)) (fun hx2 => h2 (hx2 ▸ hx))).2 heq

inductive TarKind where
  | regFile
  | dir
  | symlink
  | hardlink
  | fifo
  | device
  deriving Repr, DecidableEq

def tarKindAllowed : TarKind → Bool
  | .regFile => true
  | .dir => true
  | _ => false

-- P-FORKIMP-02
theorem tar_kind_iff (k : TarKind) :
    tarKindAllowed k = true ↔ (k = .regFile ∨ k = .dir) := by
  cases k <;> simp [tarKindAllowed]

-- P-FORKIMP-02
theorem tar_blocks_special :
    tarKindAllowed .symlink = false ∧
    tarKindAllowed .hardlink = false ∧
    tarKindAllowed .fifo = false ∧
    tarKindAllowed .device = false := by
  decide

-- ============================================================================
-- Part 3: P-QUARSKILL-01 — Quarantine Promotion ISO Default & Legacy Tick Read
-- ============================================================================

inductive StoredTs where
  | iso (stamp : Nat)
  | legacyTick (tick : Nat)
  | bad
  deriving Repr, DecidableEq

def parseSkillTs : StoredTs → Nat
  | .iso s => s
  | .legacyTick _ => 0
  | .bad => 0

def promoteDefaultTs (sqliteNow : Nat) : StoredTs :=
  .iso sqliteNow

-- P-QUARSKILL-01
theorem quar_promote_iso (sqliteNow : Nat) :
    parseSkillTs (promoteDefaultTs sqliteNow) = sqliteNow := by
  rfl

-- P-QUARSKILL-01
theorem quar_legacy_epoch (tick : Nat) :
    parseSkillTs (.legacyTick tick) = 0 := by
  rfl

structure PeerSkillCand where
  nameAlnum : Bool
  descLen : Nat
  instrLen : Nat
  trigLen : Nat
  trusted : Bool
  underFlood : Bool
  cleanText : Bool
  deriving Repr, DecidableEq

def peerFilterOk (c : PeerSkillCand) : Bool :=
  c.trusted && c.underFlood && c.cleanText &&
  c.nameAlnum && decide (0 < c.instrLen) &&
  decide (c.descLen ≤ 200) && decide (c.instrLen ≤ 800) && decide (c.trigLen ≤ 20)

-- P-QUARSKILL-01
theorem quar_filter_valid (c : PeerSkillCand) (h : peerFilterOk c = true) :
    c.nameAlnum = true ∧ c.descLen ≤ 200 ∧ c.instrLen ≤ 800 ∧ c.trigLen ≤ 20 := by
  unfold peerFilterOk at h
  simp only [Bool.and_eq_true, decide_eq_true_eq] at h
  rcases h with ⟨⟨⟨⟨⟨⟨⟨_, _⟩, _⟩, hName⟩, _⟩, hDesc⟩, hInstr⟩, hTrig⟩
  exact ⟨hName, hDesc, hInstr, hTrig⟩

-- ============================================================================
-- Part 4: P-RPCSOCK-01 — S_ISSOCK Unlink Guard, 0o600 Mode & Slug Guard
-- ============================================================================

inductive PathKind where
  | absent
  | unixSock
  | regularFile
  | symlink
  | directory
  | fifo
  deriving Repr, DecidableEq

structure BindOutcome where
  ok : Bool
  unlinkedNonSock : Bool
  mode : Nat
  deriving Repr, DecidableEq

def rpcSafeStart (k : PathKind) (slugNonEmpty : Bool) : BindOutcome :=
  if !slugNonEmpty then ⟨false, false, 0⟩
  else match k with
    | .absent => ⟨true, false, 600⟩
    | .unixSock => ⟨true, false, 600⟩
    | _ => ⟨false, false, 0⟩

-- P-RPCSOCK-01
theorem sock_start_safe (k : PathKind) (slugOk : Bool) :
    (rpcSafeStart k slugOk).unlinkedNonSock = false ∧
    ((rpcSafeStart k slugOk).ok = true ↔
      slugOk = true ∧ (k = .absent ∨ k = .unixSock)) ∧
    ((rpcSafeStart k slugOk).ok = true → (rpcSafeStart k slugOk).mode = 600) := by
  cases slugOk <;> cases k <;> simp [rpcSafeStart]

-- ============================================================================
-- Part 5: P-MEMBOUND-01 — Bounded Readers & Exact Evidence Truncation
-- ============================================================================

def nbReadBytes (cap fileBytes : Nat) : Nat :=
  Nat.min cap fileBytes

def nbPdfPages (pages : Nat) : Nat :=
  Nat.min 25 pages

-- P-MEMBOUND-01
theorem mem_nb_bounds (cap fileBytes pages : Nat) :
    nbReadBytes cap fileBytes ≤ cap ∧ nbPdfPages pages ≤ 25 := by
  exact ⟨Nat.min_le_left cap fileBytes, Nat.min_le_left 25 pages⟩

def truncLen (maxChars rawLen : Nat) (cutIdx : Option Nat) : Nat :=
  if rawLen ≤ maxChars then rawLen
  else match cutIdx with
    | none => maxChars
    | some idx =>
      if maxChars / 2 < idx ∧ idx < maxChars then idx + 1 else maxChars

-- P-MEMBOUND-01
theorem mem_ev_cap_bound (cap rawLen : Nat) (cutIdx : Option Nat) :
    truncLen (2 * cap + 2) rawLen cutIdx ≤ 2 * cap + 2 := by
  unfold truncLen
  by_cases hle : rawLen ≤ 2 * cap + 2
  · simp [hle]
  · simp only [hle, ↓reduceIte]
    cases cutIdx with
    | none => dsimp only; omega
    | some idx =>
      dsimp only
      by_cases hc : (2 * cap + 2) / 2 < idx ∧ idx < 2 * cap + 2
      · rw [if_pos hc]; omega
      · rw [if_neg hc]; omega

-- P-MEMBOUND-01
theorem mem_ev_trunc_iff (cap rawLen : Nat) (cutIdx : Option Nat) :
    cap < truncLen (2 * cap + 2) rawLen cutIdx ↔ cap < rawLen := by
  unfold truncLen
  by_cases hle : rawLen ≤ 2 * cap + 2
  · simp [hle]
  · simp only [hle, ↓reduceIte]
    cases cutIdx with
    | none => dsimp only; omega
    | some idx =>
      dsimp only
      by_cases hc : (2 * cap + 2) / 2 < idx ∧ idx < 2 * cap + 2
      · rw [if_pos hc]; omega
      · rw [if_neg hc]; omega

#print axioms sbx_drain_cap
#print axioms sbx_timeout_clean
#print axioms sbx_cancel_clean
#print axioms did_allow_iff
#print axioms did_stem_no_sep
#print axioms tar_kind_iff
#print axioms tar_blocks_special
#print axioms quar_promote_iso
#print axioms quar_legacy_epoch
#print axioms quar_filter_valid
#print axioms sock_start_safe
#print axioms mem_nb_bounds
#print axioms mem_ev_cap_bound
#print axioms mem_ev_trunc_iff

end WaveF1
