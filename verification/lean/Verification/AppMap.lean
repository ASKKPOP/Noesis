/-
The map inside the Nous app (2026-12-03, D-APP-11). P-APPMAP-01..03.

  dashboard/src/components/worldmap/app-bridge.ts   `appMapState` (rooms), `parseAppCommand`
  apps/nous-mac/Sources/NousMac/MapBridge.swift      `accepts`

Parcels and rooms are modelled by number; the property tests run the real TypeScript and Swift on generated
input (the Swift side runs every command in a JavaScript engine).
-/

namespace AppMap

/-- `appMapState` rooms: the model's parcels the border opened, in model order — and none before the border. -/
def rooms (passed : Bool) (parcels opened : List Nat) : List Nat :=
  if passed then parcels.filter (fun p => p ∈ opened) else []

/-- P-APPMAP-01: before the border, the panel lists no room. -/
theorem appmap_01_none_before (parcels opened : List Nat) : rooms false parcels opened = [] := rfl

/-- P-APPMAP-01: every room the panel lists is a parcel of the Grid that the border opened. -/
theorem appmap_01_only_opened (passed : Bool) (parcels opened : List Nat) (r : Nat) (h : r ∈ rooms passed parcels opened) :
    r ∈ parcels ∧ r ∈ opened := by
  unfold rooms at h
  split at h
  · simp [List.mem_filter] at h; exact h
  · cases h

/-- The commands, by what they name. -/
inductive Cmd | camera (k : Nat) | grid (g : Nat) | labels | enter (room : Option Nat) | show | search (len : Nat)

/-- `parseAppCommand`: a camera or Grid from the panel's own lists, a room the border opened (or the overview), a
search of at most 80 characters, labels and show. -/
def allowed (cameras grids opened : List Nat) : Cmd → Bool
  | .camera k => k ∈ cameras
  | .grid g => g ∈ grids
  | .labels => true
  | .enter none => true
  | .enter (some r) => r ∈ opened
  | .show => true
  | .search n => n ≤ 80

/-- P-APPMAP-02: a room the app asks to open is one the border opened. -/
theorem appmap_02_room (cameras grids opened : List Nat) (r : Nat) (h : allowed cameras grids opened (.enter (some r)) = true) :
    r ∈ opened := by simpa [allowed] using h

/-- P-APPMAP-02: a search the page takes is at most 80 characters. -/
theorem appmap_02_search (cameras grids opened : List Nat) (n : Nat) (h : allowed cameras grids opened (.search n) = true) :
    n ≤ 80 := by simpa [allowed] using h

/-- `accepts`: the page's host is exactly the site the app opened, and https (http only on this Mac). -/
def accepts (pageHost site : Nat) (https localHttp : Bool) : Bool := pageHost == site && (https || localHttp)

/-- P-APPMAP-03: a page on any other site never speaks to the panel. -/
theorem appmap_03_other_site (pageHost site : Nat) (https localHttp : Bool) (h : pageHost ≠ site) :
    accepts pageHost site https localHttp = false := by
  simp [accepts, h]

/-- P-APPMAP-03: plain http from anywhere but this Mac never speaks to the panel. -/
theorem appmap_03_no_remote_http (pageHost site : Nat) : accepts pageHost site false false = false := by
  simp [accepts]

end AppMap
