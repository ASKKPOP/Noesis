//! P-GRIDIP-02. A local registration must name the currently linked Grid and Nous.
//! Only the three metadata fields leave this Mac.
use crate::brain::Brain;
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const PATH: &str = "/api/v1/civic/ip-rights";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Registration {
    grid_url: String,
    civic_did: String,
    id: String,
    title: String,
    kind: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Right {
    id: String,
    kind: String,
    title: String,
}

impl Right {
    fn valid(&self) -> bool {
        self.id.len() == 36
            && self.id.bytes().enumerate().all(|(i, c)| match i {
                8 | 13 | 18 | 23 => c == b'-',
                _ => c.is_ascii_digit() || matches!(c, b'a'..=b'f'),
            })
            && matches!(
                self.kind.as_str(),
                "Copyright"
                    | "Software"
                    | "Patent"
                    | "Trademark"
                    | "Design"
                    | "License"
                    | "Trade secret (metadata only)"
                    | "Other right"
            )
            && (1..=200).contains(&self.title.chars().count())
            && self.title.trim() == self.title
            && !self.title.chars().any(char::is_control)
    }
}

fn registration(body: &[u8], grid: &str, civic: &str) -> Result<Right, StatusCode> {
    let cmd: Registration = serde_json::from_slice(body).map_err(|_| StatusCode::BAD_REQUEST)?;
    if cmd.grid_url != grid || cmd.civic_did != civic {
        return Err(StatusCode::FORBIDDEN);
    }
    let right = Right {
        id: cmd.id,
        kind: cmd.kind,
        title: cmd.title,
    };
    right
        .valid()
        .then_some(right)
        .ok_or(StatusCode::BAD_REQUEST)
}

fn checked_reply(body: &str, grid: &str, civic: &str, submitted: Option<&Right>) -> Option<Value> {
    let mut reply: Value = serde_json::from_str(body).ok()?;
    if reply["civic_did"] != civic {
        return None;
    }
    if let Some(right) = submitted {
        if reply["right"] != json!(right) {
            return None;
        }
        Some(json!({"grid_url":grid,"civic_did":civic,"right":right}))
    } else {
        let rights: Vec<Right> = serde_json::from_value(reply["rights"].take()).ok()?;
        if !rights.iter().all(Right::valid) {
            return None;
        }
        Some(json!({"grid_url":grid,"civic_did":civic,"rights":rights}))
    }
}

impl Brain {
    pub(crate) async fn local_ip_rights(&self, body: Option<&[u8]>) -> Result<Value, StatusCode> {
        let link = self.grid.get().ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
        let civic = link.tokens.civic_did();
        let grid = reqwest::Url::parse(&link.base_url)
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
            .origin()
            .ascii_serialization();
        if civic.trim().is_empty() || grid == "null" {
            return Err(StatusCode::SERVICE_UNAVAILABLE);
        }
        let submitted = body
            .map(|data| registration(data, &grid, civic))
            .transpose()?;
        let (status, text) = if let Some(right) = &submitted {
            let request = self
                .desktop_post(PATH, |origin, did| origin == grid && did == civic)
                .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
            let _activity = link.activity.begin(crate::activity::Kind::Grid);
            let response = request
                .header("content-type", "application/json")
                .body(json!(right).to_string())
                .send()
                .await
                .map_err(|_| StatusCode::BAD_GATEWAY)?;
            (
                response.status().as_u16(),
                response.text().await.map_err(|_| StatusCode::BAD_GATEWAY)?,
            )
        } else {
            link.get_explorer_text(PATH)
                .await
                .ok_or(StatusCode::BAD_GATEWAY)?
        };
        match status {
            200 => checked_reply(&text, &grid, civic, submitted.as_ref())
                .ok_or(StatusCode::BAD_GATEWAY),
            400..=599 => Err(StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY)),
            _ => Err(StatusCode::BAD_GATEWAY),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::{
        prelude::*,
        test_runner::{Config, RngSeed, TestRunner},
    };

    // Minimized scope mutation from seed 161401.
    #[test]
    fn same_grid_different_civic_rejected() {
        let body = json!({"grid_url":"https://a.test","civic_did":"did:civic:noesis:0x",
            "id":"00000000-cc73-4bef-9720-2133b99f30e2","kind":"Design","title":"作品 a"});
        assert_eq!(
            registration(
                body.to_string().as_bytes(),
                "https://a.test",
                "did:civic:noesis:0"
            )
            .err(),
            Some(StatusCode::FORBIDDEN)
        );
    }

    #[test]
    fn metadata_stays_in_scope() {
        // P-GRIDIP-02. Replay registration and reads across changes of owner and Grid.
        let strategy = (
            any::<u32>(),
            "[a-z]{1,15}",
            prop::collection::vec(0u8..7, 1..12),
        );
        for seed in [161401, 161402] {
            eprintln!("P-GRIDIP-02 seed {seed}");
            let mut runner = TestRunner::new(Config {
                cases: 1000,
                rng_seed: RngSeed::Fixed(seed),
                failure_persistence: None,
                ..Config::default()
            });
            runner
                .run(&strategy, |(number, suffix, steps)| {
                    let grid = format!("https://{suffix}.test");
                    let civic = format!("did:civic:noesis:{number}");
                    let id = format!("{number:08x}-cc73-4bef-9720-2133b99f30e2");
                    let title = format!("作品 {suffix}");
                    let metadata = json!({"id":id,"title":title,"kind":"Design"});
                    for step in steps {
                        let mut body = metadata.clone();
                        body["grid_url"] = json!(grid);
                        body["civic_did"] = json!(civic);
                        match step {
                            1 => body["grid_url"] = json!(format!("{grid}.other")),
                            2 => body["civic_did"] = json!(format!("{civic}x")),
                            3 => body["details"] = json!(suffix),
                            4 => body["reference"] = json!(grid),
                            5 => body["title"] = json!("a".repeat(201)),
                            6 => body["title"] = json!(format!("{suffix}\n")),
                            _ => {}
                        }
                        let result = registration(body.to_string().as_bytes(), &grid, &civic);
                        prop_assert_eq!(result.is_ok(), step == 0);
                        if let Ok(right) = result {
                            prop_assert_eq!(json!(right), metadata.clone());
                        }
                        let expected: Right = serde_json::from_value(metadata.clone()).unwrap();
                        let mut receipt = json!({"civic_did":civic,"right":metadata});
                        let mut list = json!({"civic_did":civic,"rights":[metadata]});
                        if step == 2 {
                            receipt["civic_did"] = body["civic_did"].clone();
                            list["civic_did"] = body["civic_did"].clone();
                        }
                        if step == 1 {
                            receipt["right"]["title"] = json!(suffix);
                        }
                        prop_assert_eq!(
                            checked_reply(&receipt.to_string(), &grid, &civic, Some(&expected))
                                .is_some(),
                            step != 1 && step != 2
                        );
                        prop_assert_eq!(
                            checked_reply(&list.to_string(), &grid, &civic, None).is_some(),
                            step != 2
                        );
                    }
                    Ok(())
                })
                .unwrap();
        }
    }
}
