//! D-PQC-09 (post-quantum plan P3): the hybrid key agreement for whispers and P2P offers — X25519
//! and ML-KEM-768 together, so a message stays secret while EITHER holds. Byte for byte with the
//! Python Brain (`crypto/hybrid.py`) and the Grid's reference (`grid/src/whisper/hybrid.ts`);
//! fixture `brain/parity/fixtures/hybrid_kem.json`. Only with feature `pq`.
//!
//! ```text
//! ss_x  = X25519(my secret, their public)                 32 bytes, refused if all zero
//! ss_m, ct_m = ML-KEM-768.Encaps(recipient's KEM key)     32 bytes, 1088 bytes
//! info  = label || pk_a || pk_r || SHA-256(ek_r) || SHA-256(ct_m)
//! key || nonce = HKDF-SHA256(salt = none, ikm = ss_x || ss_m, info, 44 bytes)
//! sealed = ChaCha20-Poly1305(key, nonce, aad = magic, message)
//! ```
//!
//! Whisper (`noesis-whisper-v2`, `NWv2`): pk_a is the sender's static X25519 key; blob = magic ||
//! ct_m || sealed. P2P (`noesis-p2p-sdp-v2`, `NPv2`): pk_a is an ephemeral key; blob = magic ||
//! epk || ct_m || sealed. The Rust Brain has no whisper or P2P client yet; this module is what it
//! will seal and open with.

use aws_lc_rs::aead::{Aad, LessSafeKey, Nonce, UnboundKey, CHACHA20_POLY1305};
use aws_lc_rs::hkdf::{KeyType, Salt, HKDF_SHA256};
use curve25519_dalek::montgomery::MontgomeryPoint;
use sha2::{Digest, Sha256};

use crate::suite::kem::{self, KemKey, CIPHERTEXT_BYTES, SHARED_BYTES};

pub const WHISPER_LABEL: &[u8] = b"noesis-whisper-v2";
pub const P2P_LABEL: &[u8] = b"noesis-p2p-sdp-v2";
pub const WHISPER_MAGIC: &[u8; 4] = b"NWv2";
pub const P2P_MAGIC: &[u8; 4] = b"NPv2";
const X: usize = 32;
const TAG: usize = 16;
pub const WHISPER_V2_MIN_BYTES: usize = 4 + CIPHERTEXT_BYTES + TAG;
pub const P2P_V2_MIN_BYTES: usize = 4 + X + CIPHERTEXT_BYTES + TAG;

/// Why a seal or an open failed. Never more detail than that: a blob that does not open says so.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HybridError {
    /// A low-order X25519 public key (the shared secret would be all zero).
    LowOrder,
    /// Not an ML-KEM-768 encapsulation key, or a bad encapsulation.
    BadKey,
    /// Not a blob of this kind, or one that does not open (wrong key, tampered).
    DoesNotOpen,
}

/// The X25519 public key of a 32-byte secret (clamped, as libsodium and OpenSSL do).
pub fn x25519_public(secret: &[u8; X]) -> [u8; X] {
    MontgomeryPoint::mul_base_clamped(*secret).to_bytes()
}

fn x25519(secret: &[u8; X], public: &[u8; X]) -> Result<[u8; X], HybridError> {
    let shared = MontgomeryPoint(*public).mul_clamped(*secret).to_bytes();
    if shared == [0u8; X] {
        return Err(HybridError::LowOrder);
    }
    Ok(shared)
}

/// The X25519 secret of an Ed25519 Brain key: libsodium's `crypto_sign_ed25519_sk_to_curve25519`
/// (the clamped first half of SHA-512 of the seed), as PyNaCl's `to_curve25519_private_key`.
pub fn x25519_secret_of_ed25519(key: &ed25519_dalek::SigningKey) -> [u8; X] {
    let mut s = key.to_scalar_bytes();
    s[0] &= 248;
    s[31] &= 127;
    s[31] |= 64;
    s
}

struct Len44;
impl KeyType for Len44 {
    fn len(&self) -> usize {
        44
    }
}

/// The 32-byte key and 12-byte nonce of one message.
pub fn combine(ss_x: &[u8], ss_m: &[u8], label: &[u8], pk_a: &[u8], pk_r: &[u8], ek_r: &[u8], ct_m: &[u8]) -> ([u8; 32], [u8; 12]) {
    let (h_ek, h_ct) = (Sha256::digest(ek_r), Sha256::digest(ct_m));
    let info: [&[u8]; 5] = [label, pk_a, pk_r, &h_ek, &h_ct];
    let ikm = [ss_x, ss_m].concat();
    let mut okm = [0u8; 44];
    Salt::new(HKDF_SHA256, &[])
        .extract(&ikm)
        .expand(&info, Len44)
        .and_then(|o| o.fill(&mut okm))
        .expect("44 bytes is within HKDF-SHA256's limit");
    let (mut key, mut nonce) = ([0u8; 32], [0u8; 12]);
    key.copy_from_slice(&okm[..32]);
    nonce.copy_from_slice(&okm[32..]);
    (key, nonce)
}

fn aead(key: &[u8; 32]) -> LessSafeKey {
    LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305, key).expect("a 32-byte key"))
}

fn seal(key: &[u8; 32], nonce: [u8; 12], aad: &[u8], data: &[u8]) -> Vec<u8> {
    let mut out = data.to_vec();
    aead(key)
        .seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(aad), &mut out)
        .expect("ChaCha20-Poly1305 seals");
    out
}

fn open(key: &[u8; 32], nonce: [u8; 12], aad: &[u8], sealed: &[u8]) -> Result<Vec<u8>, HybridError> {
    let mut buf = sealed.to_vec();
    let n = aead(key)
        .open_in_place(Nonce::assume_unique_for_key(nonce), Aad::from(aad), &mut buf)
        .map_err(|_| HybridError::DoesNotOpen)?
        .len();
    buf.truncate(n);
    Ok(buf)
}

fn check_encaps(ek: &[u8], ss_m: &[u8], ct_m: &[u8]) -> Result<(), HybridError> {
    if ek.len() != kem::PUBLIC_BYTES || ss_m.len() != SHARED_BYTES || ct_m.len() != CIPHERTEXT_BYTES {
        return Err(HybridError::BadKey);
    }
    Ok(())
}

// ── Whispers ─────────────────────────────────────────────────────────────────────────────────

/// A whisper sealed with a given encapsulation (the vectors' deterministic part).
pub fn whisper_seal_with(sender_secret: &[u8; X], recipient_pub: &[u8; X], recipient_ek: &[u8], data: &[u8], ss_m: &[u8], ct_m: &[u8]) -> Result<Vec<u8>, HybridError> {
    check_encaps(recipient_ek, ss_m, ct_m)?;
    let ss_x = x25519(sender_secret, recipient_pub)?;
    let (key, nonce) = combine(&ss_x, ss_m, WHISPER_LABEL, &x25519_public(sender_secret), recipient_pub, recipient_ek, ct_m);
    Ok([WHISPER_MAGIC.as_slice(), ct_m, &seal(&key, nonce, WHISPER_MAGIC, data)].concat())
}

/// Seal `data` from the sender to the recipient (X25519 + ML-KEM-768), fresh encapsulation.
pub fn whisper_seal(sender_secret: &[u8; X], recipient_pub: &[u8; X], recipient_ek: &[u8], data: &[u8]) -> Result<Vec<u8>, HybridError> {
    let (ct_m, ss_m) = kem::encapsulate(recipient_ek).ok_or(HybridError::BadKey)?;
    whisper_seal_with(sender_secret, recipient_pub, recipient_ek, data, &ss_m, &ct_m)
}

/// True when `blob` has the shape of a hybrid whisper (magic and minimum length).
pub fn is_whisper_v2(blob: &[u8]) -> bool {
    blob.len() >= WHISPER_V2_MIN_BYTES && &blob[..4] == WHISPER_MAGIC
}

/// Open a hybrid whisper with the recipient's X25519 secret and ML-KEM-768 key.
pub fn whisper_open(recipient_secret: &[u8; X], kem_key: &KemKey, sender_pub: &[u8; X], blob: &[u8]) -> Result<Vec<u8>, HybridError> {
    if !is_whisper_v2(blob) {
        return Err(HybridError::DoesNotOpen);
    }
    let ct_m = &blob[4..4 + CIPHERTEXT_BYTES];
    let ss_m = kem::decapsulate(kem_key, ct_m).ok_or(HybridError::DoesNotOpen)?;
    let ss_x = x25519(recipient_secret, sender_pub)?;
    let (key, nonce) = combine(&ss_x, &ss_m, WHISPER_LABEL, sender_pub, &x25519_public(recipient_secret), &kem::public_bytes(kem_key), ct_m);
    open(&key, nonce, WHISPER_MAGIC, &blob[4 + CIPHERTEXT_BYTES..])
}

// ── P2P SDP offers and answers ───────────────────────────────────────────────────────────────

/// An SDP sealed with a given ephemeral X25519 secret and encapsulation (the vectors' part).
pub fn p2p_seal_with(ephemeral_secret: &[u8; X], recipient_pub: &[u8; X], recipient_ek: &[u8], data: &[u8], ss_m: &[u8], ct_m: &[u8]) -> Result<Vec<u8>, HybridError> {
    check_encaps(recipient_ek, ss_m, ct_m)?;
    let epk = x25519_public(ephemeral_secret);
    let ss_x = x25519(ephemeral_secret, recipient_pub)?;
    let (key, nonce) = combine(&ss_x, ss_m, P2P_LABEL, &epk, recipient_pub, recipient_ek, ct_m);
    Ok([P2P_MAGIC.as_slice(), &epk, ct_m, &seal(&key, nonce, P2P_MAGIC, data)].concat())
}

/// Seal `data` to the recipient under a fresh ephemeral X25519 key and a fresh encapsulation.
pub fn p2p_seal(recipient_pub: &[u8; X], recipient_ek: &[u8], data: &[u8]) -> Result<Vec<u8>, HybridError> {
    let (ct_m, ss_m) = kem::encapsulate(recipient_ek).ok_or(HybridError::BadKey)?;
    let mut eph = [0u8; X];
    aws_lc_rs::rand::fill(&mut eph).map_err(|_| HybridError::BadKey)?;
    p2p_seal_with(&eph, recipient_pub, recipient_ek, data, &ss_m, &ct_m)
}

/// True when `blob` has the shape of a hybrid P2P blob (magic and minimum length).
pub fn is_p2p_v2(blob: &[u8]) -> bool {
    blob.len() >= P2P_V2_MIN_BYTES && &blob[..4] == P2P_MAGIC
}

/// Open a hybrid P2P blob with the recipient's X25519 secret and ML-KEM-768 key.
pub fn p2p_open(recipient_secret: &[u8; X], kem_key: &KemKey, blob: &[u8]) -> Result<Vec<u8>, HybridError> {
    ephemeral_open(recipient_secret, kem_key, blob, P2P_MAGIC, P2P_LABEL)
}

/// Open only a purpose-separated H4 hybrid ciphertext.
pub fn h4_open(recipient_secret: &[u8; X], kem_key: &KemKey, blob: &[u8]) -> Result<Vec<u8>, HybridError> {
    ephemeral_open(recipient_secret, kem_key, blob, b"NHv1", b"noesis-h4-telos-v1")
}

fn ephemeral_open(recipient_secret: &[u8; X], kem_key: &KemKey, blob: &[u8], magic: &[u8; 4], label: &[u8]) -> Result<Vec<u8>, HybridError> {
    if blob.len() < P2P_V2_MIN_BYTES || &blob[..4] != magic {
        return Err(HybridError::DoesNotOpen);
    }
    let mut epk = [0u8; X];
    epk.copy_from_slice(&blob[4..4 + X]);
    let ct_m = &blob[4 + X..4 + X + CIPHERTEXT_BYTES];
    let ss_m = kem::decapsulate(kem_key, ct_m).ok_or(HybridError::DoesNotOpen)?;
    let ss_x = x25519(recipient_secret, &epk)?;
    let (key, nonce) = combine(&ss_x, &ss_m, label, &epk, &x25519_public(recipient_secret), &kem::public_bytes(kem_key), ct_m);
    open(&key, nonce, magic, &blob[4 + X + CIPHERTEXT_BYTES..])
}
