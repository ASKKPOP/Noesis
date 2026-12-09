/-
P-SUPPLY-05 (2026-12-08): a marketplace listing is reached only under its own Grid's name.

  grid/src/marketplace/marketplace-store.ts
    `placeBid`   INSERT INTO marketplace_bids ... SELECT ... FROM marketplace_listings
                 WHERE listing_id = ? AND grid_name = ?   (no row: listing_not_found)
    `getListing` SELECT ... WHERE listing_id = ? AND grid_name = ?
    `acceptBid`  the bid (by id, listing, Grid) JOIN its listing ON listing_id AND the bid's grid_name
                 (no row: bid_not_found)

P-SUPPLY-06 (2026-12-09): `placeBid` also requires the listing to be active (... AND status =
'active'); a listing this Grid holds that is closed is refused (listing_not_active), nothing written.

Several Grids share one database, so listing ids are not assumed unique across Grids. A Grid, a
listing id and a bid id are numbers. Nothing is bounded.
-/

namespace MarketBid

structure Listing where
  id : Nat
  grid : Nat
  active : Bool

structure Bid where
  id : Nat
  listing : Nat
  grid : Nat

/-- The listing row a statement told Grid `g` finds for listing id `l`. -/
def find (ls : List Listing) (g l : Nat) : Option Listing :=
  ls.find? (fun x => x.id == l && x.grid == g)

def getListing (ls : List Listing) (g l : Nat) : Option Listing := find ls g l

/-- The active listing row a bid told Grid `g` finds for listing id `l` (the INSERT ... SELECT's
WHERE listing_id AND grid_name AND status = 'active'). -/
def findActive (ls : List Listing) (g l : Nat) : Option Listing :=
  ls.find? (fun x => x.id == l && x.grid == g && x.active)

/-- `placeBid`: the new row copies the listing's id and Grid from the active row found; `none` is
listing_not_found or listing_not_active (nothing written). -/
def placeBid (ls : List Listing) (bs : List Bid) (g l bidId : Nat) : Option (List Bid) :=
  match findActive ls g l with
  | none => none
  | some x => some (⟨bidId, x.id, x.grid⟩ :: bs)

/-- `acceptBid`'s lookup told Grid `g`: the bid of that Grid, joined to its listing in the bid's Grid. -/
def acceptLookup (ls : List Listing) (bs : List Bid) (g l bidId : Nat) : Option (Bid × Listing) :=
  match bs.find? (fun b => b.id == bidId && b.listing == l && b.grid == g) with
  | none => none
  | some b =>
    match ls.find? (fun x => x.id == b.listing && x.grid == b.grid) with
    | none => none
    | some x => some (b, x)

theorem find_spec (ls : List Listing) (g l : Nat) (x : Listing) (h : find ls g l = some x) :
    x ∈ ls ∧ x.id = l ∧ x.grid = g := by
  unfold find at h
  have hp := List.find?_some h
  simp only [Bool.and_eq_true, beq_iff_eq] at hp
  exact ⟨List.mem_of_find?_eq_some h, hp.1, hp.2⟩

theorem find_none (ls : List Listing) (g l : Nat) (h : ∀ x ∈ ls, x.id = l → x.grid ≠ g) :
    find ls g l = none := by
  unfold find
  rw [List.find?_eq_none]
  intro x hx hp
  simp only [Bool.and_eq_true, beq_iff_eq] at hp
  exact h x hx hp.1 hp.2

theorem findActive_spec (ls : List Listing) (g l : Nat) (x : Listing) (h : findActive ls g l = some x) :
    x ∈ ls ∧ x.id = l ∧ x.grid = g ∧ x.active = true := by
  unfold findActive at h
  have hp := List.find?_some h
  simp only [Bool.and_eq_true, beq_iff_eq] at hp
  exact ⟨List.mem_of_find?_eq_some h, hp.1.1, hp.1.2, hp.2⟩

theorem findActive_none (ls : List Listing) (g l : Nat)
    (h : ∀ x ∈ ls, x.id = l → x.grid = g → x.active = true → False) : findActive ls g l = none := by
  unfold findActive
  rw [List.find?_eq_none]
  intro x hx hp
  simp only [Bool.and_eq_true, beq_iff_eq] at hp
  exact h x hx hp.1.1 hp.1.2 hp.2

/-- P-SUPPLY-05: a bid told a Grid that holds no listing with that id is refused and writes nothing. -/
theorem placeBid_wrong_grid (ls : List Listing) (bs : List Bid) (g l i : Nat)
    (h : ∀ x ∈ ls, x.id = l → x.grid ≠ g) : placeBid ls bs g l i = none := by
  unfold placeBid
  rw [findActive_none ls g l (fun x hx hid hg _ => h x hx hid hg)]

/-- P-SUPPLY-06: a bid on a listing id none of whose rows in this Grid is active is refused and
writes nothing. -/
theorem placeBid_not_active (ls : List Listing) (bs : List Bid) (g l i : Nat)
    (h : ∀ x ∈ ls, x.id = l → x.grid = g → x.active = false) : placeBid ls bs g l i = none := by
  unfold placeBid
  rw [findActive_none ls g l (fun x hx hid hg ha => by rw [h x hx hid hg] at ha; cases ha)]

/-- P-SUPPLY-05: a bid that is written adds exactly one row, and that row names the Grid it was
told, which holds the listing; P-SUPPLY-06: and that listing is active. -/
theorem placeBid_own_grid (ls : List Listing) (bs bs' : List Bid) (g l i : Nat)
    (h : placeBid ls bs g l i = some bs') :
    bs' = ⟨i, l, g⟩ :: bs ∧ ∃ x ∈ ls, x.id = l ∧ x.grid = g ∧ x.active = true := by
  unfold placeBid at h
  cases hf : findActive ls g l with
  | none => rw [hf] at h; cases h
  | some x =>
    rw [hf] at h
    cases h
    obtain ⟨hm, hid, hg, ha⟩ := findActive_spec ls g l x hf
    exact ⟨by rw [hid, hg], x, hm, hid, hg, ha⟩

/-- P-SUPPLY-05: a read told another Grid finds nothing; what it finds is that Grid's. -/
theorem getListing_wrong_grid (ls : List Listing) (g l : Nat) (h : ∀ x ∈ ls, x.id = l → x.grid ≠ g) :
    getListing ls g l = none := find_none ls g l h

theorem getListing_own_grid (ls : List Listing) (g l : Nat) (x : Listing) (h : getListing ls g l = some x) :
    x.grid = g ∧ x.id = l := ⟨(find_spec ls g l x h).2.2, (find_spec ls g l x h).2.1⟩

/-- P-SUPPLY-05: an accept goes ahead only on a bid of the Grid it is told whose listing is that
Grid's too, so a bid row naming another Grid than its listing's (one written before the fix) is
never accepted. -/
theorem accept_own_grid (ls : List Listing) (bs : List Bid) (g l i : Nat) (b : Bid) (x : Listing)
    (h : acceptLookup ls bs g l i = some (b, x)) :
    b.grid = g ∧ b.listing = l ∧ x.grid = g ∧ x.id = l := by
  unfold acceptLookup at h
  cases hb : bs.find? (fun b => b.id == i && b.listing == l && b.grid == g) with
  | none => rw [hb] at h; cases h
  | some b' =>
    rw [hb] at h
    have hpb := List.find?_some hb
    simp only [Bool.and_eq_true, beq_iff_eq] at hpb
    cases hl : ls.find? (fun x => x.id == b'.listing && x.grid == b'.grid) with
    | none => simp only [hl] at h; cases h
    | some x' =>
      simp only [hl, Option.some.injEq, Prod.mk.injEq] at h
      obtain ⟨rfl, rfl⟩ := h
      have hpx := List.find?_some hl
      simp only [Bool.and_eq_true, beq_iff_eq] at hpx
      exact ⟨hpb.2, hpb.1.2, by rw [hpx.2, hpb.2], by rw [hpx.1, hpb.1.2]⟩

theorem accept_cross_grid_never (ls : List Listing) (bs : List Bid) (g l i : Nat)
    (h : ∀ x ∈ ls, x.id = l → x.grid ≠ g) : acceptLookup ls bs g l i = none := by
  cases hr : acceptLookup ls bs g l i with
  | none => rfl
  | some p =>
    obtain ⟨b, x⟩ := p
    obtain ⟨_, _, hxg, hxl⟩ := accept_own_grid ls bs g l i b x hr
    -- the listing found is in `ls`
    unfold acceptLookup at hr
    cases hb : bs.find? (fun b => b.id == i && b.listing == l && b.grid == g) with
    | none => rw [hb] at hr; cases hr
    | some b' =>
      rw [hb] at hr
      cases hl : ls.find? (fun x => x.id == b'.listing && x.grid == b'.grid) with
      | none => simp only [hl] at hr; cases hr
      | some x' =>
        simp only [hl, Option.some.injEq, Prod.mk.injEq] at hr
        obtain ⟨_, rfl⟩ := hr
        exact absurd hxg (h x' (List.mem_of_find?_eq_some hl) hxl)

end MarketBid

#print axioms MarketBid.placeBid_wrong_grid
#print axioms MarketBid.placeBid_not_active
#print axioms MarketBid.placeBid_own_grid
#print axioms MarketBid.getListing_wrong_grid
#print axioms MarketBid.getListing_own_grid
#print axioms MarketBid.accept_own_grid
#print axioms MarketBid.accept_cross_grid_never
