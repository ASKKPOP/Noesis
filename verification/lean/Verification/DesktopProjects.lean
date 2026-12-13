namespace DesktopProjects

structure Session where
  origin : String
  account : String
  generation : Nat
  deriving DecidableEq

structure Request where
  origin : String
  account : Option String
  method : String
  path : String
  followsRedirects : Bool

structure Detail where
  board : String
  owner : Bool
  head : String
  firstRevision : Option String

def boards : String := "/api/v1/portal/project-boards"

-- P-DESKTOPPROJECT-01. Requests are bound to the pane's exact session generation.
def privateRequest (active : Option Session) (pane : Session) (method path : String) : Option Request :=
  if active = some pane then some ⟨pane.origin, some pane.account, method, path, false⟩ else none

def detailRequest (active : Option Session) (pane : Session) (visible : List String) (id : String) :
    Option Request :=
  if id ∈ visible then privateRequest active pane "GET" (boards ++ "/" ++ id) else none

def ownerHead (detail : Detail) : Bool :=
  detail.owner && decide (detail.firstRevision = some detail.head)

def schedule (detail : Detail) (enabled current : Bool) : Option (String × String) :=
  if ownerHead detail && (enabled != current) then
    some (boards ++ "/" ++ detail.board ++ "/schedule", detail.head)
  else none

def readers (detail : Detail) (validHumanDid : Bool) : Option String :=
  if detail.owner && validHumanDid then some (boards ++ "/" ++ detail.board ++ "/readers") else none

theorem private_request_current (active : Option Session) (pane : Session) (method path : String)
    (out : Request) (h : privateRequest active pane method path = some out) :
    active = some pane ∧ out = ⟨pane.origin, some pane.account, method, path, false⟩ := by
  unfold privateRequest at h
  split at h
  · exact ⟨by assumption, (Option.some.inj h).symm⟩
  · contradiction

theorem detail_is_listed (active : Option Session) (pane : Session) (visible : List String)
    (id : String) (out : Request) (h : detailRequest active pane visible id = some out) :
    id ∈ visible ∧ active = some pane ∧ out.path = boards ++ "/" ++ id := by
  by_cases listed : id ∈ visible
  · have boundSession := private_request_current active pane "GET" (boards ++ "/" ++ id) out
      (by simpa [detailRequest, listed] using h)
    exact ⟨listed, boundSession.1, by rw [boundSession.2]⟩
  · simp [detailRequest, listed] at h

theorem schedule_uses_current_head (detail : Detail) (enabled current : Bool) (path revision : String)
    (h : schedule detail enabled current = some (path, revision)) :
    detail.owner = true ∧ detail.firstRevision = some revision ∧ revision = detail.head ∧
    path = boards ++ "/" ++ detail.board ++ "/schedule" ∧ enabled ≠ current := by
  unfold schedule at h
  split at h
  · rename_i allowed
    have guard : detail.owner = true ∧ detail.firstRevision = some detail.head ∧ enabled ≠ current :=
      by simpa [ownerHead, Bool.and_eq_true, and_assoc] using allowed
    have ids := Option.some.inj h
    cases ids
    exact ⟨guard.1, guard.2.1, rfl, rfl, guard.2.2⟩
  · contradiction

theorem readers_owner_only (detail : Detail) (validHumanDid : Bool) (path : String)
    (h : readers detail validHumanDid = some path) :
    detail.owner = true ∧ validHumanDid = true ∧ path = boards ++ "/" ++ detail.board ++ "/readers" := by
  unfold readers at h
  split at h
  · rename_i allowed
    have guard : detail.owner = true ∧ validHumanDid = true := by simpa using allowed
    exact ⟨guard.1, guard.2, (Option.some.inj h).symm⟩
  · contradiction

-- P-DESKTOPPROJECT-02. The official evidence read carries no account or write authorization.
def evidence (pane : Session) : Request := ⟨pane.origin, none, "GET", "/api/v1/research/eia", false⟩

def confirm (active : Option Session) (pane : Session) (preview explicit validQuestion : Bool)
    (revisionOf : Option Detail) : Option (Request × Option (String × String)) := do
  if preview && explicit && validQuestion then
    let request ← privateRequest active pane "POST" boards
    match revisionOf with
    | none => some (request, none)
    | some detail => if ownerHead detail then some (request, some (detail.board, detail.head)) else none
  else none

theorem evidence_is_unsigned (pane : Session) :
    evidence pane = ⟨pane.origin, none, "GET", "/api/v1/research/eia", false⟩ := rfl

theorem confirm_after_preview (active : Option Session) (pane : Session) (preview explicit validQuestion : Bool)
    (revisionOf : Option Detail) (request : Request) (parent : Option (String × String))
    (h : confirm active pane preview explicit validQuestion revisionOf = some (request, parent)) :
    preview = true ∧ explicit = true ∧ validQuestion = true ∧ active = some pane ∧
    request = ⟨pane.origin, some pane.account, "POST", boards, false⟩ := by
  by_cases guard : preview && explicit && validQuestion
  · have confirmed : preview = true ∧ explicit = true ∧ validQuestion = true :=
      by simpa [Bool.and_eq_true, and_assoc] using guard
    cases hr : privateRequest active pane "POST" boards with
    | none => simp [confirm, guard, hr] at h
    | some bound =>
      have boundSession := private_request_current active pane "POST" boards bound hr
      have same : bound = request := by
        cases revisionOf with
        | none =>
          have exactPair : bound = request ∧ none = parent := by simpa [confirm, guard, hr] using h
          exact exactPair.1
        | some detail =>
          by_cases owner : ownerHead detail
          · have exactPair : bound = request ∧ some (detail.board, detail.head) = parent :=
              by simpa [confirm, guard, hr, owner] using h
            exact exactPair.1
          · simp [confirm, guard, hr, owner] at h
      exact ⟨confirmed.1, confirmed.2.1, confirmed.2.2, boundSession.1, same ▸ boundSession.2⟩
  · simp [confirm, guard] at h

theorem append_uses_current_head (active : Option Session) (pane : Session) (preview explicit validQuestion : Bool)
    (detail : Detail) (request : Request) (parent : Option (String × String))
    (h : confirm active pane preview explicit validQuestion (some detail) = some (request, parent)) :
    detail.owner = true ∧ detail.firstRevision = some detail.head ∧ parent = some (detail.board, detail.head) := by
  by_cases guard : preview && explicit && validQuestion
  · cases hr : privateRequest active pane "POST" boards with
    | none => simp [confirm, guard, hr] at h
    | some bound =>
      by_cases owned : ownerHead detail
      · have head : detail.owner = true ∧ detail.firstRevision = some detail.head :=
          by simpa [ownerHead, Bool.and_eq_true] using owned
        have exactPair : bound = request ∧ some (detail.board, detail.head) = parent :=
          by simpa [confirm, guard, hr, owned] using h
        exact ⟨head.1, head.2, exactPair.2.symm⟩
      · simp [confirm, guard, hr, owned] at h
  · simp [confirm, guard] at h

#print axioms private_request_current
#print axioms detail_is_listed
#print axioms schedule_uses_current_head
#print axioms readers_owner_only
#print axioms evidence_is_unsigned
#print axioms confirm_after_preview
#print axioms append_uses_current_head

end DesktopProjects
