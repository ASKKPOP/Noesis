/-
The system site signs in by email only (D-SITE-01, operator 2026-12-05). P-SYSAUTH-01..02.

  dashboard/src/lib/auth-site.ts   `authOptions`, `afterSignIn`

Statements about this model; dashboard/src/lib/auth-site.property.test.ts runs the real code.
A host is reduced to whether it is the system site; a `next` path to its kind.
-/
namespace SystemAuth

structure Options where
  google : Bool
  apple  : Bool
  wallet : Bool
  join   : Bool
  deriving DecidableEq

def authOptions (system : Bool) : Options :=
  { google := !system, apple := false, wallet := !system, join := !system }

/-- What kind of path `?next=` holds. -/
inductive Next where
  | none | portal | systemPath | other
  deriving DecidableEq

inductive Dest where
  | given (n : Next) | portalHome | systemHome
  deriving DecidableEq

def afterSignIn (n : Next) (system : Bool) : Dest :=
  match n with
  | .portal => if !system then .given .portal else .systemHome
  | .systemPath => if system then .given .systemPath else .portalHome
  | _ => if system then .systemHome else .portalHome

/-- An internal place for this site: a /portal path off the system site, a /system path on the system site. -/
def internal (system : Bool) : Dest → Bool
  | .given .portal => !system
  | .given .systemPath => system
  | .given _ => false
  | .portalHome => !system
  | .systemHome => system

/-- P-SYSAUTH-01: on the system site no way in but email. -/
theorem system_email_only : authOptions true = { google := false, apple := false, wallet := false, join := false } := rfl

/-- P-SYSAUTH-01: any other site offers every way in that works. -/
theorem other_sites_working_ways : authOptions false = { google := true, apple := false, wallet := true, join := true } := rfl

/-- P-SYSAUTH-01: Apple is offered on no site while the Grid cannot complete it. -/
theorem apple_nowhere (s : Bool) : (authOptions s).apple = false := rfl

/-- P-SYSAUTH-02: the destination is always internal for the site. -/
theorem dest_internal (n : Next) (s : Bool) : internal s (afterSignIn n s) = true := by
  cases n <;> cases s <;> rfl

/-- P-SYSAUTH-02: a /system path is honoured only on the system site. -/
theorem system_path_only_on_system (s : Bool) :
    afterSignIn .systemPath s = .given .systemPath ↔ s = true := by
  cases s <;> simp [afterSignIn]

/-- P-SYSAUTH-02: a foreign or missing next lands on the site's own start page. -/
theorem foreign_goes_home (s : Bool) (n : Next) (h : n = .none ∨ n = .other) :
    afterSignIn n s = if s then .systemHome else .portalHome := by
  rcases h with rfl | rfl <;> rfl

end SystemAuth
