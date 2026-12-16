namespace FloorAvatarPresence

inductive Pin where
  | local | shared | anonymous
  deriving DecidableEq

def markers (matchesRoom liveLocal livePeer viewerShares peerShares : Bool) : List Pin :=
  if matchesRoom && liveLocal then
    if livePeer then [.local, if viewerShares && peerShares then .shared else .anonymous] else [.local]
  else []

-- P-FLOORAV-01
theorem identified_peer_requires_current_sharing (matchesRoom liveLocal livePeer viewerShares peerShares : Bool) :
    Pin.shared ∈ markers matchesRoom liveLocal livePeer viewerShares peerShares ↔
      matchesRoom = true ∧ liveLocal = true ∧ livePeer = true ∧ viewerShares = true ∧ peerShares = true := by
  cases matchesRoom <;> cases liveLocal <;> cases livePeer <;> cases viewerShares <;> cases peerShares <;> decide

-- P-FLOORAV-01
theorem private_peer_gets_anonymous_pin (matchesRoom liveLocal livePeer viewerShares peerShares : Bool) :
    Pin.anonymous ∈ markers matchesRoom liveLocal livePeer viewerShares peerShares ↔
      matchesRoom = true ∧ liveLocal = true ∧ livePeer = true ∧ (viewerShares = false ∨ peerShares = false) := by
  cases matchesRoom <;> cases liveLocal <;> cases livePeer <;> cases viewerShares <;> cases peerShares <;> decide

-- P-FLOORAV-01
theorem two_distinct_pins (viewerShares peerShares : Bool) :
    (markers true true true viewerShares peerShares).length = 2 ∧
      (markers true true true viewerShares peerShares).Nodup := by
  cases viewerShares <;> cases peerShares <;> decide

#print axioms identified_peer_requires_current_sharing
#print axioms private_peer_gets_anonymous_pin
#print axioms two_distinct_pins

end FloorAvatarPresence
