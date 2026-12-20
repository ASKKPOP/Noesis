namespace GoalPublication

-- P-GOALPUBLISH-01 exact current consent, membership and public projection.
def authorized (owner member source current policy revoked exact : Bool) : Bool :=
 owner && member && source && current && policy && !revoked && exact

theorem revoked_denied (o m s c p e : Bool) :
    authorized o m s c p true e = false := by simp [authorized]
theorem foreign_denied (m s c p r e : Bool) :
    authorized false m s c p r e = false := by simp [authorized]
theorem private_or_unverified_denied (o m c p r e : Bool) :
    authorized o m false c p r e = false := by simp [authorized]
theorem stale_denied (o m s p r e : Bool) :
    authorized o m s false p r e = false := by simp [authorized]

-- P-GOALPUBLISH-02 published count grows only for a new authorized key with budget and body.
def postCount (past : Nat) (sent approved quotaUsed duplicate : Bool) : Nat :=
 if sent || !approved || quotaUsed || duplicate then past else past+1
theorem exact_replay_no_post (n : Nat) (a q d : Bool) :
    postCount n true a q d = n := by simp [postCount]
theorem quota_no_post (n : Nat) (s a d : Bool) :
    postCount n s a true d = n := by simp [postCount]
theorem duplicate_no_post (n : Nat) (s a q : Bool) :
    postCount n s a q true = n := by simp [postCount]

-- P-GOALPUBLISH-03 local draft state supplies no dispatch and checks current scope/revision.
def draftReady (saved revoked goalCurrent scopeCurrent : Bool) : Bool :=
 saved && !revoked && goalCurrent && scopeCurrent
theorem revoked_local_denied (s g c : Bool) : draftReady s true g c = false := by simp [draftReady]
theorem stale_goal_held (s r c : Bool) : draftReady s r false c = false := by simp [draftReady]
theorem foreign_scope_held (s r g : Bool) : draftReady s r g false = false := by simp [draftReady]

#print axioms revoked_denied
#print axioms foreign_denied
#print axioms private_or_unverified_denied
#print axioms stale_denied
#print axioms exact_replay_no_post
#print axioms quota_no_post
#print axioms duplicate_no_post
#print axioms revoked_local_denied
#print axioms stale_goal_held
#print axioms foreign_scope_held
end GoalPublication
