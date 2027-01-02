//! P-WRITE-22. Only parse the current owner message, never history or model output.
use noesis_brain::json::{self, Value};

pub(crate) fn arguments(text: &str) -> Option<Value> {
    let text = text.strip_prefix("Use my_skill_learn exactly once with these arguments ")?;
    let text = text.strip_suffix(" /no_think").unwrap_or(text);
    let raw = text
        .strip_suffix(". Return a short confirmation.")
        .unwrap_or(text);
    // The parity parser accepts duplicate keys and nonfinite numbers. Require
    // unambiguous flat JSON before handing off to the actual skill validator.
    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    #[allow(dead_code)]
    struct Fields {
        name: String,
        action: String,
        description: Option<String>,
        instructions: Option<String>,
        expected_version: Option<i64>,
        version: Option<i64>,
        source: Option<String>,
        reason: Option<String>,
        success: Option<bool>,
    }
    let fields = serde_json::from_str::<Fields>(raw).ok()?;
    if !matches!(
        fields.action.as_str(),
        "create" | "revise" | "restore" | "outcome"
    ) {
        return None;
    }
    match json::parse(raw)? {
        args @ Value::Object(_) => Some(args),
        _ => None,
    }
}
