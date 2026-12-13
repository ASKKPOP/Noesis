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

def canGoBack (destinations : List Pane) (home : Pane) (state : Navigation Pane) : Bool :=
  state.pane != home && destinations.contains state.pane

def goBack (destinations : List Pane) (home : Pane) (state : Navigation Pane) : Navigation Pane :=
  if canGoBack destinations home state then select state home else state

-- P-MYNAV-02. A toolbar destination below the overview always returns to a clean overview.
theorem back_to_overview (destinations : List Pane) (home : Pane) (state : Navigation Pane)
    (isDestination : state.pane ∈ destinations) (isSubpage : state.pane ≠ home) :
    goBack destinations home state = ⟨home, none⟩ := by
  simp [goBack, canGoBack, isDestination, isSubpage, select, setPane]

#print axioms back_to_overview
end MyNousNavigation
