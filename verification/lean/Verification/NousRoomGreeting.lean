namespace NousRoomGreeting

/-- P-ROOMSOCIAL-10. Rendering state does not authorize a social delivery. -/
def greet (friends liveShared noGreeting _mapOpen : Bool) : Bool :=
  friends && liveShared && noGreeting

def acknowledge
    (friends liveShared currentReceipt exactId addressed pending _mapOpen : Bool) : Bool :=
  friends && liveShared && currentReceipt && exactId && addressed && pending

theorem ack_requires_current_addressed_delivery
    (friends liveShared currentReceipt exactId addressed pending mapOpen : Bool) :
    acknowledge friends liveShared currentReceipt exactId addressed pending mapOpen = true ↔
      friends = true ∧ liveShared = true ∧ currentReceipt = true ∧
        exactId = true ∧ addressed = true ∧ pending = true := by
  cases friends <;> cases liveShared <;> cases currentReceipt <;> cases exactId <;>
    cases addressed <;> cases pending <;> cases mapOpen <;> decide

theorem greeting_does_not_require_map (friends liveShared noGreeting : Bool) :
    greet friends liveShared noGreeting false = greet friends liveShared noGreeting true := by
  rfl

theorem duplicate_greeting_is_noop (friends liveShared mapOpen : Bool) :
    greet friends liveShared false mapOpen = false := by
  cases friends <;> cases liveShared <;> cases mapOpen <;> decide

#print axioms ack_requires_current_addressed_delivery
#print axioms greeting_does_not_require_map
#print axioms duplicate_greeting_is_noop

end NousRoomGreeting
