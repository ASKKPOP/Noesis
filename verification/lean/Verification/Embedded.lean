/-
Model of dashboard/src/lib/portal-embedded.ts (isEmbeddedPortal) and of MapBrowser.page in
apps/nous-mac/Sources/NousMac/MapPane.swift, 2026-12-07 (D-EMBED-01): the Nous app shows a Portal
page as content only, and its Help rows open the Portal's own help pages.
P-EMBED-01: a page is embedded exactly when the user agent names the app or the query says embed=1.
P-HELP-01: a Help row's page keeps the Portal's scheme, host and port, takes the row's path and
carries no query or fragment. Nothing is bounded.
-/
namespace Embedded

/-- isEmbeddedPortal: `names` = the user agent contains "NousMac"; `embed` = the query's `embed` value. -/
def isEmbedded (names : Bool) (embed : Option String) : Bool :=
  names || embed == some "1"

theorem app_always_embedded (embed : Option String) : isEmbedded true embed = true := by
  simp [isEmbedded]

theorem embed_one_always_embedded (names : Bool) : isEmbedded names (some "1") = true := by
  simp [isEmbedded]

theorem otherwise_not_embedded (embed : Option String) (h : embed ≠ some "1") :
    isEmbedded false embed = false := by
  simp [isEmbedded, h]

structure Address where
  scheme : String
  host : String
  port : Option Nat
  path : String
  query : Option String
  fragment : Option String

/-- MapBrowser.page: the row's path on the Portal's own site, nothing else. -/
def page (path : String) (a : Address) : Address :=
  { a with path := path, query := none, fragment := none }

theorem page_same_site (p : String) (a : Address) :
    (page p a).scheme = a.scheme ∧ (page p a).host = a.host ∧ (page p a).port = a.port :=
  ⟨rfl, rfl, rfl⟩

theorem page_takes_path (p : String) (a : Address) : (page p a).path = p := rfl

theorem page_bare (p : String) (a : Address) : (page p a).query = none ∧ (page p a).fragment = none :=
  ⟨rfl, rfl⟩

end Embedded
