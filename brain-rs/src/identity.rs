//! The Nous ID a Brain goes by when `NOUS_DID` is not given (D-ID-02, P-ENROLL-01).
//! Same rule as `brain/src/noesis_brain/identity.py`, checked against the same fixture.

/// The three system agents keep `did:noesis:<name>`.
pub const SYSTEM_AGENTS: [&str; 3] = ["sophia", "hermes", "themis"];

/// Lower-case, every run of characters outside `[a-z0-9_-]` becomes one `-`, then `-` is
/// trimmed from both ends.
pub fn slugify_nous_name(name: &str) -> String {
    let mut out = String::new();
    let mut in_run = false;
    for c in name.to_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-' {
            out.push(c);
            in_run = false;
        } else if !in_run {
            out.push('-');
            in_run = true;
        }
    }
    out.trim_matches('-').to_string()
}

/// `did:noesis:nous:<slug>`, or `did:noesis:<name>` for a system agent; `None` when the
/// name has no letter or digit to make an ID from.
pub fn default_nous_did(name: &str) -> Option<String> {
    let slug = slugify_nous_name(name);
    if slug.is_empty() {
        return None;
    }
    Some(if SYSTEM_AGENTS.contains(&slug.as_str()) { format!("did:noesis:{slug}") } else { format!("did:noesis:nous:{slug}") })
}

/// `NOUS_DID` when it is set and not blank (stripped), else the default for this name.
pub fn nous_did(name: &str, nous_did_env: Option<&str>) -> Option<String> {
    match nous_did_env.map(crate::pytext::strip) {
        Some(did) if !did.is_empty() => Some(did.to_string()),
        _ => default_nous_did(name),
    }
}
