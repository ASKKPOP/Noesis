//! Read-only service views for the Nous Desktop Grid Explorer.
use noesis_brain::json::Value;

use crate::brain::Brain;

/// The desktop chooses a section. Only the Brain chooses the upstream path.
pub(crate) fn service_path(section: &str) -> Option<&'static str> {
    match section {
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
            Some((200..=299, data @ Value::Object(_))) => Value::Object(vec![
                ("status".into(), Value::Str("ready".into())),
                ("data".into(), data),
            ]),
            Some((401 | 403 | 409, _)) => status("access_required"),
            _ => status("unavailable"),
        }
    }
}
