/-
  P-SITEOPS-01..08 — the admin site's operations pages (D-SITE-03).

  * `record` is the snapshot parser's field reader (grid/src/operator-services/ops-status.ts,
    `record`): for each key the shape names, in the shape's order, read the object's own value for
    that key; a missing one fails the whole record. An object is a list of (key, value) pairs.
  * `answerFor` / `status` are the route's answer for the file and its gate
    (grid/src/operator-services/ops-status.ts `answerFor`; the operator_only gate).
  * `jsonBody` is status-snapshot.sh's `json_str` between its quotes: cut to 200 characters, drop
    control characters, escape \\ and \". `decode` is what a JSON reader does with those escapes.
  * `kept` / `deleted` are backup-mysql.sh's `prune_backups`: the backups newest first (the name is
    the time), keep the first `keep`, delete the rest. A name is modelled by its time, a Nat.
  * `replyVerdict` is the dashboard's `replyCheck` on the trimmed length (dashboard/src/lib/system-support.ts).
  * `settingsTabs` / `shownTab` are dashboard/src/lib/system-settings.ts.
-/
namespace SystemOps

-- ── P-SITEOPS-01/02 · the snapshot parser keeps only the shape's keys ─────────────────────────────

/-- `record(spec)(o)`: one pair per spec key, in spec order, or none when a key is missing. -/
def record {V : Type} : List String → List (String × V) → Option (List (String × V))
  | [], _ => some []
  | k :: ks, o =>
    match o.lookup k with
    | none => none
    | some v => (record ks o).map ((k, v) :: ·)

/-- P-SITEOPS-01: what comes out carries exactly the shape's keys, in its order — never another. -/
theorem record_keys {V : Type} (spec : List String) (o : List (String × V)) (out : List (String × V))
    (h : record spec o = some out) : out.map Prod.fst = spec := by
  induction spec generalizing out with
  | nil => simp [record] at h; subst h; rfl
  | cons k ks ih =>
    simp only [record] at h
    split at h
    · contradiction
    · cases hr : record ks o with
      | none => simp [hr] at h
      | some rest =>
        simp [hr] at h
        subst h
        simp [ih rest hr]

/-- P-SITEOPS-01: a key the shape does not name changes nothing, whatever its value (a planted secret). -/
theorem record_ignores {V : Type} (spec : List String) (o : List (String × V)) (k : String) (v : V)
    (hk : k ∉ spec) : record spec ((k, v) :: o) = record spec o := by
  induction spec with
  | nil => rfl
  | cons s ss ih =>
    have hs : s ≠ k := fun e => hk (e ▸ List.mem_cons_self s ss)
    have hrest : k ∉ ss := fun m => hk (List.mem_cons_of_mem s m)
    have hb : (s == k) = false := by simp [hs]
    have hl : ((k, v) :: o).lookup s = o.lookup s := by
      simp only [List.lookup, hb]
    simp only [record, hl, ih hrest]

/-- P-SITEOPS-02: when every key of the shape is there, the record reads (nothing is lost). -/
theorem record_complete {V : Type} (spec : List String) (o : List (String × V))
    (h : ∀ k ∈ spec, ∃ v, o.lookup k = some v) : ∃ out, record spec o = some out := by
  induction spec with
  | nil => exact ⟨[], rfl⟩
  | cons k ks ih =>
    obtain ⟨v, hv⟩ := h k (List.mem_cons_self k ks)
    obtain ⟨rest, hr⟩ := ih (fun k' m => h k' (List.mem_cons_of_mem k m))
    exact ⟨(k, v) :: rest, by simp [record, hv, hr]⟩

-- ── P-SITEOPS-03 · what the route answers ───────────────────────────────────────────────────────

def OPS_STATUS_MAX_BYTES : Nat := 262144

inductive Answer where
  | available | missing | unreadable
  deriving DecidableEq, Repr

/-- `answerFor`: no file → missing; above the size limit or not a version-1 snapshot → unreadable.
    A file is (its size in bytes, whether it parses as a snapshot). -/
def answerFor : Option (Nat × Bool) → Answer
  | none => .missing
  | some (bytes, parses) => if bytes > OPS_STATUS_MAX_BYTES then .unreadable else if parses then .available else .unreadable

/-- P-SITEOPS-03: a snapshot is answered exactly when there is a file, within the limit, that parses. -/
theorem available_iff (f : Option (Nat × Bool)) :
    answerFor f = .available ↔ ∃ b, f = some (b, true) ∧ b ≤ OPS_STATUS_MAX_BYTES := by
  cases f with
  | none => simp [answerFor]
  | some p =>
    obtain ⟨b, ok⟩ := p
    cases ok <;> by_cases h : b > OPS_STATUS_MAX_BYTES <;> simp [answerFor, h] <;> omega

/-- P-SITEOPS-03: "missing" means there is no file, and only that. -/
theorem missing_iff (f : Option (Nat × Bool)) : answerFor f = .missing ↔ f = none := by
  cases f with
  | none => simp [answerFor]
  | some p =>
    obtain ⟨b, ok⟩ := p
    cases ok <;> by_cases h : b > OPS_STATUS_MAX_BYTES <;> simp [answerFor, h]

/-- The operator_only gate in front of the route: no session 401, not a system user 403. -/
def status (signedIn operator : Bool) : Nat :=
  if !signedIn then 401 else if !operator then 403 else 200

/-- P-SITEOPS-03: only a signed-in system user is answered. -/
theorem served_only_to_operators (s o : Bool) : status s o = 200 ↔ s = true ∧ o = true := by
  cases s <;> cases o <;> simp [status]

-- ── P-SITEOPS-05 · the snapshot's texts ───────────────────────────────────────────────────────────

def TEXT_MAX : Nat := 200

/-- `tr -d '\000-\037\177'`. -/
def clean (s : List Char) : List Char := s.filter (fun c => !(c.toNat < 32 || c.toNat == 127))

/-- `sed 's/\\/\\\\/g; s/"/\\"/g'`. -/
def escape : List Char → List Char
  | [] => []
  | c :: rest => (if c = '\\' then ['\\', '\\'] else if c = '"' then ['\\', '"'] else [c]) ++ escape rest

/-- `json_str`, between its quotes. -/
def jsonBody (s : List Char) : List Char := escape (clean (s.take TEXT_MAX))

/-- A JSON reader's view of the escapes: `\x` reads as `x`. -/
def decode : List Char → List Char
  | '\\' :: c :: rest => c :: decode rest
  | c :: rest => c :: decode rest
  | [] => []

theorem decode_escape (s : List Char) : decode (escape s) = s := by
  induction s with
  | nil => rfl
  | cons c rest ih =>
    by_cases h1 : c = '\\'
    · subst h1; simp [escape, decode, ih]
    · by_cases h2 : c = '"'
      · subst h2; simp [escape, decode, ih]
      · simp only [escape, h1, h2, if_false, List.singleton_append]
        cases hr : escape rest with
        | nil => simp [decode, hr] at ih ⊢; exact ih
        | cons d ds =>
          rw [hr] at ih
          match c, h1 with
          | c, h1 => simp [decode, h1, ih]

/-- P-SITEOPS-05: the Grid reads back exactly the reported text, cut to 200, control characters dropped. -/
theorem snapshot_text_read_back (s : List Char) : decode (jsonBody s) = clean (s.take TEXT_MAX) :=
  decode_escape _

/-- P-SITEOPS-05: no control character reaches the snapshot (JSON forbids them raw). -/
theorem clean_no_control (s : List Char) : ∀ c ∈ clean s, ¬ (c.toNat < 32 ∨ c.toNat = 127) := by
  intro c hc
  simp [clean, List.mem_filter] at hc
  omega

-- ── P-SITEOPS-04 · backup retention ─────────────────────────────────────────────────────────────

/-- `prune_backups`: of the backups newest first, the first `keep` stay. -/
def kept (keep : Nat) (newestFirst : List Nat) : List Nat := newestFirst.take keep
/-- … and the rest are deleted. -/
def deleted (keep : Nat) (newestFirst : List Nat) : List Nat := newestFirst.drop keep

/-- P-SITEOPS-04: every backup is either kept or deleted, never both, never an invented one. -/
theorem kept_deleted_partition (keep : Nat) (ns : List Nat) : kept keep ns ++ deleted keep ns = ns :=
  List.take_append_drop keep ns

/-- P-SITEOPS-04: exactly min(n, keep) stay (the count the script prints). -/
theorem kept_count (keep : Nat) (ns : List Nat) : (kept keep ns).length = min keep ns.length :=
  List.length_take keep ns

/-- P-SITEOPS-04: newest first and no two alike → every kept backup is newer than every deleted one. -/
theorem kept_newest (keep : Nat) (ns : List Nat) (h : ns.Pairwise (· > ·)) :
    ∀ a ∈ kept keep ns, ∀ b ∈ deleted keep ns, a > b := by
  have h' : (kept keep ns ++ deleted keep ns).Pairwise (· > ·) := by
    rw [kept_deleted_partition]; exact h
  exact (List.pairwise_append.mp h').2.2

/-- P-SITEOPS-04: a second run keeps what the first kept (it deletes nothing more). -/
theorem prune_twice (keep : Nat) (ns : List Nat) : kept keep (kept keep ns) = kept keep ns := by
  simp [kept, List.take_take]

-- ── P-SITEOPS-08 · a file not of the script's own name is never deleted ────────────────────────────

/-- The script's own name, exactly `noesis-YYYYMMDD-HHMM.sql.gz` (backup-mysql.sh `BACKUP_NAME_RE`). -/
def ownName (s : List Char) : Bool :=
  s.take 7 == "noesis-".toList && ((s.drop 7).take 8).all Char.isDigit && (s.drop 15).take 1 == ['-'] &&
  ((s.drop 16).take 4).all Char.isDigit && s.drop 20 == ".sql.gz".toList && s.length == 27

/-- One prune of a folder: the own files in the given newest-first order, all but the first `keep`
    deleted; `order` only rearranges (every name it returns came from its input). -/
def survivors {α : Type} [DecidableEq α] (own : α → Bool) (order : List α → List α) (keep : Nat)
    (folder : List α) : List α :=
  folder.filter (fun f => !own f || !(((order (folder.filter own)).drop keep).contains f))

/-- P-SITEOPS-08: a file that is not the script's own survives every prune, whatever the order and `keep`. -/
theorem foreign_survives {α : Type} [DecidableEq α] (own : α → Bool) (order : List α → List α) (keep : Nat)
    (folder : List α) (f : α) (hf : f ∈ folder) (hown : own f = false) :
    f ∈ survivors own order keep folder := by
  simp [survivors, List.mem_filter, hf, hown]

/-- P-SITEOPS-08: whatever a prune deletes is one of the script's own files. -/
theorem deleted_are_own {α : Type} [DecidableEq α] (own : α → Bool) (order : List α → List α)
    (keep : Nat) (folder : List α) (f : α)
    (hf : f ∈ folder) (hgone : f ∉ survivors own order keep folder) : own f = true := by
  cases h : own f with
  | true => rfl
  | false => exact absurd (foreign_survives own order keep folder f hf h) hgone

/-- The hand-made safety dumps on the production host are not the script's own names. -/
theorem prod_dumps_foreign :
    ownName "noesis-pre-pqc-2026-12-06.sql.gz".toList = false ∧
    ownName "noesis-pre-auditfix-2026-12-06.sql.gz".toList = false ∧
    ownName "noesis_grid-pre-106-202612070752.sql.gz".toList = false ∧
    ownName "pre-pqc-p3-2026-12-07.sql.gz".toList = false := by
  decide

/-- P-SITEOPS-08 on the production folder: those dumps survive any prune by the script's own name. -/
theorem prod_dump_survives (order : List (List Char) → List (List Char)) (keep : Nat) (folder : List (List Char))
    (hf : "noesis-pre-pqc-2026-12-06.sql.gz".toList ∈ folder) :
    "noesis-pre-pqc-2026-12-06.sql.gz".toList ∈ survivors ownName order keep folder :=
  foreign_survives ownName order keep folder _ hf prod_dumps_foreign.1

/-- A nightly dump's name is the script's own. -/
theorem nightly_is_own : ownName "noesis-20261207-0310.sql.gz".toList = true := by decide

-- ── P-SITEOPS-06 · the reply box ────────────────────────────────────────────────────────────────

inductive ReplyVerdict where
  | ok | empty | tooLong
  deriving DecidableEq, Repr

def REPLY_MAX : Nat := 4000

/-- `replyCheck` on the trimmed length: empty first, then too long, else ok. -/
def replyVerdict (len : Nat) : ReplyVerdict :=
  if len = 0 then .empty else if len > REPLY_MAX then .tooLong else .ok

/-- P-SITEOPS-06: the box allows Send exactly when the Grid takes the reply (1 ≤ length ≤ 4000). -/
theorem reply_ok_iff (len : Nat) : replyVerdict len = .ok ↔ 1 ≤ len ∧ len ≤ REPLY_MAX := by
  unfold replyVerdict
  by_cases h0 : len = 0
  · simp [h0]
  · by_cases h1 : len > REPLY_MAX
    · simp [h0, h1]
    · simp [h0, h1, REPLY_MAX] at h1 ⊢; omega

-- ── P-SITEOPS-07 · Settings sections ────────────────────────────────────────────────────────────

inductive Tab where
  | profile | preferences | sessions | system
  deriving DecidableEq, Repr

def settingsTabs (superUser : Bool) : List Tab :=
  if superUser then [.profile, .preferences, .sessions, .system] else [.profile, .preferences, .sessions]

/-- `shownTab` once the path's name is read (an alias resolved, an unknown name is `none`). -/
def shownTab (superUser : Bool) (asked : Option Tab) : Tab :=
  match asked with
  | some t => if t ∈ settingsTabs superUser then t else .profile
  | none => .profile

/-- P-SITEOPS-07: the System section is listed exactly for a super user. -/
theorem system_iff_super (su : Bool) : Tab.system ∈ settingsTabs su ↔ su = true := by
  cases su <;> simp [settingsTabs]

/-- P-SITEOPS-07: the section shown is always one the user may see. -/
theorem shown_visible (su : Bool) (asked : Option Tab) : shownTab su asked ∈ settingsTabs su := by
  cases su <;> cases asked with
  | none => simp [shownTab, settingsTabs]
  | some t => cases t <;> simp [shownTab, settingsTabs]

/-- P-SITEOPS-07: a system user who is not a super user is never shown System, whatever the path asks. -/
theorem nonsuper_never_system (asked : Option Tab) : shownTab false asked ≠ .system := by
  intro h
  have := shown_visible false asked
  rw [h] at this
  exact absurd ((system_iff_super false).mp this) (by decide)

end SystemOps

#print axioms SystemOps.record_keys
#print axioms SystemOps.record_ignores
#print axioms SystemOps.record_complete
#print axioms SystemOps.foreign_survives
#print axioms SystemOps.deleted_are_own
#print axioms SystemOps.prod_dumps_foreign
#print axioms SystemOps.nightly_is_own
#print axioms SystemOps.prod_dump_survives
#print axioms SystemOps.available_iff
#print axioms SystemOps.missing_iff
#print axioms SystemOps.served_only_to_operators
#print axioms SystemOps.snapshot_text_read_back
#print axioms SystemOps.clean_no_control
#print axioms SystemOps.kept_deleted_partition
#print axioms SystemOps.kept_count
#print axioms SystemOps.kept_newest
#print axioms SystemOps.prune_twice
#print axioms SystemOps.reply_ok_iff
#print axioms SystemOps.system_iff_super
#print axioms SystemOps.shown_visible
#print axioms SystemOps.nonsuper_never_system
