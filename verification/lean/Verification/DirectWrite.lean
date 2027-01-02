namespace DirectWrite

structure Turn where
  desktopStream : Bool
  textOnly : Bool
  exactPrefix : Bool
  flatObject : Bool
  permittedEnd : Bool

def direct (t : Turn) :=
  t.desktopStream && t.textOnly && t.exactPrefix && t.flatObject && t.permittedEnd

inductive Step where
  | ordinary
  | blocked
  | tool
  | receipt (success : Bool)

def route (t : Turn) (stopped allowed success : Bool) : List Step :=
  if !direct t then [.ordinary]
  else if stopped || !allowed then [.blocked]
  else [.tool, .receipt success]

-- P-WRITE-22
theorem directIff (t : Turn) : direct t = true ↔
    t.desktopStream = true ∧ t.textOnly = true ∧ t.exactPrefix = true ∧
    t.flatObject = true ∧ t.permittedEnd = true := by
  simp [direct, and_assoc]

theorem invalidBypasses (t : Turn) (s a ok : Bool) (invalid : direct t = false) :
    route t s a ok = [.ordinary] := by
  simp [route, invalid]

theorem singleAttempt (t : Turn) (s a ok : Bool) (exactCommand : direct t = true) :
    route t s a ok = if s = false ∧ a = true then [.tool, .receipt ok] else [.blocked] := by
  cases s <;> cases a <;> simp [route, exactCommand]

#print axioms directIff
#print axioms invalidBypasses
#print axioms singleAttempt
end DirectWrite
