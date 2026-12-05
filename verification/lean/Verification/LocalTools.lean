/-
P-CHATTOOLS-01: the list of tools (D-MIND-16).
Models brain/src/noesis_brain/rpc/handler.py `local_tools` / `local_chat` and
brain-rs/server/src/brain.rs. The list and a chat turn are built from the same `offered`; the list is
a pure function of it, so reading it has nothing to change.
-/
namespace LocalTools

structure Tool where
  name : String
  kind : String
  description : String

def isOwn (own : List Tool) (n : String) : Bool := own.any (·.name == n)

/-- What a streamed chat turn offers the model: own tools, then the Grid's unshadowed ones. -/
def offered (hasTools : Bool) (own grid : List Tool) : List Tool :=
  if hasTools then own ++ grid.filter (fun g => !isOwn own g.name) else []

/-- What `GET /local/tools` lists. -/
def listing (hasTools : Bool) (own grid : List Tool) : List (String × String × String) :=
  (offered hasTools own grid).map fun t => (t.name, if isOwn own t.name then "own" else t.kind, t.description)

/-- P-CHATTOOLS-01: the list names what is offered, in order, with its descriptions. -/
theorem list_is_what_is_offered (h own grid) :
    (listing h own grid).map (fun l => (l.1, l.2.2)) = (offered h own grid).map (fun t => (t.name, t.description)) := by
  simp [listing, List.map_map, Function.comp_def]

/-- P-CHATTOOLS-01: a model without tools gets an empty list. -/
theorem no_tools_nothing_listed (own grid) : listing false own grid = [] := rfl

/-- P-CHATTOOLS-01: an own name is listed as own, whatever the Grid says about that name. -/
theorem own_name_is_own (h own grid) (l) (hl : l ∈ listing h own grid) (ho : isOwn own l.1 = true) :
    l.2.1 = "own" := by
  unfold listing at hl
  obtain ⟨t, _, rfl⟩ := List.mem_map.mp hl
  simp only at ho ⊢
  simp [ho]

/-- P-CHATTOOLS-01: a Grid tool an own tool shadows is not listed a second time. -/
theorem shadowed_not_offered (own grid : List Tool) (g : Tool) (ho : isOwn own g.name = true) :
    g ∉ grid.filter (fun g => !isOwn own g.name) := by
  simp [List.mem_filter, ho]

#print axioms list_is_what_is_offered
#print axioms no_tools_nothing_listed
#print axioms own_name_is_own
#print axioms shadowed_not_offered

end LocalTools
