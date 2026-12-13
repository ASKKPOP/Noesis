/-
Grid catalog SSRF / dot-segment traversal guards and Edge middleware redirect guards (2026-12-13).
Properties: P-CATALOG-SSRF-01, P-EDGE-REDIRECT-01.

  brain/src/noesis_brain/tools/grid_catalog.py   _validate_catalog_path, relay_request, GridTools._get
  dashboard/src/lib/auth-site.ts                 isSystemHost, safeRedirectProto, buildSystemRedirectUrl
  dashboard/src/middleware.ts                    middleware
-/

namespace CatalogAndEdgeGuards

-- ── Part A: Grid Catalog SSRF & Dot-Segment Traversal (P-CATALOG-SSRF-01) ───

/-- True iff `c` is an ASCII control character or whitespace. -/
def isControlOrSpace (c : Char) : Bool :=
  c.toNat < 0x20 || c.toNat == 0x7F || c == ' ' || c == '\t' || c == '\n' || c == '\r'

/-- Split a list of characters on `'/'` into path segments. -/
def splitSlashAux : List Char → List Char → List (List Char)
  | [], cur => [cur.reverse]
  | c :: rest, cur =>
    if c == '/' then cur.reverse :: splitSlashAux rest []
    else splitSlashAux rest (c :: cur)

def splitSlash (s : List Char) : List (List Char) :=
  splitSlashAux s []

/-- True iff a path segment is `.` or `..`. -/
def isDotSegment (seg : List Char) : Bool :=
  seg == ['.'] || seg == ['.', '.']

/-- True iff a catalog path starts with a single `'/'`, has no `'\\'`, control/whitespace,
    and no `.` or `..` segments. Matches `_validate_catalog_path` in `grid_catalog.py`. -/
def validCatalogPath (p : List Char) : Bool :=
  match p with
  | '/' :: rest =>
    (match rest with
     | '/' :: _ => false
     | _ => true) &&
    p.all (fun c => c != '\\' && !isControlOrSpace c) &&
    (splitSlash p).all (fun seg => !isDotSegment seg)
  | _ => false

/-- True iff a rendered path parameter is non-empty, not `.` or `..`, and contains no `'/'` or `'\\'`. -/
def validPathParam (v : List Char) : Bool :=
  !v.isEmpty &&
  !isDotSegment v &&
  v.all (fun c => c != '/' && c != '\\')

/-- Model of netloc extraction when concatenating `baseNetloc` with a path `p`:
    only paths starting with a single `'/'` (and not `'//'` or `'@'`) preserve `baseNetloc`. -/
def resolvedNetloc (baseNetloc : String) (p : List Char) : Option String :=
  match p with
  | '/' :: '/' :: _ => none
  | '/' :: _ => some baseNetloc
  | _ => none

/-- P-CATALOG-SSRF-01: a validated catalog path always preserves `baseNetloc` (never empty,
    never starts with `@` or `//`). -/
theorem valid_catalog_path_preserves_netloc (baseNetloc : String) (p : List Char)
    (hv : validCatalogPath p = true) :
    resolvedNetloc baseNetloc p = some baseNetloc := by
  cases p with
  | nil => simp [validCatalogPath] at hv
  | cons c rest =>
    cases rest with
    | nil =>
      by_cases hc : c = '/'
      · subst hc; rfl
      · simp [validCatalogPath, hc] at hv
    | cons c2 rest2 =>
      by_cases hc : c = '/'
      · subst hc
        by_cases hc2 : c2 = '/'
        · subst hc2; simp [validCatalogPath] at hv
        · simp [resolvedNetloc, hc2]
      · simp [validCatalogPath, hc] at hv

/-- P-CATALOG-SSRF-01: a validated catalog path contains no `.` or `..` segment. -/
theorem valid_catalog_path_no_dot_segments (p : List Char)
    (hv : validCatalogPath p = true) :
    ∀ seg ∈ splitSlash p, seg ≠ ['.'] ∧ seg ≠ ['.', '.'] := by
  intro seg hmem
  cases p with
  | nil => simp [validCatalogPath] at hv
  | cons c rest =>
    by_cases hc : c = '/'
    · subst hc
      unfold validCatalogPath at hv
      simp only [Bool.and_eq_true] at hv
      have hseg := List.all_eq_true.mp hv.2 seg hmem
      simp only [isDotSegment, Bool.not_eq_true', Bool.or_eq_false_iff, beq_eq_false_iff_ne] at hseg
      exact hseg
    · simp [validCatalogPath, hc] at hv

/-- P-CATALOG-SSRF-01: a validated catalog path never contains `'\\'`. -/
theorem valid_catalog_path_no_backslash (p : List Char)
    (hv : validCatalogPath p = true) :
    '\\' ∉ p := by
  intro hmem
  cases p with
  | nil => simp [validCatalogPath] at hv
  | cons c rest =>
    by_cases hc : c = '/'
    · subst hc
      unfold validCatalogPath at hv
      simp only [Bool.and_eq_true] at hv
      have hall := List.all_eq_true.mp hv.1.2 '\\' hmem
      simp at hall
    · simp [validCatalogPath, hc] at hv

/-- P-CATALOG-SSRF-01: a validated path parameter is never `.`, never `..`, and has no `'/'` or `'\\'`. -/
theorem valid_path_param_safe (v : List Char) (hv : validPathParam v = true) :
    v ≠ [] ∧ v ≠ ['.'] ∧ v ≠ ['.', '.'] ∧ '/' ∉ v ∧ '\\' ∉ v := by
  unfold validPathParam at hv
  simp only [Bool.and_eq_true, Bool.not_eq_true', isDotSegment, Bool.or_eq_false_iff,
    beq_eq_false_iff_ne] at hv
  have hne : v ≠ [] := by
    intro h; subst h; simp at hv
  have hslash : '/' ∉ v := by
    intro hm
    have := List.all_eq_true.mp hv.2 '/' hm
    simp at this
  have hbs : '\\' ∉ v := by
    intro hm
    have := List.all_eq_true.mp hv.2 '\\' hm
    simp at this
  exact ⟨hne, hv.1.2.1, hv.1.2.2, hslash, hbs⟩

-- ── Part B: Edge Middleware Open Redirect Guard (P-EDGE-REDIRECT-01) ────────

inductive SafeProto where
  | http
  | https
  deriving DecidableEq

/-- Allowlist `X-Forwarded-Proto` strictly to `http` or `https`, falling back to `fallback`. -/
def safeRedirectProto (raw : String) (fallback : SafeProto) : SafeProto :=
  if raw == "http" then SafeProto.http
  else if raw == "https" then SafeProto.https
  else fallback

/-- True iff `c` is allowed in a strict DNS hostname (`[a-z0-9.-]`). -/
def isHostnameChar (c : Char) : Bool :=
  ('a' ≤ c && c ≤ 'z') || ('0' ≤ c && c ≤ '9') || c == '.' || c == '-'

/-- Strict system-host predicate matching `isSystemHost` in `auth-site.ts` (lowercased input):
    starts with `"system."`, has length > 7, and every character is in `[a-z0-9.-]`. -/
def isSystemHost (h : List Char) : Bool :=
  h.take 7 == ['s', 'y', 's', 't', 'e', 'm', '.'] &&
  h.length > 7 &&
  h.all isHostnameChar

structure RedirectUrl where
  proto : SafeProto
  host : List Char
  path : String
  deriving DecidableEq

/-- Build a same-host system redirect URL pinned to the request's own host. -/
def buildSystemRedirectUrl (reqHost : List Char) (reqProto : SafeProto) (rawFwdProto : String) :
    RedirectUrl :=
  { proto := safeRedirectProto rawFwdProto reqProto, host := reqHost, path := "/system" }

/-- Helper: if `isSystemHost h = true`, any character with `isHostnameChar c = false` is absent. -/
private theorem system_host_no_bad_char (h : List Char) (c : Char)
    (hs : isSystemHost h = true) (hbad : isHostnameChar c = false) : c ∉ h := by
  intro hm
  unfold isSystemHost at hs
  simp only [Bool.and_eq_true] at hs
  have hall := List.all_eq_true.mp hs.2 c hm
  rw [hbad] at hall
  contradiction

/-- P-EDGE-REDIRECT-01: a validated system host never contains `'@'`, `'/'`, `'#'`, or space. -/
theorem system_host_no_userinfo_or_delims (h : List Char) (hs : isSystemHost h = true) :
    '@' ∉ h ∧ '/' ∉ h ∧ '#' ∉ h ∧ ' ' ∉ h :=
  ⟨system_host_no_bad_char h '@' hs (by decide),
   system_host_no_bad_char h '/' hs (by decide),
   system_host_no_bad_char h '#' hs (by decide),
   system_host_no_bad_char h ' ' hs (by decide)⟩

/-- P-EDGE-REDIRECT-01: `safeRedirectProto` always yields `http` or `https`. -/
theorem safe_redirect_proto_is_allowlisted (raw : String) (fb : SafeProto) :
    safeRedirectProto raw fb = SafeProto.http ∨ safeRedirectProto raw fb = SafeProto.https := by
  unfold safeRedirectProto
  split
  · exact Or.inl rfl
  · split
    · exact Or.inr rfl
    · cases fb with
      | http => exact Or.inl rfl
      | https => exact Or.inr rfl

/-- P-EDGE-REDIRECT-01: `buildSystemRedirectUrl` always preserves `reqHost` and targets `/system`
    with an allowlisted protocol, regardless of `X-Forwarded-Proto`. -/
theorem redirect_preserves_origin_host (reqHost : List Char) (reqProto : SafeProto)
    (rawFwdProto : String) :
    let u := buildSystemRedirectUrl reqHost reqProto rawFwdProto
    u.host = reqHost ∧ u.path = "/system" ∧
    (u.proto = SafeProto.http ∨ u.proto = SafeProto.https) := by
  exact ⟨rfl, rfl, safe_redirect_proto_is_allowlisted rawFwdProto reqProto⟩

#print axioms valid_catalog_path_preserves_netloc
#print axioms valid_catalog_path_no_dot_segments
#print axioms valid_catalog_path_no_backslash
#print axioms valid_path_param_safe
#print axioms system_host_no_userinfo_or_delims
#print axioms safe_redirect_proto_is_allowlisted
#print axioms redirect_preserves_origin_host

end CatalogAndEdgeGuards
