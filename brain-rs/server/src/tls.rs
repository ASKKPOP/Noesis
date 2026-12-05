//! The TLS of every outgoing HTTPS connection the Brain makes: to the Grid, to Anthropic, to a
//! remote Ollama (D-PQC-01 P0, 2026-12-05).
//!
//! rustls with the aws-lc-rs provider, preferring the hybrid key exchange X25519MLKEM768
//! (FIPS 203 ML-KEM-768 together with X25519): a recorded session cannot be opened later by a
//! quantum computer, and while ML-KEM is new, X25519 still has to be broken too. A server that
//! does not offer it gets X25519 or P-256 as before. reqwest's own `rustls-tls` feature builds
//! its config on the `ring` provider, which has no ML-KEM, so every client starts here.

use std::sync::Arc;

/// A reqwest client builder that uses [`config`].
pub fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder().use_preconfigured_tls(config())
}

/// A client with no other settings (what `reqwest::Client::new()` was).
pub fn client() -> reqwest::Client {
    client_builder().build().expect("a client with only a TLS config always builds")
}

/// The rustls client config: aws-lc-rs, X25519MLKEM768 first, TLS 1.2 and 1.3, webpki roots.
pub fn config() -> rustls::ClientConfig {
    let roots = rustls::RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
    rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::aws_lc_rs::default_provider()))
        .with_safe_default_protocol_versions()
        .expect("aws-lc-rs supports the default protocol versions")
        .with_root_certificates(roots)
        .with_no_client_auth()
}

#[cfg(test)]
mod tests {
    use super::*;
    use rustls::NamedGroup;

    #[test]
    fn ml_kem_hybrid_is_offered_first() {
        let groups: Vec<NamedGroup> = config().crypto_provider().kx_groups.iter().map(|g| g.name()).collect();
        assert_eq!(groups.first(), Some(&NamedGroup::X25519MLKEM768), "groups: {groups:?}");
        assert!(groups.contains(&NamedGroup::X25519), "a classical fallback stays: {groups:?}");
    }

    /// Run by hand: `cargo test -p noesis-brain-server tls -- --ignored` (PQ_CHECK_HOST to change host).
    #[test]
    #[ignore = "network"]
    fn live_host_negotiates_ml_kem() {
        let host = std::env::var("PQ_CHECK_HOST").unwrap_or_else(|_| "api.noesiis.com".to_string());
        let name = rustls::pki_types::ServerName::try_from(host.clone()).unwrap();
        let mut conn = rustls::ClientConnection::new(Arc::new(config()), name).unwrap();
        let mut sock = std::net::TcpStream::connect((host.as_str(), 443)).unwrap();
        while conn.is_handshaking() {
            conn.complete_io(&mut sock).unwrap();
        }
        let group = conn.negotiated_key_exchange_group().map(|g| g.name());
        println!("{host}: {:?} {:?}", conn.protocol_version(), group);
        assert_eq!(group, Some(NamedGroup::X25519MLKEM768));
    }

    #[test]
    fn clients_build() {
        let _ = client();
        let _ = client_builder().connect_timeout(std::time::Duration::from_secs(1)).build().unwrap();
    }
}
