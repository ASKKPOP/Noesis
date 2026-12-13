/-
  P-FROZEN-GATE-01 & P-BRAIN-INGEST-01 — Portal frozen/banned route
  normalization and Brain batch ingest cross-Nous ownership guard.

  - P-FROZEN-GATE-01 (`grid/src/api/portal/check-frozen.ts`):
    `normalizePortalPath` strips query strings (`?`), fragments (`#`), and
    trailing slashes (`/`) before matching `PORTAL_ACTION_PATTERNS`. Therefore
    appending any `?query`, `#fragment`, trailing `/`, or `/?query` never
    changes `isPortalActionRoute`'s verdict.

  - P-BRAIN-INGEST-01 (`grid/src/api/routes/brain-wire.ts`):
    `POST /api/v1/brain/events/batch` accepts a batch iff every event carries
    `evt.brain_did = callerBrainDid`. Any batch containing even one spoofed
    cross-Nous event is rejected with HTTP 403 and ingests 0 rows.
-/

namespace FrozenAndBrainIngestGuards

-- ============================================================================
-- Part 1: P-FROZEN-GATE-01 — Portal Action Route Normalization
-- ============================================================================

def isPathChar (c : Char) : Bool :=
  c != '?' && c != '#'

def stripQueryAndFragment (cs : List Char) : List Char :=
  cs.takeWhile isPathChar

def stripTrailingSlashes (cs : List Char) : List Char :=
  (cs.reverse.dropWhile (· == '/')).reverse

def normalizePath (cs : List Char) : List Char :=
  stripTrailingSlashes (stripQueryAndFragment cs)

def isPortalAction (matcher : List Char → Bool) (url : List Char) : Bool :=
  matcher (normalizePath url)

theorem takeWhile_append_stop {α : Type} (p : α → Bool) (xs ys : List α) (x : α)
    (hx : p x = false) :
    (xs ++ x :: ys).takeWhile p = xs.takeWhile p := by
  induction xs with
  | nil =>
    simp [List.takeWhile, hx]
  | cons a as ih =>
    simp only [List.cons_append, List.takeWhile]
    cases h : p a
    · rfl
    · simp [ih]

theorem takeWhile_all_true {α : Type} (p : α → Bool) (xs : List α)
    (h : ∀ x ∈ xs, p x = true) :
    xs.takeWhile p = xs := by
  induction xs with
  | nil => rfl
  | cons a as ih =>
    have ha : p a = true := h a (List.mem_cons_self a as)
    have has : ∀ x ∈ as, p x = true := fun x hx => h x (List.mem_cons_of_mem a hx)
    simp [List.takeWhile, ha, ih has]

theorem stripQueryAndFragment_append_query (path q : List Char) :
    stripQueryAndFragment (path ++ '?' :: q) = stripQueryAndFragment path := by
  unfold stripQueryAndFragment
  exact takeWhile_append_stop isPathChar path q '?' (by decide)

theorem stripQueryAndFragment_append_fragment (path f : List Char) :
    stripQueryAndFragment (path ++ '#' :: f) = stripQueryAndFragment path := by
  unfold stripQueryAndFragment
  exact takeWhile_append_stop isPathChar path f '#' (by decide)

theorem stripTrailingSlashes_append_slash (path : List Char) :
    stripTrailingSlashes (path ++ ['/']) = stripTrailingSlashes path := by
  unfold stripTrailingSlashes
  simp [List.reverse_append, List.dropWhile]

/-- P-FROZEN-GATE-01: Appending any `?query` never changes `isPortalAction`. -/
theorem isPortalAction_query_invariant
    (matcher : List Char → Bool) (path q : List Char) :
    isPortalAction matcher (path ++ '?' :: q) = isPortalAction matcher path := by
  unfold isPortalAction normalizePath
  rw [stripQueryAndFragment_append_query]

/-- P-FROZEN-GATE-01: Appending any `#fragment` never changes `isPortalAction`. -/
theorem isPortalAction_fragment_invariant
    (matcher : List Char → Bool) (path f : List Char) :
    isPortalAction matcher (path ++ '#' :: f) = isPortalAction matcher path := by
  unfold isPortalAction normalizePath
  rw [stripQueryAndFragment_append_fragment]

/-- P-FROZEN-GATE-01: Appending a trailing `/` to a query/fragment-free path
    never changes `isPortalAction`. -/
theorem isPortalAction_trailing_slash_invariant
    (matcher : List Char → Bool) (path : List Char)
    (hclean : ∀ c ∈ path, isPathChar c = true) :
    isPortalAction matcher (path ++ ['/']) = isPortalAction matcher path := by
  unfold isPortalAction normalizePath stripQueryAndFragment
  have hcleanSlash : ∀ c ∈ path ++ ['/'], isPathChar c = true := by
    intro c hc
    cases List.mem_append.mp hc with
    | inl h => exact hclean c h
    | inr h =>
      have : c = '/' := List.mem_singleton.mp h
      subst this
      decide
  rw [takeWhile_all_true isPathChar (path ++ ['/']) hcleanSlash]
  rw [takeWhile_all_true isPathChar path hclean]
  rw [stripTrailingSlashes_append_slash]

/-- P-FROZEN-GATE-01: Appending `/?query` to a query/fragment-free path
    never changes `isPortalAction`. -/
theorem isPortalAction_slash_and_query_invariant
    (matcher : List Char → Bool) (path q : List Char)
    (hclean : ∀ c ∈ path, isPathChar c = true) :
    isPortalAction matcher (path ++ '/' :: '?' :: q) = isPortalAction matcher path := by
  have hsplit : path ++ '/' :: '?' :: q = (path ++ ['/']) ++ '?' :: q := by
    simp [List.append_assoc]
  rw [hsplit]
  rw [isPortalAction_query_invariant matcher (path ++ ['/']) q]
  exact isPortalAction_trailing_slash_invariant matcher path hclean

-- ============================================================================
-- Part 2: P-BRAIN-INGEST-01 — Cross-Nous Batch Ingest Ownership Guard
-- ============================================================================

structure WireEvent where
  idempotencyKey : String
  brainDid : String
  tick : Nat
  deriving Repr, DecidableEq

inductive BatchVerdict where
  | accepted (ingestedCount : Nat)
  | rejectedMismatch (ingestedCount : Nat)
  deriving Repr, DecidableEq

def allOwnedBy (callerBrainDid : String) (events : List WireEvent) : Bool :=
  events.all (fun e => e.brainDid == callerBrainDid)

def processBatch (callerBrainDid : String) (events : List WireEvent) : BatchVerdict :=
  if allOwnedBy callerBrainDid events then
    BatchVerdict.accepted events.length
  else
    BatchVerdict.rejectedMismatch 0

def ingestedRows : BatchVerdict → Nat
  | BatchVerdict.accepted n => n
  | BatchVerdict.rejectedMismatch n => n

theorem allOwnedBy_eq_true_iff (caller : String) (events : List WireEvent) :
    allOwnedBy caller events = true ↔ ∀ e ∈ events, e.brainDid = caller := by
  unfold allOwnedBy
  simp [List.all_eq_true]

/-- P-BRAIN-INGEST-01: Batch ingest accepts iff every event belongs to `caller`. -/
theorem processBatch_accepts_iff_all_owned
    (caller : String) (events : List WireEvent) :
    processBatch caller events = BatchVerdict.accepted events.length ↔
      ∀ e ∈ events, e.brainDid = caller := by
  unfold processBatch
  constructor
  · intro h
    cases hall : allOwnedBy caller events
    · simp [hall] at h
    · exact (allOwnedBy_eq_true_iff caller events).mp hall
  · intro hall
    have htrue : allOwnedBy caller events = true :=
      (allOwnedBy_eq_true_iff caller events).mpr hall
    simp [htrue]

/-- P-BRAIN-INGEST-01: Any batch containing a cross-Nous spoofed event is
    rejected with 0 rows ingested. -/
theorem processBatch_rejects_spoofed_zero_rows
    (caller : String) (events : List WireEvent)
    (hspoof : ∃ e ∈ events, e.brainDid ≠ caller) :
    processBatch caller events = BatchVerdict.rejectedMismatch 0 ∧
      ingestedRows (processBatch caller events) = 0 := by
  have hfalse : allOwnedBy caller events = false := by
    cases h : allOwnedBy caller events
    · rfl
    · exfalso
      have hall := (allOwnedBy_eq_true_iff caller events).mp h
      rcases hspoof with ⟨e, he, hne⟩
      exact hne (hall e he)
  unfold processBatch
  simp [hfalse, ingestedRows]

/-- P-BRAIN-INGEST-01: Whenever any rows are ingested, every event in the batch
    belongs to `caller`. -/
theorem processBatch_ingested_all_belong_to_caller
    (caller : String) (events : List WireEvent)
    (hpos : ingestedRows (processBatch caller events) > 0) :
    ∀ e ∈ events, e.brainDid = caller := by
  unfold processBatch at hpos
  cases h : allOwnedBy caller events
  · simp [h, ingestedRows] at hpos
  · exact (allOwnedBy_eq_true_iff caller events).mp h

#print axioms isPortalAction_query_invariant
#print axioms isPortalAction_fragment_invariant
#print axioms isPortalAction_trailing_slash_invariant
#print axioms isPortalAction_slash_and_query_invariant
#print axioms processBatch_accepts_iff_all_owned
#print axioms processBatch_rejects_spoofed_zero_rows
#print axioms processBatch_ingested_all_belong_to_caller

end FrozenAndBrainIngestGuards
