namespace DesktopModel
-- P-DESKMODEL-01
def think (desktop attached : Bool) (selected grid : Nat) : Nat :=
  if desktop || !attached then selected else grid
theorem desktopChoice (desktop attached : Bool) (selected grid : Nat) (h : desktop = true) :
    think desktop attached selected grid = selected := by
  simp [think, h]
#print axioms desktopChoice
end DesktopModel
