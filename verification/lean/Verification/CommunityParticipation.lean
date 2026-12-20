namespace CommunityParticipation

-- P-COMMUNITYRUNTIME-01 independent current permissions.
def joinAllowed (join goal scope revision quote alreadyMember : Bool) : Bool :=
  join && goal && scope && revision && quote && !alreadyMember

def readAllowed (read goal scope revision quote member : Bool) : Bool :=
  read && goal && scope && revision && quote && member

theorem join_opt_out (g s r q m : Bool) : joinAllowed false g s r q m = false := by simp [joinAllowed]
theorem stale_goal_join_held (j s r q m : Bool) : joinAllowed j false s r q m = false := by simp [joinAllowed]
theorem stale_revision_join_held (j g s q m : Bool) : joinAllowed j g s false q m = false := by simp [joinAllowed]
theorem read_opt_out (g s r q m : Bool) : readAllowed false g s r q m = false := by simp [readAllowed]
theorem no_membership_read_held (r g s v q : Bool) : readAllowed r g s v q false = false := by simp [readAllowed]

-- P-COMMUNITYRUNTIME-02 exact day and receipt.
def receiptAllowed (sent exact : Bool) (expected actual : Nat) : Bool :=
  sent && exact && decide (expected = actual)
theorem changed_day_held (s e : Bool) (x y : Nat) (h : x ≠ y) :
    receiptAllowed s e x y = false := by simp [receiptAllowed,h]
theorem wrong_key_held (s : Bool) (x y : Nat) : receiptAllowed s false x y = false := by simp [receiptAllowed]

-- P-COMMUNITYRUNTIME-03 no unverified content or duplicate evidence.
def claimCount (n : Nat) (authorized structured fresh verified seen : Bool) : Nat :=
  if authorized && structured && fresh && verified && !seen then n+1 else n
theorem unstructured_claim_held (n : Nat) (a f v s : Bool) : claimCount n a false f v s = n := by simp [claimCount]
theorem stale_claim_held (n : Nat) (a t v s : Bool) : claimCount n a t false v s = n := by simp [claimCount]
theorem unverified_claim_held (n : Nat) (a t f s : Bool) : claimCount n a t f false s = n := by simp [claimCount]
theorem replay_no_claim (n : Nat) (a t f v : Bool) : claimCount n a t f v true = n := by simp [claimCount]

#print axioms join_opt_out
#print axioms stale_goal_join_held
#print axioms stale_revision_join_held
#print axioms read_opt_out
#print axioms no_membership_read_held
#print axioms changed_day_held
#print axioms wrong_key_held
#print axioms unstructured_claim_held
#print axioms stale_claim_held
#print axioms unverified_claim_held
#print axioms replay_no_claim
end CommunityParticipation
