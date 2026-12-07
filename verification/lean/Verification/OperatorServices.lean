/-!
D-SITE-03, the admin site's operator services (2026-12-06): P-NOTIF-01, -02, -03, -04,
P-SUPPORT-01, -02, -03, P-SESS-01, -02, -03, P-SYSSET-01, -02, -03, -04.

  grid/src/operator-services/notification-kinds.ts  `NOTIFICATION_KINDS`, `isNotificationKind`
  grid/src/operator-services/notifications.ts       `viewFor`, `markRead`, `markAllRead`, dedupe
  grid/src/operator-services/support.ts              `TICKET_TRANSITIONS`, `addReply`, `setStatus`
  grid/src/operator-services/sessions.ts             `decideRevoke`, `othersOf`
  grid/src/operator-services/settings.ts             `parseSettingsPatch`, `changedKeys`
  grid/src/api/operator/operator-services.ts         the routes that join them

The decisions are modelled as the code makes them; interleavings of concurrent steps are the TLA+
models (verification/tla/SupportTicket.tla, OperatorSessions.tla, OperatorNotifications.tla,
SystemSettings.tla); the property tests run the real code.
-/

namespace OperatorServices

set_option linter.unusedSectionVars false

/-! ## P-NOTIF-01 — the NotificationKind registry -/

inductive Kind where
  | nousRegistrationFiled | inspectionRequested | supportTicketOpened
  | systemUserAdded | brainKeyRequested | gridStarted
deriving DecidableEq, Repr

def Kind.name : Kind → String
  | .nousRegistrationFiled => "nous_registration.filed"
  | .inspectionRequested => "inspection.requested"
  | .supportTicketOpened => "support.ticket_opened"
  | .systemUserAdded => "system_user.added"
  | .brainKeyRequested => "brain_key.requested"
  | .gridStarted => "grid.started"

def allKinds : List Kind :=
  [.nousRegistrationFiled, .inspectionRequested, .supportTicketOpened, .systemUserAdded, .brainKeyRequested, .gridStarted]

/-- `isNotificationKind` as a parser: the kind whose name it is, if any. -/
def Kind.ofName? (s : String) : Option Kind := allKinds.find? (fun k => k.name == s)

theorem allKinds_complete (k : Kind) : k ∈ allKinds := by
  cases k <;> simp [allKinds]

theorem allKinds_names_nodup : (allKinds.map Kind.name).Nodup := by decide

theorem ofName_name (k : Kind) : Kind.ofName? k.name = some k := by
  cases k <;> rfl

theorem ofName_sound (s : String) (k : Kind) (h : Kind.ofName? s = some k) : k.name = s := by
  have := List.find?_some h
  simpa using this

/-! ## P-NOTIF-02, -03 — lists, read state, read-all -/

section Notes
variable {I O : Type} [DecidableEq I] [DecidableEq O]

structure Note (I O : Type) where
  id : I
  kind : Kind
  to : Option O   -- none: every system user

def addressed (n : Note I O) (o : O) : Bool := n.to == none || n.to == some o
def listed (muted : List Kind) (o : O) (n : Note I O) : Bool := addressed n o && !(muted.contains n.kind)
def isRead (reads : List (I × O)) (o : O) (n : Note I O) : Bool := reads.contains (n.id, o)

/-- What the list counts as unread for `o` (unread_count is its length). -/
def unread (notes : List (Note I O)) (reads : List (I × O)) (muted : List Kind) (o : O) : List (Note I O) :=
  notes.filter (fun n => listed muted o n && !isRead reads o n)

/-- `markRead`: a row only for a notification addressed to the caller (else 404, nothing written;
    a muted one is accepted: it is the caller's). -/
def markRead (notes : List (Note I O)) (reads : List (I × O)) (o : O) (i : I) :
    Option (List (I × O)) :=
  if notes.any (fun n => n.id == i && addressed n o) then some ((i, o) :: reads) else none

/-- `markAllRead`: a row for every listed unread one; returns the rows and how many. -/
def markAll (notes : List (Note I O)) (reads : List (I × O)) (muted : List Kind) (o : O) : List (I × O) × Nat :=
  let fresh := unread notes reads muted o
  (fresh.map (fun n => (n.id, o)) ++ reads, fresh.length)

theorem unread_listed (notes : List (Note I O)) (reads muted) (o : O) (n : Note I O)
    (h : n ∈ unread notes reads muted o) : listed muted o n = true := by
  simp [unread, List.mem_filter] at h
  simp [h.2.1]

/-- P-NOTIF-03: after read-all nothing is unread for the caller. -/
theorem markAll_clears (notes : List (Note I O)) (reads muted) (o : O) :
    unread notes (markAll notes reads muted o).1 muted o = [] := by
  unfold markAll unread
  rw [List.filter_eq_nil_iff]
  intro n hn hp
  simp only [Bool.and_eq_true, Bool.not_eq_true'] at hp
  obtain ⟨hl, hr⟩ := hp
  have hmem : (n.id, o) ∈ (notes.filter (fun n => listed muted o n && !isRead reads o n)).map (fun n => (n.id, o)) ++ reads := by
    by_cases h : isRead reads o n = true
    · exact List.mem_append_right _ (by simpa [isRead] using h)
    · apply List.mem_append_left
      exact List.mem_map.mpr ⟨n, List.mem_filter.mpr ⟨hn, by simp [hl, h]⟩, rfl⟩
  have h2 : isRead ((notes.filter (fun n => listed muted o n && !isRead reads o n)).map (fun n => (n.id, o)) ++ reads) o n = true := by
    unfold isRead; exact List.contains_iff_mem.mpr hmem
  rw [h2] at hr
  contradiction

/-- P-NOTIF-03: read-all returns how many it marked: the caller's unread count before. -/
theorem markAll_count (notes : List (Note I O)) (reads muted) (o : O) :
    (markAll notes reads muted o).2 = (unread notes reads muted o).length := rfl

/-- P-NOTIF-03: mark read of a notification not addressed to the caller is refused (404). -/
theorem markRead_unaddressed (notes : List (Note I O)) (reads) (o : O) (i : I)
    (h : ∀ n ∈ notes, n.id = i → addressed n o = false) : markRead notes reads o i = none := by
  unfold markRead
  have : notes.any (fun n => n.id == i && addressed n o) = false := by
    rw [List.any_eq_false]
    intro n hn
    by_cases hi : n.id = i
    · simp [hi, h n hn hi]
    · simp [hi]
  simp [this]

theorem not_mem_map_other (l : List (Note I O)) (i : I) (o o' : O) (hne : o' ≠ o) :
    (i, o') ∉ l.map (fun x => (x.id, o)) := by
  intro hm
  obtain ⟨_, _, hx⟩ := List.mem_map.mp hm
  exact hne (Prod.mk.inj hx).2.symm

/-- P-NOTIF-02/03: one operator's read rows never change another operator's unread list. -/
theorem markRead_other (notes : List (Note I O)) (reads muted) (o o' : O) (i : I) (r)
    (hm : markRead notes reads o i = some r) (hne : o' ≠ o) :
    unread notes r muted o' = unread notes reads muted o' := by
  unfold markRead at hm
  split at hm
  · cases hm
    unfold unread
    apply List.filter_congr
    intro n _
    simp [isRead, List.contains_cons, hne]
  · cases hm

theorem markAll_other (notes : List (Note I O)) (reads muted muted') (o o' : O) (hne : o' ≠ o) :
    unread notes (markAll notes reads muted o).1 muted' o' = unread notes reads muted' o' := by
  unfold markAll unread
  apply List.filter_congr
  intro n _
  simp [isRead, List.contains_iff_mem, List.mem_append, not_mem_map_other _ _ _ _ hne]

/-- P-NOTIF-03: read-all writes no row for a muted kind, so it shows unread again once unmuted. -/
theorem markAll_skips_muted (notes : List (Note I O)) (reads muted) (o : O) (n : Note I O)
    (hk : n.kind ∈ muted) (hr : (n.id, o) ∉ reads) (huniq : ∀ m ∈ notes, m.id = n.id → m = n) :
    (n.id, o) ∉ (markAll notes reads muted o).1 := by
  unfold markAll unread
  simp only [List.mem_append, List.mem_map, List.mem_filter, not_or]
  refine ⟨?_, hr⟩
  rintro ⟨m, ⟨hm, hl⟩, he⟩
  have hid : m.id = n.id := (Prod.mk.inj he).1
  have := huniq m hm hid
  subst this
  simp [listed, List.contains_iff_mem, hk] at hl

/-- P-NOTIF-02: a muted kind is not listed. -/
theorem muted_hidden (muted : List Kind) (o : O) (n : Note I O) (h : n.kind ∈ muted) :
    listed muted o n = false := by
  simp [listed, List.contains_iff_mem, h]

end Notes

/-! ## P-NOTIF-04 — a dedupe key raises at most one notification per Grid -/

/-- `INSERT … ON DUPLICATE KEY UPDATE id = id` on (grid, dedupe_key): the stored keys after a raise. -/
def raiseKeys {D : Type} [DecidableEq D] (keys : List D) : Option D → List D × Bool
  | none => (keys, true)
  | some d => if d ∈ keys then (keys, false) else (d :: keys, true)

theorem raise_dedupes {D : Type} [DecidableEq D] (keys : List D) (d : D) (h : d ∈ keys) :
    raiseKeys keys (some d) = (keys, false) := by
  simp [raiseKeys, h]

theorem raise_keeps_nodup {D : Type} [DecidableEq D] (keys : List D) (k : Option D) (h : keys.Nodup) :
    (raiseKeys keys k).1.Nodup := by
  cases k with
  | none => simpa [raiseKeys]
  | some d =>
    by_cases hd : d ∈ keys
    · simpa [raiseKeys, hd]
    · simp only [raiseKeys, hd, if_false]
      exact List.nodup_cons.mpr ⟨hd, h⟩

/-! ## P-SUPPORT-01, -02 — the ticket lifecycle -/

inductive Status where
  | opened | closed
deriving DecidableEq, Repr

inductive Action where
  | reply | close | reopen
deriving DecidableEq, Repr

inductive Event where
  | replied | closed | reopened
deriving DecidableEq, Repr

inductive Verdict where
  | apply (next : Status) (e : Event)
  | same
  | refuse
deriving DecidableEq, Repr

/-- `TICKET_TRANSITIONS`. -/
def table : Status → Action → Verdict
  | .opened, .reply => .apply .opened .replied
  | .opened, .close => .apply .closed .closed
  | .opened, .reopen => .same
  | .closed, .reply => .refuse
  | .closed, .close => .same
  | .closed, .reopen => .apply .opened .reopened

structure Ticket where
  status : Status
  replies : Nat
  events : List Event

/-- One route step: `seen` is the status the route read; the write is the conditional statement
    (addReply: only while open; setStatus: only if still `seen`); an event only when it wrote. -/
def step (t : Ticket) (seen : Status) (a : Action) : Ticket :=
  match table seen a with
  | .apply next e =>
    match a with
    | .reply => if t.status = .opened then { t with replies := t.replies + 1, events := t.events ++ [e] } else t
    | _ => if t.status = seen then { t with status := next, events := t.events ++ [e] } else t
  | _ => t

def cnt (e : Event) : List Event → Nat
  | [] => 0
  | x :: xs => (if x = e then 1 else 0) + cnt e xs

theorem cnt_append (e : Event) (l : List Event) (x : Event) :
    cnt e (l ++ [x]) = cnt e l + (if x = e then 1 else 0) := by
  induction l with
  | nil => simp [cnt]
  | cons y ys ih => simp [cnt, ih]; omega

/-- The lifecycle invariant: closes and reopens alternate (a closed ticket was closed once more
    than reopened), and the replied events are exactly the stored replies. -/
def Inv (t : Ticket) : Prop :=
  cnt .closed t.events = cnt .reopened t.events + (if t.status = .closed then 1 else 0) ∧
  cnt .replied t.events = t.replies

theorem inv_init : Inv { status := .opened, replies := 0, events := [] } := by
  simp [Inv, cnt]

/-- P-SUPPORT-01/02: every step, however stale its read, keeps the invariant. -/
theorem step_inv (t : Ticket) (seen : Status) (a : Action) (h : Inv t) : Inv (step t seen a) := by
  obtain ⟨st, n, ev⟩ := t
  unfold Inv at h ⊢
  cases seen <;> cases a <;> cases st <;> simp_all [step, table, cnt_append]

def run (t : Ticket) : List (Status × Action) → Ticket
  | [] => t
  | (s, a) :: rest => run (step t s a) rest

theorem run_inv (t : Ticket) (l : List (Status × Action)) (h : Inv t) : Inv (run t l) := by
  induction l generalizing t with
  | nil => exact h
  | cons p rest ih => exact ih _ (step_inv t p.1 p.2 h)

/-- P-SUPPORT-01: a reply is stored only on an open ticket. -/
theorem reply_only_open (t : Ticket) (seen : Status) (a : Action)
    (h : (step t seen a).replies ≠ t.replies) : t.status = .opened ∧ a = .reply := by
  obtain ⟨st, n, ev⟩ := t
  cases seen <;> cases a <;> cases st <;> simp_all [step, table]

/-- P-SUPPORT-02: an event is appended exactly when the step wrote (status or a reply). -/
theorem event_iff_write (t : Ticket) (seen : Status) (a : Action) :
    (step t seen a).events ≠ t.events ↔ ((step t seen a).status ≠ t.status ∨ (step t seen a).replies ≠ t.replies) := by
  obtain ⟨st, n, ev⟩ := t
  cases seen <;> cases a <;> cases st <;> simp [step, table]

/-- P-SUPPORT-01: a reply to a ticket read as closed is refused (409 ticket_closed). -/
theorem closed_reply_refused : table .closed .reply = .refuse := rfl

/-- P-SUPPORT-01: closing a closed ticket or reopening an open one changes nothing. -/
theorem noops (t : Ticket) : step t .closed .close = t ∧ step t .opened .reopen = t := by
  simp [step, table]

/-- P-SUPPORT-01: a reply to a ticket that is closed when the write runs stores nothing, whatever
    the route read before (the 409, or a close that won the race). -/
theorem reply_closed_noop (t : Ticket) (seen : Status) (h : t.status = .closed) : step t seen .reply = t := by
  cases seen <;> simp [step, table, h]

/-- P-SUPPORT-03: a person's list (`listForPerson`) and their GET of one ticket. -/
def personList {T P : Type} [DecidableEq P] (owner : T → P) (tickets : List T) (p : P) : List T :=
  tickets.filter (fun t => owner t = p)

def personGet {T P : Type} [DecidableEq P] (owner : T → P) (t : Option T) (p : P) : Option T :=
  match t with
  | some x => if owner x = p then some x else none   -- another person's ticket: 404, as unknown
  | none => none

theorem personList_own {T P : Type} [DecidableEq P] (owner : T → P) (tickets : List T) (p : P) (t : T) :
    t ∈ personList owner tickets p ↔ t ∈ tickets ∧ owner t = p := by
  simp [personList, List.mem_filter]

theorem personGet_own {T P : Type} [DecidableEq P] (owner : T → P) (t : Option T) (p : P) (x : T)
    (h : personGet owner t p = some x) : owner x = p := by
  cases t with
  | none => simp [personGet] at h
  | some y =>
    simp only [personGet] at h
    split at h
    · cases h; assumption
    · cases h

/-! ## P-SESS-01..03 — revoking one's own sessions -/

section Sessions
variable {H P : Type} [DecidableEq H] [DecidableEq P]

inductive Revoke (H : Type) where
  | revoke (h : H)
  | notFound
  | ambiguous

/-- `decideRevoke`: the id names exactly one of the caller's own live sessions (by its prefix). -/
def decideRevoke (pre : H → P) (own : List H) (id : P) : Revoke H :=
  match own.filter (fun h => pre h == id) with
  | [] => .notFound
  | [h] => .revoke h
  | _ :: _ :: _ => .ambiguous

/-- P-SESS-02: a revoke ends one of the caller's own sessions, the one the id names. -/
theorem revoke_own (pre : H → P) (own : List H) (id : P) (h : H)
    (hd : decideRevoke pre own id = .revoke h) : h ∈ own ∧ pre h = id := by
  unfold decideRevoke at hd
  split at hd
  · cases hd
  · rename_i x hx
    cases hd
    have : h ∈ own.filter (fun h => pre h == id) := by rw [hx]; simp
    simp [List.mem_filter] at this
    exact this
  · cases hd

/-- The store's delete by id hash: every other session stays. -/
def revokeHash (store : List H) (h : H) : List H := store.filter (fun x => x ≠ h)

theorem revoke_keeps_others (store : List H) (h x : H) (hx : x ∈ store) (hne : x ≠ h) :
    x ∈ revokeHash store h := by
  simp [revokeHash, List.mem_filter, hx, hne]

theorem revoke_removes (store : List H) (h : H) : h ∉ revokeHash store h := by
  simp [revokeHash, List.mem_filter]

/-- `othersOf`: every own session but the request's own. -/
def othersOf (own : List H) (cur : Option H) : List H := own.filter (fun h => some h ≠ cur)

/-- P-SESS-03: revoke-others never ends the request's own session. -/
theorem others_not_current (own : List H) (c : H) : c ∉ othersOf own (some c) := by
  simp [othersOf, List.mem_filter]

/-- P-SESS-03: and it ends every other own one. -/
theorem others_complete (own : List H) (cur : Option H) (h : H) (hm : h ∈ own) (hne : some h ≠ cur) :
    h ∈ othersOf own cur := by
  simp [othersOf, List.mem_filter, hm, hne]

/-- P-SESS-01/03: the others are own sessions. -/
theorem others_own (own : List H) (cur : Option H) (h : H) (hm : h ∈ othersOf own cur) : h ∈ own := by
  simp [othersOf, List.mem_filter] at hm
  exact hm.1

end Sessions

/-! ## P-SYSSET-01..04 — system settings and preferences -/

inductive SKey where
  | maintenanceNotice | helpContact
deriving DecidableEq, Repr

def SKey.max : SKey → Nat
  | .maintenanceNotice => 280
  | .helpContact => 200

def SKey.ofName? : String → Option SKey
  | "maintenance_notice" => some .maintenanceNotice
  | "help_contact" => some .helpContact
  | _ => none

structure Settings where
  maintenanceNotice : String
  helpContact : String
deriving DecidableEq, Repr

def Settings.get (s : Settings) : SKey → String
  | .maintenanceNotice => s.maintenanceNotice
  | .helpContact => s.helpContact

def Settings.set (s : Settings) : SKey → String → Settings
  | .maintenanceNotice, v => { s with maintenanceNotice := v }
  | .helpContact, v => { s with helpContact := v }

def Settings.valid (s : Settings) : Prop := ∀ k, (s.get k).length ≤ k.max

def defaults : Settings := { maintenanceNotice := "", helpContact := "" }

theorem defaults_valid : defaults.valid := by
  intro k; cases k <;> simp [defaults, Settings.get, SKey.max]

inductive Parse where
  | ok (patch : List (SKey × String))
  | unknownSetting (name : String)
  | invalidSetting (k : SKey)

/-- `parseSettingsPatch` on the body's entries, in order: the first unknown key or bad value wins. -/
def parse : List (String × String) → Parse
  | [] => .ok []
  | (n, v) :: rest =>
    match SKey.ofName? n with
    | none => .unknownSetting n
    | some k =>
      if v.length ≤ k.max then
        match parse rest with
        | .ok p => .ok ((k, v) :: p)
        | r => r
      else .invalidSetting k

/-- P-SYSSET-01: an accepted patch has only registry keys, each within its bound. -/
theorem parse_ok_valid : ∀ (b : List (String × String)) (p : List (SKey × String)),
    parse b = .ok p → ∀ kv ∈ p, kv.2.length ≤ kv.1.max
  | [], p, h => by simp [parse] at h; subst h; simp
  | (n, v) :: rest, p, h => by
    simp only [parse] at h
    cases hk : SKey.ofName? n with
    | none => rw [hk] at h; cases h
    | some k =>
      rw [hk] at h
      simp only at h
      by_cases hv : v.length ≤ k.max
      · rw [if_pos hv] at h
        cases hr : parse rest with
        | ok p' =>
          rw [hr] at h
          simp only [Parse.ok.injEq] at h
          subst h
          intro kv hkv
          simp only [List.mem_cons] at hkv
          rcases hkv with rfl | hkv
          · exact hv
          · exact parse_ok_valid rest p' hr kv hkv
        | unknownSetting _ => rw [hr] at h; simp at h
        | invalidSetting _ => rw [hr] at h; simp at h
      · rw [if_neg hv] at h; cases h

/-- P-SYSSET-01: a body naming a key outside the registry is never accepted. -/
theorem parse_unknown_refused (n v : String) (rest : List (String × String)) (h : SKey.ofName? n = none) :
    parse ((n, v) :: rest) = .unknownSetting n := by
  simp [parse, h]

def apply (cur : Settings) (p : List (SKey × String)) : Settings :=
  p.foldl (fun s kv => s.set kv.1 kv.2) cur

theorem set_valid (s : Settings) (k : SKey) (v : String) (hs : s.valid) (hv : v.length ≤ k.max) :
    (s.set k v).valid := by
  intro k'
  cases k <;> cases k' <;> simp_all [Settings.set, Settings.get] <;> first | exact hs _ | skip
  all_goals (have := hs .maintenanceNotice; have := hs .helpContact; simp_all [Settings.get])

theorem apply_valid (cur : Settings) (p : List (SKey × String)) (hc : cur.valid)
    (hp : ∀ kv ∈ p, kv.2.length ≤ kv.1.max) : (apply cur p).valid := by
  induction p generalizing cur with
  | nil => exact hc
  | cons kv rest ih =>
    simp only [apply, List.foldl_cons]
    exact ih _ (set_valid _ _ _ hc (hp kv (by simp))) (fun x hx => hp x (by simp [hx]))

inductive Put where
  | forbidden          -- 403 super_user_required
  | refused            -- 400, nothing written
  | noop               -- 200 as is, no event
  | changed (s : Settings)  -- written, one event

/-- The PUT route: super users only; a refused body writes nothing; a no-op writes nothing. -/
def put (super : Bool) (cur : Settings) (b : List (String × String)) : Put :=
  if super = false then .forbidden
  else match parse b with
    | .ok p => if apply cur p = cur then .noop else .changed (apply cur p)
    | _ => .refused

def eventsOf : Put → Nat
  | .changed _ => 1
  | _ => 0

/-- P-SYSSET-02: only a super user changes the system settings. -/
theorem put_nonsuper (cur : Settings) (b : List (String × String)) : put false cur b = .forbidden := by
  simp [put]

theorem changed_needs_super (s : Bool) (cur n : Settings) (b) (h : put s cur b = .changed n) : s = true := by
  cases s
  · simp [put] at h
  · rfl

/-- P-SYSSET-01: stored settings stay within the registry's bounds. -/
theorem put_keeps_valid (s : Bool) (cur n : Settings) (b) (hc : cur.valid) (h : put s cur b = .changed n) :
    n.valid := by
  unfold put at h
  split at h
  · cases h
  · split at h
    · rename_i p hp
      split at h
      · cases h
      · cases h; exact apply_valid cur p hc (parse_ok_valid b p hp)
    · cases h

/-- P-SYSSET-03: one event exactly when something changed; a no-op appends none. -/
theorem event_iff_changed (s : Bool) (cur : Settings) (b) :
    eventsOf (put s cur b) = 1 ↔ ∃ n, put s cur b = .changed n ∧ n ≠ cur := by
  unfold put
  split
  · simp [eventsOf]
  · split
    · split
      · simp [eventsOf]
      · rename_i hne; simp [eventsOf]; exact hne
    · simp [eventsOf]

/-- P-SYSSET-04: a preferences PUT replaces only the caller's own row. -/
def putPrefs {O Pr : Type} [DecidableEq O] (m : O → Pr) (o : O) (p : Pr) : O → Pr :=
  fun o' => if o' = o then p else m o'

theorem putPrefs_other {O Pr : Type} [DecidableEq O] (m : O → Pr) (o o' : O) (p : Pr) (h : o' ≠ o) :
    putPrefs m o p o' = m o' := by
  simp [putPrefs, h]

theorem putPrefs_self {O Pr : Type} [DecidableEq O] (m : O → Pr) (o : O) (p : Pr) : putPrefs m o p o = p := by
  simp [putPrefs]

end OperatorServices

#print axioms OperatorServices.allKinds_complete
#print axioms OperatorServices.allKinds_names_nodup
#print axioms OperatorServices.ofName_name
#print axioms OperatorServices.ofName_sound
#print axioms OperatorServices.markAll_clears
#print axioms OperatorServices.markAll_count
#print axioms OperatorServices.markRead_unaddressed
#print axioms OperatorServices.markRead_other
#print axioms OperatorServices.markAll_other
#print axioms OperatorServices.markAll_skips_muted
#print axioms OperatorServices.muted_hidden
#print axioms OperatorServices.raise_dedupes
#print axioms OperatorServices.raise_keeps_nodup
#print axioms OperatorServices.step_inv
#print axioms OperatorServices.run_inv
#print axioms OperatorServices.reply_only_open
#print axioms OperatorServices.event_iff_write
#print axioms OperatorServices.closed_reply_refused
#print axioms OperatorServices.noops
#print axioms OperatorServices.reply_closed_noop
#print axioms OperatorServices.personList_own
#print axioms OperatorServices.personGet_own
#print axioms OperatorServices.revoke_own
#print axioms OperatorServices.revoke_keeps_others
#print axioms OperatorServices.revoke_removes
#print axioms OperatorServices.others_not_current
#print axioms OperatorServices.others_complete
#print axioms OperatorServices.others_own
#print axioms OperatorServices.defaults_valid
#print axioms OperatorServices.parse_ok_valid
#print axioms OperatorServices.parse_unknown_refused
#print axioms OperatorServices.put_nonsuper
#print axioms OperatorServices.changed_needs_super
#print axioms OperatorServices.put_keeps_valid
#print axioms OperatorServices.event_iff_changed
#print axioms OperatorServices.putPrefs_other
#print axioms OperatorServices.putPrefs_self
