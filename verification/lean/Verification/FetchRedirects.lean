/-
Model of brain/src/noesis_brain/aau/fetcher.py `_get_following` (2026-12-01): a chain of redirect
targets is followed while each is allowed and the count stays within the limit; the requests made are
the start and the followed hops. P-FETCH-02. Nothing is bounded.
-/
namespace FetchRedirects

/-- The requests made after `start` for a redirect chain: stop at the first refused hop or at the limit. -/
def follow (allowed : String → Bool) : Nat → List String → List String
  | _, [] => []
  | 0, _ => []
  | n + 1, h :: t => if allowed h then h :: follow allowed n t else []

theorem follow_allowed (allowed : String → Bool) (n : Nat) (hops : List String) (x : String)
    (h : x ∈ follow allowed n hops) : allowed x = true := by
  induction hops generalizing n with
  | nil => cases n <;> simp [follow] at h
  | cons a t ih =>
    cases n with
    | zero => simp [follow] at h
    | succ m =>
      simp only [follow] at h
      split at h
      · rename_i ha
        rcases List.mem_cons.mp h with rfl | h'
        · exact ha
        · exact ih m h'
      · simp at h

theorem follow_bounded (allowed : String → Bool) (n : Nat) (hops : List String) :
    (follow allowed n hops).length ≤ n := by
  induction hops generalizing n with
  | nil => cases n <;> simp [follow]
  | cons a t ih =>
    cases n with
    | zero => simp [follow]
    | succ m =>
      simp only [follow]; split
      · simp only [List.length_cons]; exact Nat.succ_le_succ (ih m)
      · simp

/-! P-FETCH-01: the address check. The standard library's own flags (is_global, is_private, …) are a
third party's (V-9.3); the model is what the fetcher does with any answer they give: an address in a
blocked network is never public, whatever the library says, and an IPv4-mapped IPv6 address is judged
exactly as the IPv4 it carries. -/

structure Lib (A : Type) where
  global : A → Bool
  blocked : A → Bool

def isPublic {A : Type} (lib : Lib A) (mapped : A → Option A) (a : A) : Bool :=
  let b := (mapped a).getD a
  !lib.blocked b && lib.global b

theorem blocked_never_public {A : Type} (lib : Lib A) (mapped : A → Option A) (a : A)
    (h : lib.blocked ((mapped a).getD a) = true) : isPublic lib mapped a = false := by
  simp [isPublic, h]

theorem mapped_as_v4 {A : Type} (lib : Lib A) (mapped : A → Option A) (a b : A)
    (h : mapped a = some b) (hb : mapped b = none) : isPublic lib mapped a = isPublic lib mapped b := by
  simp [isPublic, h, hb]

end FetchRedirects

#print axioms FetchRedirects.follow_allowed
#print axioms FetchRedirects.follow_bounded
#print axioms FetchRedirects.blocked_never_public
#print axioms FetchRedirects.mapped_as_v4
