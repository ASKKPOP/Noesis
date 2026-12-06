/-
The offline action queue of a Brain on a Grid (port piece P4 PR 9, 2026-12-06).
P-WIREQ-01 … P-WIREQ-05.

  brain/src/noesis_brain/wire/queue.py     `WireQueue.enqueue`, `mark_acked`
  brain/src/noesis_brain/wire/client.py    `post_actions`
  brain-rs/server/src/queue.rs             `WireQueue::enqueue`, `mark_acked`, `post_actions`

The kept rows are a list of keys, oldest first. Nothing here is about the file or the network; the property
tests run the real code, the TLA+ model (verification/tla/WireQueue.tla) has the interleavings. These are
statements about this model.

The queue CAN lose events, by design: `keep_drops_head_only` says what the cap removes (the oldest row), and
nothing in this file says a kept row is never lost.
-/

namespace WireQueue

/-- No key twice (`UNIQUE (idempotency_key)`). -/
def Distinct (q : List Nat) : Prop := q.Pairwise (· ≠ ·)

/-- At the cap the oldest row goes first. -/
def evict (cap : Nat) (q : List Nat) : List Nat := if cap ≤ q.length then q.tail else q

/-- The key is added unless it is already there (`INSERT OR IGNORE`). -/
def addUnique (q : List Nat) (k : Nat) : List Nat := if k ∈ q then q else q ++ [k]

/-- `enqueue`: evict first (even if the new key is then already kept), then add. -/
def keep (cap : Nat) (q : List Nat) (k : Nat) : List Nat := addUnique (evict cap q) k

theorem evict_sub (cap : Nat) (q : List Nat) : ∀ y ∈ evict cap q, y ∈ q := by
  intro y hy
  unfold evict at hy
  split at hy
  · exact List.mem_of_mem_tail hy
  · exact hy

theorem mem_addUnique_old (q : List Nat) (k x : Nat) (h : x ∈ q) : x ∈ addUnique q k := by
  unfold addUnique
  split
  · exact h
  · exact List.mem_append_left _ h

/-- `mark_acked` of the first `n` rows (`dequeue_batch n`, then delete what the Grid took). -/
def ack (q : List Nat) (n : Nat) : List Nat := q.drop n

/-- P-WIREQ-03: the queue never holds more than `cap` rows. -/
theorem keep_length_le (cap : Nat) (q : List Nat) (k : Nat) (hc : 0 < cap) (h : q.length ≤ cap) :
    (keep cap q k).length ≤ cap := by
  have hl : (evict cap q).length < cap := by
    unfold evict
    by_cases hf : cap ≤ q.length
    · simp only [hf, if_true, List.length_tail]; omega
    · simp only [hf, if_false]; omega
  unfold keep addUnique
  split
  · omega
  · simp; omega

/-- P-WIREQ-03: below the cap nothing is evicted. -/
theorem keep_below_cap (cap : Nat) (q : List Nat) (k : Nat) (h : q.length < cap) :
    ∀ x ∈ q, x ∈ keep cap q k := by
  intro x hx
  have hf : ¬ cap ≤ q.length := by omega
  have : evict cap q = q := by simp [evict, hf]
  unfold keep
  rw [this]
  exact mem_addUnique_old q k x hx

/-- P-WIREQ-03 / P-WIREQ-05: at the cap, every row but the oldest stays. -/
theorem keep_drops_head_only (cap : Nat) (q : List Nat) (k : Nat) (h : cap ≤ q.length) :
    ∀ x ∈ q.tail, x ∈ keep cap q k := by
  intro x hx
  have : evict cap q = q.tail := by simp [evict, h]
  unfold keep
  rw [this]
  exact mem_addUnique_old _ k x hx

/-- P-WIREQ-05: what is kept is what was there (but for the oldest at the cap) or the new key: nothing is invented. -/
theorem keep_only_old_or_new (cap : Nat) (q : List Nat) (k : Nat) :
    ∀ x ∈ keep cap q k, x ∈ q ∨ x = k := by
  intro x hx
  unfold keep addUnique at hx
  split at hx
  · exact Or.inl (evict_sub cap q x hx)
  · rcases List.mem_append.mp hx with h | h
    · exact Or.inl (evict_sub cap q x h)
    · exact Or.inr (List.mem_singleton.mp h)

/-- P-WIREQ-03: the new key is a kept row, whenever it is added. -/
theorem keep_new_is_last (cap : Nat) (q : List Nat) (k : Nat) :
    k ∈ keep cap q k := by
  unfold keep addUnique
  split
  · assumption
  · exact List.mem_append_right _ (List.mem_singleton.mpr rfl)

/-- P-WIREQ-01: a row the Grid took (one of the first `n`) is not in the queue after the ack, so it is not
sent again, as long as no key is twice in the queue. -/
theorem ack_removes (q : List Nat) (n : Nat) (hd : Distinct q) :
    ∀ x ∈ q.take n, x ∉ ack q n := by
  intro x hx hx2
  unfold ack at hx2
  have h := List.take_append_drop n q
  rw [← h] at hd
  have := List.pairwise_append.mp hd
  exact this.2.2 x hx x hx2 rfl

/-- P-WIREQ-01: an ack removes nothing but those rows. -/
theorem ack_keeps_rest (q : List Nat) (n : Nat) : ∀ x ∈ q.drop n, x ∈ ack q n := fun _ hx => hx

/-- The rows stay in the order they were kept (an ack removes a prefix). -/
theorem ack_is_suffix (q : List Nat) (n : Nat) : q = q.take n ++ ack q n := (List.take_append_drop n q).symm

/-- Both operations keep the keys distinct. -/
theorem keep_distinct (cap : Nat) (q : List Nat) (k : Nat) (hd : Distinct q) : Distinct (keep cap q k) := by
  have h1 : Distinct (evict cap q) := by
    unfold evict Distinct at *
    split
    · exact hd.sublist (List.tail_sublist q)
    · exact hd
  unfold keep addUnique Distinct at *
  split
  · exact h1
  · rename_i hk
    refine List.pairwise_append.mpr ⟨h1, List.pairwise_singleton _ _, ?_⟩
    intro a ha b hb
    have : b = k := List.mem_singleton.mp hb
    subst this
    intro hab
    exact hk (hab ▸ ha)

theorem ack_distinct (q : List Nat) (n : Nat) (hd : Distinct q) : Distinct (ack q n) :=
  hd.sublist (List.drop_sublist n q)

/-- What the Brain does with the Grid's answer to a live post (`none`: no answer, a transport error). -/
def kept : Option Nat → Bool
  | none => true
  | some s => decide (500 ≤ s)

/-- P-WIREQ-04: a transport error keeps the batch. -/
theorem transport_kept : kept none = true := rfl

/-- P-WIREQ-04: a 5xx keeps the batch. -/
theorem server_error_kept (s : Nat) (h : 500 ≤ s) : kept (some s) = true := by
  simp [kept, h]

/-- P-WIREQ-04: a 4xx is not kept: retrying will not fix it. -/
theorem client_error_not_kept (s : Nat) (h : s < 500) : kept (some s) = false := by
  simp [kept]; omega

/-- P-WIREQ-04: a 2xx is not kept. -/
theorem taken_not_kept (s : Nat) (h : 200 ≤ s ∧ s < 300) : kept (some s) = false :=
  client_error_not_kept s (by omega)

/-- What a program holds: the kept rows (in the file) and whether the last post was taken (in memory). -/
structure Prog where
  rows : List Nat
  online : Bool

/-- A restart forgets what was in memory and nothing in the file. -/
def restart (p : Prog) : Prog := { p with online := false }

/-- P-WIREQ-02: the rows survive a restart. -/
theorem restart_keeps_rows (p : Prog) : (restart p).rows = p.rows := rfl

end WireQueue

#print axioms WireQueue.keep_length_le
#print axioms WireQueue.keep_below_cap
#print axioms WireQueue.keep_drops_head_only
#print axioms WireQueue.keep_only_old_or_new
#print axioms WireQueue.keep_new_is_last
#print axioms WireQueue.ack_removes
#print axioms WireQueue.ack_keeps_rest
#print axioms WireQueue.ack_is_suffix
#print axioms WireQueue.keep_distinct
#print axioms WireQueue.ack_distinct
#print axioms WireQueue.transport_kept
#print axioms WireQueue.server_error_kept
#print axioms WireQueue.client_error_not_kept
#print axioms WireQueue.taken_not_kept
#print axioms WireQueue.restart_keeps_rows
