namespace ChatVisual

/-- Abstract result of each independent check, supplied by the lexical and JSON decoders. -/
structure Candidate where
  terminal : Bool
  decodes : Bool
  withinBounds : Bool
  prose : String
  raw : String
  deriving DecidableEq

def accepts (r : Candidate) : Bool :=
  r.terminal && r.decodes && r.withinBounds

def display (r : Candidate) : String × Bool :=
  if accepts r then (r.prose, true) else (r.raw, false)

-- P-CHATVIZ-01
theorem showsDiagramWithProse (r : Candidate)
    (terminal : r.terminal = true) (decodes : r.decodes = true)
    (withinBounds : r.withinBounds = true) :
    display r = (r.prose, true) := by
  simp [display, accepts, terminal, decodes, withinBounds]

-- P-CHATVIZ-02
theorem keepsMalformedReply (r : Candidate) (invalid : accepts r = false) :
    display r = (r.raw, false) := by
  simp [display, invalid]

#print axioms showsDiagramWithProse
#print axioms keepsMalformedReply
end ChatVisual
