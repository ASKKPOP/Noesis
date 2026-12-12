namespace ResearchFindings

structure Source where
  id : String
  excerpt : List Char

structure Finding where
  source : String
  excerpt : List Char

def render (source : Source) (start length : Nat) : Finding :=
  ⟨source.id, (source.excerpt.drop start).take length⟩

-- P-NAUTO-04
theorem rendered_excerpt_matches_source_slice (source : Source) (start length : Nat) :
    (render source start length).source = source.id ∧
    (render source start length).excerpt = (source.excerpt.drop start).take length :=
  ⟨rfl, rfl⟩

#print axioms rendered_excerpt_matches_source_slice
end ResearchFindings
