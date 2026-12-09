/-
Model of the in-app wallet sign-in of the Nous Mac app (D-APP-17, 2026-12-09):
apps/nous-mac/Sources/NousMac/GridAccount.swift (runQR), SiweText.swift, Keccak.swift (EthAddress).
P-WALLETQR-01: the text to sign is the one the Grid's SIWE library writes for the same fields: the
  library joins a header block and the field lines; the app writes one template.
P-WALLETQR-02: a run signs in exactly when every step said yes, the Grid's being last; one no anywhere
  and no session is kept, and the Grid is asked only for a well-formed signature.
P-WALLETQR-04: when a run ends, only the run the panel names settles it, and then it shows no step.
P-WALLETQR-03 (shape only): the EIP-55 form changes letter case and nothing else.
The hash itself, the wallet and the network are not modelled; the property tests run those.
-/
namespace WalletQR

/-- What came back at each step of a run. -/
structure Run where
  offered : Bool      -- WalletConnect gave a connection offer
  taken : Bool        -- a wallet took it
  addressOk : Bool    -- its address is 40 hex digits
  nonceOk : Bool      -- the Grid gave a sign-in number
  signed : Bool       -- the wallet answered the request
  wellFormed : Bool   -- with 65 bytes of hex
  accepted : Bool     -- the Grid answered 200
  cookie : Bool       -- with a session
  sameWallet : Bool   -- naming the wallet that was asked

/-- runQR reaches the Grid's check: every step before it said yes. -/
def asksGrid (r : Run) : Bool :=
  r.offered && r.taken && r.addressOk && r.nonceOk && r.signed && r.wellFormed

/-- runQR keeps a session. -/
def signedIn (r : Run) : Bool :=
  asksGrid r && r.accepted && r.cookie && r.sameWallet

theorem signed_in_needs_the_grids_yes (r : Run) (h : signedIn r = true) : r.accepted = true := by
  simp [signedIn] at h; exact h.1.1.2

theorem signed_in_needs_the_asked_wallet (r : Run) (h : signedIn r = true) : r.sameWallet = true := by
  simp [signedIn] at h; exact h.2

theorem signed_in_needs_every_step (r : Run) (h : signedIn r = true) : asksGrid r = true := by
  simp [signedIn] at h; exact h.1.1.1

theorem grid_asked_only_with_a_well_formed_signature (r : Run) (h : asksGrid r = true) :
    r.signed = true ∧ r.wellFormed = true := by
  simp [asksGrid] at h; exact ⟨h.1.2, h.2⟩

theorem refused_by_the_grid_never_signs_in (r : Run) (h : r.accepted = false) : signedIn r = false := by
  simp [signedIn, h]

theorem a_wallets_no_never_signs_in (r : Run) (h : r.taken = false ∨ r.signed = false) : signedIn r = false := by
  cases h with
  | inl h => simp [signedIn, asksGrid, h]
  | inr h => simp [signedIn, asksGrid, h]

theorem every_yes_signs_in : signedIn ⟨true, true, true, true, true, true, true, true, true⟩ = true := rfl

/-- The fields both sides hold. -/
structure Fields where
  domain : String
  address : String
  statement : String
  uri : String
  chainId : String
  nonce : String
  issuedAt : String

/-- siwe 3 `toMessage`: header and address joined by a line break, the statement after a blank line,
then the field lines after another blank line. -/
def libraryText (f : Fields) : String :=
  let header := f.domain ++ " wants you to sign in with your Ethereum account:"
  let «prefix» := String.intercalate "\n" [header, f.address]
  let withStatement := String.intercalate "\n\n" [«prefix», f.statement]
  let suffix := String.intercalate "\n"
    ["URI: " ++ f.uri, "Version: 1", "Chain ID: " ++ f.chainId, "Nonce: " ++ f.nonce, "Issued At: " ++ f.issuedAt]
  String.intercalate "\n\n" [withStatement, suffix]

/-- SiweText.text: one template, written here piece by piece in reading order. -/
def appText (f : Fields) : String :=
  f.domain ++ " wants you to sign in with your Ethereum account:" ++ "\n" ++ f.address ++ "\n\n" ++ f.statement ++
  "\n\n" ++ "URI: " ++ f.uri ++ "\n" ++ "Version: 1" ++ "\n" ++ "Chain ID: " ++ f.chainId ++ "\n" ++ "Nonce: " ++ f.nonce ++
  "\n" ++ "Issued At: " ++ f.issuedAt

theorem app_text_is_the_librarys (f : Fields) : appText f = libraryText f := by
  simp only [appText, libraryText, String.intercalate, String.intercalate.go, String.append_assoc]

/-- EthAddress.checksum on the digits: each is kept or put in upper case, as the hash says. -/
def checksum (digits : List Char) (upper : List Bool) : List Char :=
  List.zipWith (fun c u => if u then c.toUpper else c) digits upper

theorem checksum_keeps_the_length (d : List Char) (u : List Bool) (h : d.length = u.length) :
    (checksum d u).length = d.length := by
  simp [checksum, h]

/-- What the panel shows. -/
inductive Panel where
  | idle | preparing | scan | approve | checking | failed
  deriving DecidableEq

def Panel.busy : Panel → Bool
  | .idle | .failed => false
  | _ => true

/-- connectWalletByQR after its run ended (P-WALLETQR-04): `mine` = the panel still names this run. -/
def settle (mine signedIn ranOut : Bool) (p : Panel) : Panel :=
  if !mine then p
  else if signedIn then .idle
  else if p.busy then (if ranOut then .failed else .idle)
  else p

theorem another_runs_end_leaves_the_panel (signedIn ranOut : Bool) (p : Panel) :
    settle false signedIn ranOut p = p := rfl

theorem the_shown_runs_end_clears_the_panel (signedIn ranOut : Bool) (p : Panel) :
    (settle true signedIn ranOut p).busy = false := by
  cases signedIn <;> cases ranOut <;> cases p <;> rfl

theorem a_failure_stays_shown (ranOut : Bool) : settle true false ranOut .failed = .failed := by
  cases ranOut <;> rfl

#print axioms the_shown_runs_end_clears_the_panel
#print axioms signed_in_needs_the_grids_yes
#print axioms signed_in_needs_the_asked_wallet
#print axioms grid_asked_only_with_a_well_formed_signature
#print axioms refused_by_the_grid_never_signs_in
#print axioms app_text_is_the_librarys

end WalletQR
