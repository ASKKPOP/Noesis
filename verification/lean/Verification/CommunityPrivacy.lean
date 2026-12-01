/-
Model of withoutWallet (grid/src/api/portal/community.ts, D-SEC-12, 2026-12-01): a community row is
a list of (field, value); the wallet address is dropped and set to null, every other field kept.
P-PRIV-01. Nothing is bounded.
-/
namespace CommunityPrivacy

inductive Val where | null | str (s : String)
  deriving DecidableEq

def withoutWallet (row : List (String × Val)) : List (String × Val) :=
  row.filter (fun p => p.1 ≠ "eth_address") ++ [("eth_address", .null)]

theorem wallet_null (row : List (String × Val)) (v : Val) (h : ("eth_address", v) ∈ withoutWallet row) :
    v = .null := by
  simp [withoutWallet] at h
  exact h

theorem others_kept (row : List (String × Val)) (k : String) (v : Val) (hk : k ≠ "eth_address")
    (h : (k, v) ∈ row) : (k, v) ∈ withoutWallet row := by
  simp [withoutWallet]; left; exact ⟨h, hk⟩

end CommunityPrivacy

#print axioms CommunityPrivacy.wallet_null
#print axioms CommunityPrivacy.others_kept
