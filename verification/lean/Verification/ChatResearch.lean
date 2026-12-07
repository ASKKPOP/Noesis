/-
P-CHATRESEARCH-01: the built-in research tools in chat (owner 2026-12-06).
Models brain-rs/server/src/own_tools.rs `ChatTools` and brain/src/noesis_brain/tools/grid_catalog.py
`ToolSets(Stacked(own, research), grid)`, by tool name. Chat offers the own tools, then each research
tool no own tool names, then each Grid tool neither names; a call goes to the set its name belongs to,
own before research before Grid. (The owner's connectors, Rust only, sit between own and research and
are left out of the model.)
-/
namespace ChatResearch

inductive Source where
  | own
  | research
  | grid
  deriving DecidableEq, Repr

/-- The research tools a turn uses: those no own tool names. -/
def researchKept (own research : List String) : List String := research.filter (fun n => n ∉ own)

/-- What the model is offered. -/
def offered (own research grid : List String) : List String :=
  own ++ researchKept own research ++ grid.filter (fun n => n ∉ own ∧ n ∉ researchKept own research)

/-- Where a call by that name runs (and so its `kind`). -/
def route (own research : List String) (n : String) : Source :=
  if n ∈ own then .own else if n ∈ research then .research else .grid

/-- Each name is offered once. -/
theorem offered_nodup (own research grid : List String)
    (ho : own.Nodup) (hr : research.Nodup) (hg : grid.Nodup) : (offered own research grid).Nodup := by
  unfold offered
  have hr' : (researchKept own research).Nodup := List.Nodup.sublist (List.filter_sublist _) hr
  have hg' : (grid.filter (fun n => n ∉ own ∧ n ∉ researchKept own research)).Nodup :=
    List.Nodup.sublist (List.filter_sublist _) hg
  refine List.pairwise_append.mpr ⟨List.pairwise_append.mpr ⟨ho, hr', ?_⟩, hg', ?_⟩
  · intro a ha b hb hab
    subst hab
    simp only [researchKept, List.mem_filter, decide_eq_true_eq] at hb
    exact hb.2 ha
  · intro a ha b hb hab
    subst hab
    simp only [List.mem_filter, decide_eq_true_eq] at hb
    rcases List.mem_append.mp ha with h | h
    · exact hb.2.1 h
    · exact hb.2.2 h

/-- Nothing is lost: a name is offered exactly when some set has it. -/
theorem mem_offered (own research grid : List String) (n : String) :
    n ∈ offered own research grid ↔ n ∈ own ∨ n ∈ research ∨ n ∈ grid := by
  unfold offered researchKept
  by_cases h1 : n ∈ own <;> by_cases h2 : n ∈ research <;> simp [List.mem_filter, h1, h2]

/-- An own tool always runs as an own tool. -/
theorem route_own (own research : List String) (n : String) (h : n ∈ own) :
    route own research n = .own := by simp [route, h]

/-- A research tool no own tool names runs as a research tool, never on the Grid. -/
theorem route_research (own research : List String) (n : String) (h1 : n ∉ own) (h2 : n ∈ research) :
    route own research n = .research := by simp [route, h1, h2]

/-- An offered Grid tool (one neither an own nor a research tool names) runs on the Grid. -/
theorem route_grid (own research grid : List String) (n : String)
    (h : n ∈ grid.filter (fun n => n ∉ own ∧ n ∉ researchKept own research)) :
    route own research n = .grid := by
  simp only [List.mem_filter, decide_eq_true_eq, researchKept] at h
  have h2 : n ∉ research := fun hr => h.2.2 ⟨hr, h.2.1⟩
  simp [route, h.2.1, h2]

/-- Without research tools chat is as before (`ToolSets(own, grid)`). -/
theorem no_research (own grid : List String) :
    offered own [] grid = own ++ grid.filter (fun n => n ∉ own) := by
  simp [offered, researchKept]

/-- P-CHATRESEARCH-02: the app's badge for a chat act (`GridLifeText.kindBadge`). -/
def isGridKind (k : String) : Bool := k == "read" || k == "act"

def kindBadge (k : String) : String := if isGridKind k then "grid " ++ k else k

/-- A Grid catalog kind is shown as the Grid's. -/
theorem badge_grid (k : String) (h : isGridKind k = true) : kindBadge k = "grid " ++ k := by
  simp [kindBadge, h]

/-- Any other kind (own, research, connector) is shown as itself, never as the Grid's. -/
theorem badge_other (k : String) (h : isGridKind k = false) : kindBadge k = k := by
  simp [kindBadge, h]

/-- A research tool is never badged as the Grid's. -/
theorem research_not_grid : kindBadge "research" = "research" := by decide

end ChatResearch

#print axioms ChatResearch.offered_nodup
#print axioms ChatResearch.mem_offered
#print axioms ChatResearch.route_own
#print axioms ChatResearch.route_research
#print axioms ChatResearch.route_grid
#print axioms ChatResearch.no_research
#print axioms ChatResearch.badge_grid
#print axioms ChatResearch.badge_other
#print axioms ChatResearch.research_not_grid
