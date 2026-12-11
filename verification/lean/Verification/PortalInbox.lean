/-
  P-INBOX-01 — Portal Inbox aggregation (audit B3, 2026-12-10).
  Model of `buildInboxItems` in `dashboard/src/lib/portal-inbox.ts`.

  Replaces the empty Phase 36 in-memory notifications stub on `/portal/notifications` with real
  personal records from the Grid: Nous registrations (`GET /api/v1/portal/me/overview`) and support
  tickets (`GET /api/v1/portal/support/tickets`).
-/
namespace PortalInbox

structure RegEntry where
  id : String
  rejected : Bool
  reason : Option String
  deriving DecidableEq, Repr

structure TicketEntry where
  id : String
  replyCount : Nat
  deriving DecidableEq, Repr

inductive ItemKind where
  | registration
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

def ticketToItem (t : TicketEntry) : InboxItem :=
  { kind := .support
    id := t.id
    showsReason := false
    hasReplies := t.replyCount > 0 }

def buildInbox (regs : List RegEntry) (tickets : List TicketEntry) : List InboxItem :=
  regs.map regToItem ++ tickets.map ticketToItem

/-- P-INBOX-01: every registration and every support ticket becomes one inbox item (none dropped, none invented). -/
theorem inbox_count_exact (regs : List RegEntry) (tickets : List TicketEntry) :
    (buildInbox regs tickets).length = regs.length + tickets.length := by
  simp [buildInbox]

/-- P-INBOX-01: the inbox is empty if and only if both registrations and support tickets are empty. -/
theorem inbox_empty_iff (regs : List RegEntry) (tickets : List TicketEntry) :
    buildInbox regs tickets = [] ↔ regs = [] ∧ tickets = [] := by
  simp [buildInbox]

/-- P-INBOX-01: every rejected registration with a reason surfaces that reason in its inbox item. -/
theorem inbox_rejected_shows_reason (r : RegEntry) (h1 : r.rejected = true) (reason : String) (h2 : r.reason = some reason) :
    (regToItem r).showsReason = true := by
  simp [regToItem, h1, h2]

/-- P-INBOX-01: every support ticket with at least one reply is marked as having replies. -/
theorem inbox_ticket_replies (t : TicketEntry) (h : t.replyCount > 0) :
    (ticketToItem t).hasReplies = true := by
  simp [ticketToItem, h]

end PortalInbox

#print axioms PortalInbox.inbox_count_exact
#print axioms PortalInbox.inbox_empty_iff
#print axioms PortalInbox.inbox_rejected_shows_reason
#print axioms PortalInbox.inbox_ticket_replies
