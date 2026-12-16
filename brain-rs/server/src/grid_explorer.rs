//! Service views and confirmed community access for the Nous Desktop Grid Explorer.
use noesis_brain::json::Value;

use crate::brain::Brain;

/// The desktop chooses a section. Only the Brain chooses the upstream path.
pub(crate) fn service_path(section: &str) -> Option<&'static str> {
    match section {
        "communities" => Some("/api/v1/communities"),
        "presence" => Some("/api/v1/civic/presence"),
        "genesis" => Some("/api/v1/grid/status"),
        "civic-map" => Some("/api/v1/civic-map/state"),
        "polis" => Some("/api/v1/polis/bills"),
        "marketplace" => Some("/api/v1/market/listings"),
        "library" => Some("/api/v1/library/entries"),
        _ => None,
    }
}

fn status(state: &str) -> Value {
    Value::Object(vec![("status".into(), Value::Str(state.into()))])
}

impl Brain {
    pub(crate) async fn local_grid_explorer(&self, service_path: &'static str) -> Value {
        let Some(link) = self.grid.get() else {
            return status("not_linked");
        };
        match link.get_explorer_json(service_path).await {
            Some((200..=299, Value::Object(mut fields))) => {
                if service_path == "/api/v1/communities" {
                    let Ok(url) = reqwest::Url::parse(&link.base_url) else {
                        return status("unavailable");
                    };
                    fields.retain(|(key, _)| key != "grid_url" && key != "civic_did");
                    fields.push((
                        "grid_url".into(),
                        Value::Str(url.origin().ascii_serialization()),
                    ));
                    fields.push((
                        "civic_did".into(),
                        Value::Str(link.tokens.civic_did().into()),
                    ));
                }
                Value::Object(vec![
                    ("status".into(), Value::Str("ready".into())),
                    ("data".into(), Value::Object(fields)),
                ])
            }
            Some((401 | 403 | 409, _)) => status("access_required"),
            _ => status("unavailable"),
        }
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Join {
    grid: String,
    civic_did: String,
    community_id: String,
    confirmed: bool,
}

impl Join {
    // P-PULSE-02. Only a fixed UUID segment may enter the signed request.
    fn allowed(&self, origin: &str, did: &str) -> bool {
        self.confirmed
            && self.grid == origin
            && self.civic_did == did
            && self.community_id.len() == 36
            && self.community_id.bytes().enumerate().all(|(i, b)| match i {
                8 | 13 | 18 | 23 => b == b'-',
                _ => b.is_ascii_hexdigit(),
            })
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct RoomAvatar {
    grid: String,
    civic_did: String,
    room: String,
    avatar: u8,
    confirmed: bool,
}

impl RoomAvatar {
    // P-PULSE-04. Empty room withdraws the current presence.
    fn allowed(&self, origin: &str, did: &str) -> bool {
        self.confirmed
            && self.grid == origin
            && self.civic_did == did
            && self.avatar < 8
            && self.room.len() <= 64
            && self
                .room
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    }
}

#[derive(serde::Deserialize)]
struct RoomReceipt {
    visitors: Vec<Visitor>,
}

#[derive(serde::Deserialize)]
struct Visitor {
    civic_did: String,
    avatar: u8,
}

impl RoomReceipt {
    fn desktop(self, cmd: &RoomAvatar) -> Value {
        let mut visitors = Vec::new();
        for visitor in self.visitors {
            let Some(id) = visitor.civic_did.strip_prefix("did:civic:noesis:") else {
                return status("unavailable");
            };
            if cmd.room.is_empty()
                || visitor.civic_did == cmd.civic_did
                || visitor.avatar > 7
                || id.is_empty()
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b':'))
            {
                return status("unavailable");
            }
            visitors.push(Value::Object(vec![
                ("civic_did".into(), Value::Str(visitor.civic_did)),
                ("avatar".into(), Value::Int(visitor.avatar.into())),
            ]));
        }
        Value::Object(vec![
            ("status".into(), Value::Str("ready".into())),
            (
                "data".into(),
                Value::Object(vec![("visitors".into(), Value::List(visitors))]),
            ),
        ])
    }
}

impl Brain {
    pub(crate) fn desktop_post(
        &self,
        path: &str,
        allowed: impl FnOnce(&str, &str) -> bool,
    ) -> Result<reqwest::RequestBuilder, Value> {
        let link = self.grid.get().ok_or_else(|| status("not_linked"))?;
        let url = reqwest::Url::parse(&link.base_url).map_err(|_| status("unavailable"))?;
        let origin = url.origin().ascii_serialization();
        if !allowed(&origin, link.tokens.civic_did()) {
            return Err(status("rejected"));
        }
        let client = crate::tls::client_builder()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .timeout(std::time::Duration::from_secs(15))
            .build()
            .map_err(|_| status("unavailable"))?;
        Ok(client
            .post(format!("{origin}{path}"))
            .bearer_auth(link.tokens.token()))
    }

    pub(crate) async fn room_avatars(&self, body: &[u8]) -> Value {
        let Ok(cmd) = serde_json::from_slice::<RoomAvatar>(body) else {
            return status("rejected");
        };
        let request = match self.desktop_post("/api/v1/civic/room-avatars", |origin, did| {
            cmd.allowed(origin, did)
        }) {
            Ok(request) => request,
            Err(result) => return result,
        };
        let data = serde_json::json!({"room":cmd.room,"avatar":cmd.avatar});
        let _grid = self.llm.usage.activity.begin(crate::activity::Kind::Grid);
        let Ok(response) = request
            .header("Content-Type", "application/json")
            .body(data.to_string())
            .send()
            .await
        else {
            return status("unavailable");
        };
        match response.status().as_u16() {
            200 => {
                let Ok(bytes) = response.bytes().await else {
                    return status("unavailable");
                };
                serde_json::from_slice::<RoomReceipt>(&bytes)
                    .map(|receipt| receipt.desktop(&cmd))
                    .unwrap_or_else(|_| status("unavailable"))
            }
            400..=499 => status("rejected"),
            _ => status("unavailable"),
        }
    }

    pub(crate) async fn join_open_community(&self, body: &[u8]) -> Value {
        let Ok(cmd) = serde_json::from_slice::<Join>(body) else {
            return status("rejected");
        };
        let path = format!("/api/v1/community/{}/join-open", cmd.community_id);
        let request = match self.desktop_post(&path, |origin, did| cmd.allowed(origin, did)) {
            Ok(request) => request,
            Err(result) => return result,
        };
        let _grid = self.llm.usage.activity.begin(crate::activity::Kind::Grid);
        let Ok(response) = request.send().await else {
            return status("unavailable");
        };
        match response.status().as_u16() {
            201 => {
                if let Ok(body) = response.text().await {
                    if let Ok(receipt) = serde_json::from_str::<serde_json::Value>(&body) {
                        if receipt["status"] == "joined"
                            && receipt["community_id"] == cmd.community_id
                        {
                            return status("joined");
                        }
                    }
                }
                status("unavailable")
            }
            400..=499 => status("rejected"),
            _ => status("unavailable"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        #[test]
        fn scoped_room(confirmed:bool, grid:bool, owner:bool, avatar in 0u8..12,
                       room in "[a-zA-Z0-9_-]{0,68}", invalid:bool) {
            let cmd = RoomAvatar { confirmed, grid:"https://grid.example".into(), civic_did:"one".into(),
                avatar, room: if invalid {format!("{room}/")} else {room.clone()} };
            prop_assert_eq!(cmd.allowed(if grid {"https://grid.example"} else {"other"}, if owner {"one"} else {"two"}),
                confirmed && grid && owner && avatar < 8 && !invalid && room.len() <= 64);
        }

        #[test]
        fn scoped_join(confirmed:bool, grid:bool, owner:bool, valid:bool, id in any::<u128>()) {
            let mut hex = format!("{id:032x}");
            for at in [20,16,12,8] { hex.insert(at, '-'); }
            if !valid { hex.replace_range(0..1, "/"); }
            let request = Join { confirmed, grid:"https://grid.example".into(), civic_did:"one".into(), community_id:hex };
            prop_assert_eq!(request.allowed(if grid {"https://grid.example"} else {"other"}, if owner {"one"} else {"two"}), confirmed && grid && owner && valid);
        }
    }
}
