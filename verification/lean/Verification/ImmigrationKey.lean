/-
Model of grid/src/immigration/pass.ts `loadOrCreateImmigrationKey` (P-IMMKEY-01/02).
The key file is `none`, a whole key, or (only in the old create-then-write code) `torn` (half-written). With the fix a
writer touches the key file only through `link`, which puts a whole key in place when there is none and
otherwise changes nothing (EEXIST); its temp file is invisible to readers, so writing, flushing or crashing
never changes the key file.
P-IMMKEY-01: over any interleaving of links (by any processes, with any keys), the key file is never partial,
and once it holds a key every later read gets that same key.
P-IMMKEY-02: an existing key is never replaced. Nothing is bounded. The interleaving of real processes is
verification/tla/ImmigrationKey.tla; the code is grid/test/immigration/key-create.property.test.ts.
-/
namespace ImmigrationKey

inductive File (K : Type) where
  | none
  | torn
  | whole (k : K)

/-- What a writer can do to the key file with the fix: link its own whole key in (fails if one is there). -/
def link {K : Type} (f : File K) (k : K) : File K :=
  match f with
  | .none => .whole k
  | f => f

/-- The key file after a sequence of links, from no file. -/
def run {K : Type} (f : File K) : List K → File K
  | [] => f
  | k :: ks => run (link f k) ks

def isPartial {K : Type} : File K → Bool
  | .torn => true
  | _ => false

/-- P-IMMKEY-01: starting from no file or a whole key, links never make the file partial. -/
theorem never_partial {K : Type} (f : File K) (hf : isPartial f = false) (ks : List K) :
    isPartial (run f ks) = false := by
  induction ks generalizing f with
  | nil => simpa [run] using hf
  | cons k ks ih =>
    apply ih
    cases f <;> simp_all [link, isPartial]

/-- P-IMMKEY-02: once the file holds a key, no link replaces it. -/
theorem key_kept {K : Type} (k : K) (ks : List K) : run (.whole k) ks = .whole k := by
  induction ks with
  | nil => rfl
  | cons j js ih => simpa [run, link] using ih

/-- P-IMMKEY-01: from no file, the first linker's key is the key every reader gets. -/
theorem first_wins {K : Type} (k : K) (ks : List K) : run .none (k :: ks) = .whole k := by
  simp [run, link, key_kept]

end ImmigrationKey

#print axioms ImmigrationKey.never_partial
#print axioms ImmigrationKey.key_kept
#print axioms ImmigrationKey.first_wins
