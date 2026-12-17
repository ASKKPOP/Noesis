// Read one immutable public document independently of any inference provider.
// No model inputs, provider headers, cookies, redirects or user-defined URLs.
use super::*;
use crate::autonomy_research::Locator;
pub(super) const TOPIC: &str = "Robots Exclusion Protocol for automatic clients";
pub(super) const URL: &str = "https://www.rfc-editor.org/rfc/rfc9309.txt";
const SHA: &str = "f633915daaa15b943cae56545d333bcf3ba4d156599e4555499686d6699fb207";

fn verified(status: u16, current: bool, digest: &str) -> bool {
    current && status == 200 && digest == SHA
}

pub(super) async fn read(current: impl Fn() -> bool) -> Option<PublicEvidence> {
    let client = crate::tls::client_builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .ok()?;
    if !current() {
        return None;
    }
    let mut response = client.get(URL).send().await.ok()?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > 32768 {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    let digest = format!("{:x}", Sha256::digest(&bytes));
    if !verified(response.status().as_u16(), current(), &digest) {
        return None;
    }
    let excerpt = std::str::from_utf8(&bytes)
        .ok()?
        .split_once("Abstract")?
        .1
        .split_once("Status of This Memo")?
        .0
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    Some(PublicEvidence {
        status: "retrieved".into(),
        requested_url: URL.into(),
        fetched_at: crate::brain::now_isoformat(),
        content_type: "text/plain".into(),
        source_kind: "standard".into(),
        body_sha256: digest,
        locator: Locator {
            basis: "extracted_text".into(),
            start: 0,
            end: excerpt.chars().count(),
        },
        excerpt_truncated: true,
        excerpt,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        // P-PUBLICREAD-01
        #[test]
        fn only_matching_standard(status in prop_oneof![Just(200u16),100u16..600], current in any::<bool>(),
            matched in any::<bool>(), data in prop::collection::vec(any::<u8>(),0..400)) {
            let hash = if matched { SHA.into() } else { format!("{:x}",Sha256::digest(&data)) };
            prop_assert_eq!(verified(status,current,&hash),status==200 && current && matched);
        }
    }

    #[tokio::test]
    #[ignore = "live RFC Editor"]
    async fn live_standard() {
        let source = read(|| true).await.unwrap();
        assert_eq!(source.body_sha256, SHA);
        assert_eq!(source.requested_url, URL);
        assert!(source.excerpt.contains("Robots Exclusion Protocol"));
        assert_eq!(findings(TOPIC, &[source]).len(), 1);
    }
}
