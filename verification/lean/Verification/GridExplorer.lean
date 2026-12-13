namespace GridExplorer

-- P-DIRECT-02. Model the local gateway and the authenticated Grid operation it selects.
def pathOf : String → Option String
  | "genesis" => some "/api/v1/grid/status"
  | "civic-map" => some "/api/v1/civic-map/state"
  | "polis" => some "/api/v1/polis/bills"
  | "marketplace" => some "/api/v1/market/listings"
  | "library" => some "/api/v1/library/entries"
  | _ => none

structure GridRead where
  origin : String
  path : String
  method : String
  bearer : Bool
  query : String
  followsRedirects : Bool

def forward (authorized : Bool) (link : Option String) (method slug _query : String) :
    Option GridRead := do
  if authorized && (method == "GET") then
    let origin ← link
    let path ← pathOf slug
    some ⟨origin, path, "GET", true, "", false⟩
  else none

theorem only_authorized_fixed_read (authorized : Bool) (link : Option String)
    (method slug query : String) (out : GridRead)
    (h : forward authorized link method slug query = some out) :
    authorized = true ∧ method = "GET" ∧ link = some out.origin ∧
    pathOf slug = some out.path ∧ out.method = "GET" ∧
    out.bearer = true ∧ out.query = "" ∧ out.followsRedirects = false := by
  unfold forward at h
  split at h
  · rename_i allowed
    have gate : authorized = true ∧ method = "GET" := by simpa using allowed
    cases link with
    | none => simp at h
    | some origin =>
      cases hp : pathOf slug with
      | none => simp [hp] at h
      | some path =>
        simp [hp] at h
        subst out
        exact ⟨gate.1, gate.2, rfl, rfl, rfl, rfl, rfl, rfl⟩
  · contradiction

theorem refused_input_sends_nothing (authorized : Bool) (link : Option String)
    (method slug query : String)
    (h : authorized = false ∨ link = none ∨ method ≠ "GET" ∨ pathOf slug = none) :
    forward authorized link method slug query = none := by
  rcases h with h | h | h | h <;> simp [forward, h]

theorem caller_query_ignored (authorized : Bool) (link : Option String)
    (method slug first second : String) :
    forward authorized link method slug first = forward authorized link method slug second := rfl

#print axioms only_authorized_fixed_read
#print axioms refused_input_sends_nothing
#print axioms caller_query_ignored

end GridExplorer
