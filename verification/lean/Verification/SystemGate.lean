/-
  P-SYSGATE-01..05 — the administration site's sign-in gate (dashboard/src/lib/system-gate.ts).
  Model: a request path is classified into the kinds the system host serves (`admin` = /system[/…],
  `signin` = exact /portal/auth, `nextFile` = /_next/…, `staticFile` = one segment with an extension)
  or paths it refuses (`authApi` = /api/auth[/…] or /portal/auth/… OAuth subroutes, `other`).
  Whoami answers with an HTTP status (a Nat).
-/
namespace SystemGate

inductive PathKind where
  | admin | signin | nextFile | authApi | staticFile | other
  deriving DecidableEq, Repr

inductive Route where
  | pass
  | redirect (to : PathKind)
  deriving DecidableEq, Repr

inductive Gate where
  | inside | signIn | notOperator | unavailable
  deriving DecidableEq, Repr

/-- `systemHostServes` (revised P-SYSAUTH-03: OAuth `/api/auth` and `/portal/auth/*` subroutes are blocked). -/
def serves : PathKind → Bool
  | .authApi => false
  | .other => false
  | _ => true

/-- `systemHostRoute`: off the system host everything passes; on it, a served path passes and
    everything else goes to Home (an `admin` path). -/
def route (systemHost : Bool) (k : PathKind) : Route :=
  if !systemHost then .pass else if serves k then .pass else .redirect .admin

/-- `gateFromWhoami`. -/
def gate (status : Nat) : Gate :=
  if status = 200 then .inside
  else if status = 401 then .signIn
  else if status = 403 then .notOperator
  else .unavailable

/-- `signInHref`'s `next`: the admin page itself, or Home for any other path — an admin path either way. -/
def back (k : PathKind) : PathKind :=
  if k = .admin then k else .admin

/-- `afterSignIn` on the system host accepts admin paths only. -/
def afterSignInAccepts (k : PathKind) : Bool := k = .admin

/-- P-SYSGATE-01: off the system host the middleware changes nothing. -/
theorem off_host_passes (k : PathKind) : route false k = .pass := by
  simp [route]

/-- P-SYSGATE-02: on the system host a path passes exactly when it is served; the rest go to Home. -/
theorem on_host_pass_iff (k : PathKind) : route true k = .pass ↔ serves k = true := by
  cases k <;> simp [route, serves]

theorem on_host_redirect_home (k : PathKind) (t : PathKind) :
    route true k = .redirect t → t = .admin ∧ serves k = false := by
  cases k <;> simp [route, serves] <;> intro h <;> exact h.symm

/-- P-SYSGATE-03: no redirect loop — wherever the gate sends a request, that place passes. -/
theorem no_loop (h : Bool) (k t : PathKind) : route h k = .redirect t → route h t = .pass := by
  cases h <;> cases k <;> simp [route, serves] <;> intro e <;> subst e <;> rfl

/-- P-SYSGATE-04: the sign-in round trip comes back to an admin page that sign-in accepts and the
    host serves. -/
theorem round_trip (k : PathKind) (h : Bool) :
    afterSignInAccepts (back k) = true ∧ route h (back k) = .pass := by
  cases k <;> cases h <;> simp [back, afterSignInAccepts, route, serves]

/-- P-SYSGATE-05: the site is drawn only on a 200; 401 signs in; 403 is "not a system user". -/
theorem inside_iff (s : Nat) : gate s = .inside ↔ s = 200 := by
  unfold gate
  by_cases h200 : s = 200
  · simp [h200]
  · by_cases h401 : s = 401
    · simp [h401]
    · by_cases h403 : s = 403 <;> simp [h200, h401, h403]

theorem gate_401 : gate 401 = .signIn := by decide
theorem gate_403 : gate 403 = .notOperator := by decide

theorem gate_other (s : Nat) (a : s ≠ 200) (b : s ≠ 401) (c : s ≠ 403) : gate s = .unavailable := by
  simp [gate, a, b, c]


end SystemGate

#print axioms SystemGate.off_host_passes
#print axioms SystemGate.on_host_pass_iff
#print axioms SystemGate.on_host_redirect_home
#print axioms SystemGate.no_loop
#print axioms SystemGate.round_trip
#print axioms SystemGate.inside_iff
#print axioms SystemGate.gate_401
#print axioms SystemGate.gate_403
#print axioms SystemGate.gate_other
