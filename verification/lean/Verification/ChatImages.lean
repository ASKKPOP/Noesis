/-
Images in the chat (D-APP-17, 2026-12-09). Models brain-rs/server/src/chat_images.rs (`read_images`,
`claude_with_images`, `ollama_with_images`, the gate before a local model that reads no images) and
apps/nous-mac/Sources/NousMac/ChatImages.swift (`fit`, `room`).
P-CHATIMG-01: a request's images are accepted only when there are at most four, each of a known media
type and of 1 byte to 5 MiB; what is accepted is what was sent, in order.
P-CHATIMG-02: putting images on a request changes no message's role or content; they ride on the
first user message only; with no images, or no user message, the request is unchanged.
P-CHATIMG-03: a message with images is sent to the model unless it is a local model that says it reads
none; a message without images is always sent.
P-CHATIMG-04: the size an image is made fits the limit, is never larger than the image, is the image's
own size when that fits; a message takes at most four images.
P-CHATIMG-05: a paste attaches images when the clipboard holds picture files, or a picture with no words
beside it other than a web address; words with their picture, and no picture, are a text paste.
Base64 itself, the clipboard, the picture codec and the model servers are outside the model (V-9.3): an image is its
media-type check and its decoded size. Nothing is bounded.
-/
namespace ChatImages

-- ── P-CHATIMG-01 ───────────────────────────────────────────────────────────────

def imagesMax : Nat := 4
def maxBytes : Nat := 5 * 1024 * 1024

/-- One item of `images`: whether its media type is one of the four, and how many bytes its data
decodes to (`none`: not standard base64; base64 of nothing does not exist, so a size is ≥ 1). -/
structure Item where
  mediaOk : Bool
  size : Option Nat
  deriving DecidableEq

def good (i : Item) : Bool :=
  i.mediaOk && (match i.size with | some n => decide (1 ≤ n ∧ n ≤ maxBytes) | none => false)

/-- `read_images` on a list. -/
def readImages (items : List Item) : Option (List Item) :=
  if items.length ≤ imagesMax ∧ items.all good = true then some items else none

theorem accepted_is_what_was_sent (items out : List Item) (h : readImages items = some out) :
    out = items ∧ out.length ≤ imagesMax ∧
      ∀ i ∈ out, i.mediaOk = true ∧ ∃ n, i.size = some n ∧ 1 ≤ n ∧ n ≤ maxBytes := by
  unfold readImages at h
  by_cases hc : items.length ≤ imagesMax ∧ items.all good = true
  · rw [if_pos hc] at h
    have e : items = out := Option.some.inj h
    subst e
    refine ⟨rfl, hc.1, ?_⟩
    intro i hi
    have hg : good i = true := List.all_eq_true.mp hc.2 i hi
    unfold good at hg
    cases hs : i.size with
    | none => simp [hs] at hg
    | some n =>
      simp [hs] at hg
      exact ⟨hg.1, n, rfl, hg.2.1, hg.2.2⟩
  · rw [if_neg hc] at h; cases h

theorem too_many_refused (items : List Item) (h : imagesMax < items.length) : readImages items = none := by
  unfold readImages
  rw [if_neg]
  intro hc
  have := hc.1
  omega

theorem bad_item_refused (items : List Item) (i : Item) (hi : i ∈ items) (hb : good i = false) :
    readImages items = none := by
  unfold readImages
  rw [if_neg]
  intro hc
  have hg := List.all_eq_true.mp hc.2 i hi
  rw [hb] at hg
  cases hg

theorem no_images_accepted : readImages [] = some [] := by decide

-- ── P-CHATIMG-02 ───────────────────────────────────────────────────────────────

section Wire
variable {C I : Type}

/-- One message of a model request: who says it, what it says, and the images on it. -/
structure Msg (C I : Type) where
  user : Bool
  content : C
  images : List I

/-- `ollama_with_images` / `claude_with_images`: the images go on the first user message. -/
def withImages : List (Msg C I) → List I → List (Msg C I)
  | [], _ => []
  | m :: rest, imgs => if m.user then { m with images := imgs } :: rest else m :: withImages rest imgs

/-- What a message says and who says it, without its images. -/
def said (m : Msg C I) : Bool × C := (m.user, m.content)

/-- Images never change a role or a content, and add or drop no message. -/
theorem roles_and_contents_unchanged (msgs : List (Msg C I)) (imgs : List I) :
    (withImages msgs imgs).map said = msgs.map said := by
  induction msgs with
  | nil => rfl
  | cons m rest ih =>
    unfold withImages
    by_cases hu : m.user = true
    · simp [hu, said]
    · simp [hu, ih]

/-- They ride on the first user message, and nothing else changes. -/
theorem on_the_first_user_message (pre post : List (Msg C I)) (u : Msg C I) (imgs : List I)
    (hpre : ∀ m ∈ pre, m.user = false) (hu : u.user = true) :
    withImages (pre ++ u :: post) imgs = pre ++ { u with images := imgs } :: post := by
  induction pre with
  | nil => simp [withImages, hu]
  | cons m rest ih =>
    have hm : m.user = false := hpre m (List.mem_cons_self _ _)
    have hrest : ∀ x ∈ rest, x.user = false := fun x hx => hpre x (List.mem_cons_of_mem _ hx)
    simp [withImages, hm, ih hrest]

/-- With no user message the request is unchanged. -/
theorem unchanged_without_a_user_message (msgs : List (Msg C I)) (imgs : List I)
    (h : ∀ m ∈ msgs, m.user = false) : withImages msgs imgs = msgs := by
  induction msgs with
  | nil => rfl
  | cons m rest ih =>
    have hm : m.user = false := h m (List.mem_cons_self _ _)
    have hrest : ∀ x ∈ rest, x.user = false := fun x hx => h x (List.mem_cons_of_mem _ hx)
    simp [withImages, hm, ih hrest]

end Wire

-- ── P-CHATIMG-03 ───────────────────────────────────────────────────────────────

/-- Whether a turn's message goes to the model: `vision` is what a local model's server says
(`none`: it does not say, or does not answer); Claude reads images. -/
def sent (images : Nat) (claude : Bool) (vision : Option Bool) : Bool :=
  images == 0 || claude || vision != some false

theorem blind_model_gets_no_images (n : Nat) (h : 0 < n) : sent n false (some false) = false := by
  unfold sent
  have : (n == 0) = false := by simp; omega
  simp [this]

theorem without_images_always_sent (claude : Bool) (vision : Option Bool) : sent 0 claude vision = true := by
  simp [sent]

theorem claude_always_sent (n : Nat) (vision : Option Bool) : sent n true vision = true := by
  simp [sent]

theorem seeing_or_silent_model_sent (n : Nat) (claude : Bool) (vision : Option Bool) (h : vision ≠ some false) :
    sent n claude vision = true := by
  unfold sent
  have : (vision != some false) = true := by simpa using h
  simp [this]

-- ── P-CHATIMG-04 ───────────────────────────────────────────────────────────────

/-- `ChatImages.fit` for sides and a limit of at least 1. -/
def fit (w h cap : Nat) : Nat × Nat :=
  if w ≤ cap ∧ h ≤ cap then (w, h)
  else if h ≤ w then (cap, max 1 (h * cap / w))
  else (max 1 (w * cap / h), cap)

theorem scaled_le (a b cap : Nat) (hab : a ≤ b) (hcap : cap < b) : a * cap / b ≤ cap ∧ a * cap / b ≤ a := by
  constructor
  · exact Nat.div_le_of_le_mul (by rw [Nat.mul_comm b cap, Nat.mul_comm a cap]; exact Nat.mul_le_mul_left cap hab)
  · exact Nat.div_le_of_le_mul (by rw [Nat.mul_comm b a]; exact Nat.mul_le_mul_left a (Nat.le_of_lt hcap))

theorem fit_within (w h cap : Nat) (hw : 1 ≤ w) (hh : 1 ≤ h) (hc : 1 ≤ cap) :
    1 ≤ (fit w h cap).1 ∧ 1 ≤ (fit w h cap).2 ∧ (fit w h cap).1 ≤ cap ∧ (fit w h cap).2 ≤ cap ∧
      (fit w h cap).1 ≤ w ∧ (fit w h cap).2 ≤ h := by
  unfold fit
  by_cases h1 : w ≤ cap ∧ h ≤ cap
  · rw [if_pos h1]; exact ⟨hw, hh, h1.1, h1.2, Nat.le_refl _, Nat.le_refl _⟩
  · rw [if_neg h1]
    by_cases h2 : h ≤ w
    · rw [if_pos h2]
      have hlt : cap < w := by omega
      obtain ⟨q1, q2⟩ := scaled_le h w cap h2 hlt
      generalize h * cap / w = q at q1 q2 ⊢
      simp only
      omega
    · rw [if_neg h2]
      have hlt : cap < h := by omega
      obtain ⟨q1, q2⟩ := scaled_le w h cap (by omega) hlt
      generalize w * cap / h = q at q1 q2 ⊢
      simp only
      omega

theorem fit_keeps_an_image_that_fits (w h cap : Nat) (hf : w ≤ cap ∧ h ≤ cap) : fit w h cap = (w, h) := by
  unfold fit; rw [if_pos hf]

theorem fit_long_edge_is_the_limit (w h cap : Nat) (hf : ¬(w ≤ cap ∧ h ≤ cap)) (hc : 1 ≤ cap) (hw : 1 ≤ w) (hh : 1 ≤ h) :
    max (fit w h cap).1 (fit w h cap).2 = cap := by
  have b := fit_within w h cap hw hh hc
  unfold fit at b ⊢
  rw [if_neg hf] at b ⊢
  by_cases h2 : h ≤ w
  · rw [if_pos h2] at b ⊢; simp only at b ⊢; omega
  · rw [if_neg h2] at b ⊢; simp only at b ⊢; omega

/-- `ChatImages.room`. -/
def room (have_ adding : Nat) : Nat := min adding (imagesMax - have_)

theorem room_never_past_four (have_ adding : Nat) (h : have_ ≤ imagesMax) :
    have_ + room have_ adding ≤ imagesMax ∧ room have_ adding ≤ adding := by
  unfold room; omega

theorem room_takes_all_that_fit (have_ adding : Nat) (h : have_ + adding ≤ imagesMax) :
    room have_ adding = adding := by
  unfold room; omega

-- ── P-CHATIMG-05 ───────────────────────────────────────────────────────────────

/-- What the clipboard's text is, beside a picture. -/
inductive Words where
  | none | address | other
  deriving DecidableEq

/-- `ChatImages.pasteIsImages`. -/
def pasteIsImages (files : Nat) (picture : Bool) (words : Words) : Bool :=
  decide (0 < files) || (picture && decide (words ≠ .other))

theorem paste_files_are_images (n : Nat) (p : Bool) (w : Words) (h : 0 < n) : pasteIsImages n p w = true := by
  simp [pasteIsImages, h]

theorem paste_without_a_picture_is_text (w : Words) : pasteIsImages 0 false w = false := by
  simp [pasteIsImages]

theorem paste_words_with_their_picture_is_text (p : Bool) : pasteIsImages 0 p .other = false := by
  simp [pasteIsImages]

theorem paste_picture_alone_is_an_image (w : Words) (h : w ≠ .other) : pasteIsImages 0 true w = true := by
  simp [pasteIsImages, h]

#print axioms paste_files_are_images
#print axioms paste_without_a_picture_is_text
#print axioms paste_words_with_their_picture_is_text
#print axioms paste_picture_alone_is_an_image
#print axioms accepted_is_what_was_sent
#print axioms too_many_refused
#print axioms bad_item_refused
#print axioms roles_and_contents_unchanged
#print axioms on_the_first_user_message
#print axioms unchanged_without_a_user_message
#print axioms blind_model_gets_no_images
#print axioms without_images_always_sent
#print axioms claude_always_sent
#print axioms seeing_or_silent_model_sent
#print axioms fit_within
#print axioms fit_keeps_an_image_that_fits
#print axioms fit_long_edge_is_the_limit
#print axioms room_never_past_four
#print axioms room_takes_all_that_fit

end ChatImages
