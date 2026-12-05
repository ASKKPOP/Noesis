/-
P-CONNRUN-02..04: what a loop with the owner's connectors offers the model, and what is said to be
running (D-MIND-13). Models brain-rs/src/mcp.rs `offered`, brain-rs/server/src/connectors.rs
`Session`, brain-rs/server/src/own_tools.rs `ChatTools::specs` and brain.rs `connector_status`.
Whether a name may be a tool's name is given (`usable`).
-/
namespace ConnectorRun

/-! ## What a search may add (P-CONNRUN-02, -04) -/

/-- `Session::execute`: a returned tool is kept when its name is usable and not kept already. -/
def keep (usable : String → Bool) (found : List String) (name : String) : List String :=
  if usable name && !found.contains name then found ++ [name] else found

/-- Everything one search returned, in order. -/
def keepAll (usable : String → Bool) (found returned : List String) : List String :=
  returned.foldl (keep usable) found

theorem keep_nodup (u found n) (h : found.Nodup) : (keep u found n).Nodup := by
  unfold keep
  split
  · rename_i hc
    simp only [Bool.and_eq_true, Bool.not_eq_true'] at hc
    have hn : n ∉ found := fun h => by
      have : found.contains n = true := List.elem_eq_true_of_mem h
      rw [hc.2] at this; cases this
    unfold List.Nodup
    rw [List.pairwise_append]
    refine ⟨h, by simp, ?_⟩
    intro a ha b hb heq
    simp at hb
    exact hn (hb ▸ heq ▸ ha)
  · exact h

/-- P-CONNRUN-04: no tool is offered twice, whatever the searches return. -/
theorem found_nodup (u returned) : ∀ found : List String, found.Nodup → (keepAll u found returned).Nodup := by
  induction returned with
  | nil => intro found h; exact h
  | cons n rest ih => intro found h; exact ih _ (keep_nodup u found n h)

theorem keep_mem (u found n x) (hx : x ∈ keep u found n) : x ∈ found ∨ (x = n ∧ u x = true) := by
  unfold keep at hx
  split at hx
  · rename_i hc
    simp only [Bool.and_eq_true] at hc
    rcases List.mem_append.mp hx with h | h
    · exact Or.inl h
    · simp at h; exact Or.inr ⟨h, h ▸ hc.1⟩
  · exact Or.inl hx

/-- P-CONNRUN-02, -04: a tool is offered only if it was offered before or a search returned it, and
    then only if its name is usable. -/
theorem found_only_returned (u returned) : ∀ (found : List String) (x : String),
    x ∈ keepAll u found returned → x ∈ found ∨ (x ∈ returned ∧ u x = true) := by
  induction returned with
  | nil => intro found x h; exact Or.inl h
  | cons n rest ih =>
    intro found x h
    rcases ih (keep u found n) x h with h1 | ⟨h1, hu⟩
    · rcases keep_mem u found n x h1 with h2 | ⟨h2, hu⟩
      · exact Or.inl h2
      · exact Or.inr ⟨by simp [h2], hu⟩
    · exact Or.inr ⟨List.mem_cons_of_mem _ h1, hu⟩

/-- P-CONNRUN-02: a new loop, which has searched nothing, offers no connector tool. -/
theorem new_loop_offers_none (u) : keepAll u [] [] = [] := rfl

/-! ## The whole list of a chat turn (P-CONNRUN-01, -04) -/

/-- `ChatTools::specs`: own tools, the Grid's that no own tool (or, with connectors, no connector
    name) shadows, then `ToolSearch` and what was found. `none`: no connectors. -/
def offered (own grid : List String) (connectorName : String → Bool) (conn : Option (List String)) : List String :=
  own ++ grid.filter (fun g => !own.contains g && !(conn.isSome && connectorName g)) ++ conn.getD []

/-- P-CONNRUN-01: without connectors the list is what it was before there were any. -/
theorem without_connectors_unchanged (own grid c) :
    offered own grid c none = own ++ grid.filter (fun g => !own.contains g) := by
  simp [offered]

/-- P-CONNRUN-04: with each part free of repeats and the connector's names its own, no name is
    offered twice. -/
theorem offered_nodup (own grid : List String) (isConn : String → Bool) (conn : List String)
    (ho : own.Nodup) (hg : grid.Nodup) (hc : conn.Nodup)
    (hown : ∀ n ∈ own, isConn n = false) (hconn : ∀ n ∈ conn, isConn n = true) :
    (offered own grid isConn (some conn)).Nodup := by
  unfold offered List.Nodup
  simp only [Option.isSome_some, Bool.true_and, Option.getD_some]
  rw [List.pairwise_append, List.pairwise_append]
  refine ⟨⟨ho, hg.filter _, ?_⟩, hc, ?_⟩
  · intro a ha b hb heq
    simp only [List.mem_filter, Bool.and_eq_true, Bool.not_eq_true'] at hb
    have : own.contains b = true := List.elem_eq_true_of_mem (heq ▸ ha)
    rw [hb.2.1] at this; cases this
  · intro a ha b hb heq
    have hbc := hconn b hb
    rcases List.mem_append.mp ha with h | h
    · rw [← heq, hown a h] at hbc; cases hbc
    · simp only [List.mem_filter, Bool.and_eq_true, Bool.not_eq_true'] at h
      rw [← heq, h.2.2] at hbc; cases hbc

/-! ## What is said to be running (P-CONNRUN-03) -/

/-- `connector_status`: each configured name, and whether the Brain has it up. -/
def status (configured up : List String) : List (String × Bool) :=
  configured.map (fun n => (n, up.contains n))

theorem status_names (configured up) : (status configured up).map Prod.fst = configured := by
  simp [status, Function.comp_def]

/-- P-CONNRUN-03: a name is said to be running exactly when it is up. -/
theorem running_iff_up (configured up) : ∀ x ∈ status configured up, (x.2 = true ↔ x.1 ∈ up) := by
  intro x hx
  simp only [status, List.mem_map] at hx
  obtain ⟨n, _, rfl⟩ := hx
  simp

#print axioms found_nodup
#print axioms found_only_returned
#print axioms new_loop_offers_none
#print axioms without_connectors_unchanged
#print axioms offered_nodup
#print axioms status_names
#print axioms running_iff_up

end ConnectorRun
