/-
  P-REGQUEUE-01, P-REGQUEUE-02 — the Nous registration review queue (audit C1, 2026-12-11).
  Model of `viewQueue` and `rejectReasonToSend` in `dashboard/src/lib/registration-queue.ts`.

  The queue opens on one tab (Waiting by default) and one page; a notification's `?request=<id>`
  brings that filing on screen, on its own tab unless the asked tab already holds it. A rejection
  is sent only with a reason the reviewer picked from the Grid's closed set.
-/
namespace RegistrationQueue

inductive Bucket where
  | waiting | polis | approved | rejected
  deriving DecidableEq, Repr

inductive Filter where
  | waiting | polis | approved | rejected | all
  deriving DecidableEq, Repr

structure Row where
  id : String
  bucket : Bucket
  deriving DecidableEq, Repr

def toFilter : Bucket → Filter
  | .waiting => .waiting
  | .polis => .polis
  | .approved => .approved
  | .rejected => .rejected

def inTab (f : Filter) (b : Bucket) : Bool :=
  f == .all || f == toFilter b

theorem inTab_toFilter (b : Bucket) : inTab (toFilter b) b = true := by
  cases b <;> rfl

def page {α : Type} (l : List α) (off k : Nat) : List α := (l.drop off).take k

/-- The tab, page start and rows on screen. `k` is the page size (≥ 1). -/
def view (rows : List Row) (f : Filter) (off : Nat) (focus : Option String) (k : Nat) : Filter × Nat × List Row :=
  match focus.bind (fun id => rows.find? (fun r => r.id == id)) with
  | some r =>
    let f' := if inTab f r.bucket then f else toFilter r.bucket
    let tab := rows.filter (fun x => inTab f' x.bucket)
    let off' := tab.findIdx (fun x => x.id == r.id) / k * k
    (f', off', page tab off' k)
  | none =>
    let tab := rows.filter (fun x => inTab f x.bucket)
    let last := if tab.length = 0 then 0 else (tab.length - 1) / k * k
    let off' := min (off / k * k) last
    (f, off', page tab off' k)

/-- P-REGQUEUE-01: every row on screen belongs to the tab shown. -/
theorem view_rows_match (rows : List Row) (f : Filter) (off : Nat) (focus : Option String) (k : Nat) :
    ∀ x ∈ (view rows f off focus k).2.2, inTab (view rows f off focus k).1 x.bucket = true := by
  intro x hx
  unfold view at *
  split at * <;>
  · simp only [page] at hx
    have h := List.mem_of_mem_drop (List.mem_of_mem_take hx)
    exact (List.mem_filter.mp h).2

/-- P-REGQUEUE-01: at most one page is on screen. -/
theorem view_len_le (rows : List Row) (f : Filter) (off : Nat) (focus : Option String) (k : Nat) :
    (view rows f off focus k).2.2.length ≤ k := by
  unfold view
  split <;> simp only [page, List.length_take] <;> exact Nat.min_le_left _ _

/-- The row at index `i` is on the page that starts at `i / k * k`. -/
theorem mem_page_of_index {α : Type} (l : List α) (i k : Nat) (hk : 0 < k) (hi : i < l.length) :
    l[i] ∈ page l (i / k * k) k := by
  have hs : i / k * k ≤ i := Nat.div_mul_le_self i k
  have hmod : i - i / k * k < k := by
    have := Nat.mod_add_div i k
    have hlt := Nat.mod_lt i hk
    rw [Nat.mul_comm] at this
    omega
  have hj : i - i / k * k < (l.drop (i / k * k)).length := by
    simp [List.length_drop]; omega
  have hjt : i - i / k * k < ((l.drop (i / k * k)).take k).length := by
    simp [List.length_take, List.length_drop]; omega
  have heq : ((l.drop (i / k * k)).take k)[i - i / k * k] = l[i] := by
    simp only [List.getElem_take, List.getElem_drop]
    congr 1
    omega
  unfold page
  rw [← heq]
  exact List.getElem_mem hjt

/-- P-REGQUEUE-01: a focused filing that is in the list is on screen. -/
theorem focus_shown (rows : List Row) (f : Filter) (off : Nat) (id : String) (k : Nat) (hk : 0 < k)
    (hin : ∃ r ∈ rows, r.id = id) :
    ∃ x ∈ (view rows f off (some id) k).2.2, x.id = id := by
  obtain ⟨r0, hr0, hid0⟩ := hin
  have hfind : (rows.find? (fun r => r.id == id)).isSome := by
    rw [List.find?_isSome]; exact ⟨r0, hr0, by simp [hid0]⟩
  obtain ⟨r, hr⟩ := Option.isSome_iff_exists.mp hfind
  have hrmem : r ∈ rows := List.mem_of_find?_eq_some hr
  have hrid' : r.id = id := by
    have h := List.find?_some hr
    simpa using h
  unfold view
  rw [Option.some_bind, hr]
  dsimp only
  generalize hf' : (if inTab f r.bucket then f else toFilter r.bucket) = f'
  have hmf : inTab f' r.bucket = true := by
    rw [← hf']; split
    · assumption
    · exact inTab_toFilter r.bucket
  generalize htab : rows.filter (fun x => inTab f' x.bucket) = tab
  have hrt : r ∈ tab := by rw [← htab]; exact List.mem_filter.mpr ⟨hrmem, hmf⟩
  have hex : ∃ x ∈ tab, (x.id == r.id) = true := ⟨r, hrt, by simp⟩
  have hlt : tab.findIdx (fun x => x.id == r.id) < tab.length := List.findIdx_lt_length_of_exists hex
  refine ⟨tab[tab.findIdx (fun x => x.id == r.id)], mem_page_of_index tab _ k hk hlt, ?_⟩
  have := List.findIdx_getElem (w := hlt)
  simp at this
  rw [this, hrid']

/-- The pre-screen rejection reasons the Grid accepts. -/
def reasons : List String := ["prescreen_operator_invalid", "prescreen_sybil", "prescreen_oath_invalid", "other"]

def reasonToSend (picked : Option String) : Option String :=
  match picked with
  | some p => if p ∈ reasons then some p else none
  | none => none

/-- P-REGQUEUE-02: a rejection is sent only with a reason the reviewer picked from the closed set. -/
theorem reason_sent_iff (picked : Option String) (s : String) :
    reasonToSend picked = some s ↔ picked = some s ∧ s ∈ reasons := by
  cases picked with
  | none => simp [reasonToSend]
  | some p =>
    by_cases h : p ∈ reasons
    · simp only [reasonToSend, h, if_true, Option.some.injEq]
      exact ⟨fun e => ⟨e, e ▸ h⟩, fun e => e.1⟩
    · have hn : reasonToSend (some p) = none := by simp [reasonToSend, h]
      rw [hn]
      constructor
      · intro e; cases e
      · rintro ⟨e, hs⟩; cases e; exact absurd hs h

/-- P-REGQUEUE-02: with nothing picked, no rejection is sent. -/
theorem no_pick_no_send : reasonToSend none = none := rfl

end RegistrationQueue

#print axioms RegistrationQueue.view_rows_match
#print axioms RegistrationQueue.view_len_le
#print axioms RegistrationQueue.focus_shown
#print axioms RegistrationQueue.reason_sent_iff
#print axioms RegistrationQueue.no_pick_no_send
