namespace MyNousNavigation

structure Navigation (Pane : Type) where
  pane : Pane
  detail : Option Pane

variable {Pane : Type} [DecidableEq Pane]

-- AppModel.pane.didSet clears the detail only when the pane changes.
def setPane (state : Navigation Pane) (destination : Pane) : Navigation Pane :=
  ⟨destination, if destination = state.pane then state.detail else none⟩

def select (state : Navigation Pane) (destination : Pane) : Navigation Pane :=
  setPane { state with detail := none } destination

-- P-MYNAV-01. Includes reselecting the current pane and opening any other destination.
theorem selected_pane (state result : Navigation Pane) (destination : Pane)
    (h : result = select state destination) :
    result.pane = destination ∧ result.detail = none := by
  simp [h, select, setPane]

#print axioms selected_pane
end MyNousNavigation
