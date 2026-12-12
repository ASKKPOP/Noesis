/-
  P-INBOX-01 — Portal Inbox aggregation (audit B3 & C7, 2026-12-10 / 2026-12-11).
  Model of `buildInboxItems` in `dashboard/src/lib/portal-inbox.ts`.

  Replaces the empty Phase 36 in-memory notifications stub on `/portal/notifications` with real
  personal records from the Grid: Nous registrations and build-job inspection verdicts for the
  owner's Nous (`GET /api/v1/portal/me/overview`), plus support tickets
  (`GET /api/v1/portal/support/tickets`).
-/
namespace PortalInbox

structure RegEntry where
  id : String
  rejected : Bool
  reason : Option String
  deriving DecidableEq, Repr

inductive InspVerdict where
  | pass
  | fail
  | returned
  deriving DecidableEq, Repr

structure InspEntry where
  id : String
  verdict : InspVerdict
  note : Option String
  deriving DecidableEq, Repr

structure TicketEntry where
  id : String
  replyCount : Nat
  deriving DecidableEq, Repr

inductive ItemKind where
  | registration
  | inspection
  | support
  deriving DecidableEq, Repr

structure InboxItem where
  kind : ItemKind
  id : String
  showsReason : Bool
  hasReplies : Bool
  deriving DecidableEq, Repr

def regToItem (r : RegEntry) : InboxItem :=
  { kind := .registration
    id := r.id
    showsReason := r.rejected && r.reason.isSome
    hasReplies := false }

def inspToItem (i : InspEntry) : InboxItem :=
  { kind := .inspection
    id := i.id
    showsReason := i.note.isSome
    hasReplies := false }

def ticketToItem (t : TicketEntry) : InboxItem :=
  { kind := .support
    id := t.id
    showsReason := false
    hasReplies := t.replyCount > 0 }

def buildInbox (regs : List RegEntry) (tickets : List TicketEntry) (insps : List InspEntry) : List InboxItem :=
  regs.map regToItem ++ insps.map inspToItem ++ tickets.map ticketToItem

/-- P-INBOX-01: every registration, inspection verdict, and support ticket becomes one inbox item (none dropped, none invented). -/
theorem inbox_count_exact (regs : List RegEntry) (tickets : List TicketEntry) (insps : List InspEntry) :
    (buildInbox regs tickets insps).length = regs.length + insps.length + tickets.length := by
  simp [buildInbox, Nat.add_assoc]

/-- P-INBOX-01: the inbox is empty if and only if registrations, inspections, and support tickets are all empty. -/
theorem inbox_empty_iff (regs : List RegEntry) (tickets : List TicketEntry) (insps : List InspEntry) :
    buildInbox regs tickets insps = [] ↔ regs = [] ∧ insps = [] ∧ tickets = [] := by
  simp [buildInbox, and_assoc]

/-- P-INBOX-01: every rejected registration with a reason surfaces that reason in its inbox item. -/
theorem inbox_rejected_shows_reason (r : RegEntry) (h1 : r.rejected = true) (reason : String) (h2 : r.reason = some reason) :
    (regToItem r).showsReason = true := by
  simp [regToItem, h1, h2]

/-- P-INBOX-01 (audit C7): every inspection verdict with a non-empty note surfaces that note in its inbox item. -/
theorem inbox_inspection_shows_note (i : InspEntry) (note : String) (h : i.note = some note) :
    (inspToItem i).showsReason = true ∧ (inspToItem i).kind = .inspection := by
  simp [inspToItem, h]

/-- P-INBOX-01: every support ticket with at least one reply is marked as having replies. -/
theorem inbox_ticket_replies (t : TicketEntry) (h : t.replyCount > 0) :
    (ticketToItem t).hasReplies = true := by
  simp [ticketToItem, h]

end PortalInbox

#print axioms PortalInbox.inbox_count_exact
#print axioms PortalInbox.inbox_empty_iff
#print axioms PortalInbox.inbox_rejected_shows_reason
#print axioms PortalInbox.inbox_inspection_shows_note
#print axioms PortalInbox.inbox_ticket_replies
