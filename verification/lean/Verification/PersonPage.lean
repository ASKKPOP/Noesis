/-
  P-PERSON-01, P-SEARCH-02 — the admin site's person page (audit C3/C4, 2026-12-11).

  P-PERSON-01 models `readHumanDetail` in `grid/src/api/grid-manager/oversight-sources.ts`: from the
  Grid's registrations, sponsorships and tickets it keeps exactly the person's own (by the DID that
  filed, sponsors or sent them), and an account record carries no email. P-SEARCH-02 models
  `searchSystem` in `dashboard/src/lib/system-search.ts` as the kinds of hit it offers.
-/
namespace PersonPage

structure Owned where
  owner : String
  id : String
  deriving DecidableEq, Repr

def ownOf (did : String) (rows : List Owned) : List Owned := rows.filter (fun r => r.owner == did)

/-- P-PERSON-01: every row on a person's page is the person's own. -/
theorem own_only (did : String) (rows : List Owned) : ∀ r ∈ ownOf did rows, r.owner = did := by
  intro r h
  have := (List.mem_filter.mp h).2
  simpa using this

/-- P-PERSON-01: none of the person's rows is left out. -/
theorem own_complete (did : String) (rows : List Owned) : ∀ r ∈ rows, r.owner = did → r ∈ ownOf did rows := by
  intro r h ho
  exact List.mem_filter.mpr ⟨h, by simp [ho]⟩

/-- The account fields the page is sent; email is not one of them. -/
inductive Field where
  | did | wallet | region | joined
  deriving DecidableEq, Repr

def accountFields : List Field := [.did, .wallet, .region, .joined]

/-- P-PERSON-01: exactly four account fields go out (no email field exists to send). -/
theorem account_fields_four : accountFields.length = 4 := rfl

/-- What a query looks like to the search. -/
inductive Query where
  | person   -- did:noesis:human:…
  | otherId  -- any other did:…
  | wallet   -- 0x and 40 hex digits
  | text
  deriving DecidableEq, Repr

inductive Hit where
  | personPage | nousSearch | peopleSearch | menuPage
  deriving DecidableEq, Repr

def idHits : Query → List Hit
  | .person => [.personPage, .nousSearch, .peopleSearch]
  | .otherId => [.nousSearch, .peopleSearch]
  | .wallet => [.peopleSearch]
  | .text => []

/-- The search: the ID hits, then the menu pages whose name matches. -/
def search (q : Query) (menu : Nat) : List Hit := idHits q ++ List.replicate menu .menuPage

/-- P-SEARCH-02: a person ID opens that person's page first. -/
theorem person_first (menu : Nat) : (search .person menu).head? = some .personPage := rfl

/-- P-SEARCH-02: only a person ID offers a person page. -/
theorem person_page_only (q : Query) (menu : Nat) (h : Hit.personPage ∈ search q menu) : q = .person := by
  cases q <;> simp [search, idHits, List.mem_replicate] at h ⊢

/-- P-SEARCH-02: a wallet address searches People. -/
theorem wallet_searches_people (menu : Nat) : Hit.peopleSearch ∈ search .wallet menu := by
  simp [search, idHits]

end PersonPage

#print axioms PersonPage.own_only
#print axioms PersonPage.own_complete
#print axioms PersonPage.account_fields_four
#print axioms PersonPage.person_first
#print axioms PersonPage.person_page_only
#print axioms PersonPage.wallet_searches_people
