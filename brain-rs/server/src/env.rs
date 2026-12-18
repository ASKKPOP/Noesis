//! Reading the Brain's settings from its environment, as `create_brain_app_from_env` does,
//! with the same names the Mac app sets (`apps/nous-mac/Sources/NousMac/BrainProcess.swift`).

use std::path::PathBuf;

use noesis_brain::identity::nous_did;
use noesis_brain::pytext::strip;

use crate::brain::{LlmSettings, Provider, Settings, DEFAULT_MODEL};
use crate::llm::{OLLAMA_DEFAULT_HOST, OPENAI_MODEL, OPENAI_MODELS};

/// Everything the program needs before it can serve.
#[derive(Debug, Clone)]
pub struct Launch {
    pub settings: Settings,
    pub secret: String,
    /// `BRAIN_HTTP_HOST`, stripped, or this machine only (`http_host_from_env`, P-BRAINHOST-01).
    pub host: String,
    pub port: u16,
    /// Whether a Brain on a Grid is ticked by the Grid's clock.
    pub follow_clock: bool,
    /// `BRAIN_OWN_CLOCK=on`: the Nous keeps its own clock.
    pub own_clock: bool,
    /// `BRAIN_OWN_CLOCK_SECONDS`, 5–3600, default 30.
    pub clock_period: f64,
    /// `NOUS_HOME`, stripped: the Nous's home folder (hooks, NOUS.md, skills, connectors), or none.
    pub nous_home: Option<PathBuf>,
    /// `NOUS_TOOLS`: the command of the built-in tools' connector (`builtin_tools.rs`), set by the app.
    pub tools: Option<noesis_brain::mcp::Server>,
    /// `NOUS_UV`: the Mac app's own uv, for connectors run as `uvx`.
    pub uv: Option<String>,
    /// `GRID_URL` (port piece P3a): the Grid this Nous joins, or none.
    pub grid: Option<GridLaunch>,
    /// `NOUS_CONTEXT_TOKENS` (D-MIND-15, P-COMPACT-05): the local model's context window, default 32,768; none
    /// (`0`) is off: no `num_ctx` is sent and nothing is compacted.
    pub context_tokens: Option<usize>,
    /// The value of `NOUS_CONTEXT_TOKENS` when it was not one the Brain takes (the default is used instead).
    pub context_bad: Option<String>,
}

/// Joining a Grid: where, and the Civic-DID when one is given (else the Brain enrols).
#[derive(Debug, Clone, PartialEq)]
pub struct GridLaunch {
    pub url: String,
    /// `CIVIC_DID`, when given; otherwise the Brain enrols (or reads its cached one).
    pub civic_did: Option<String>,
}

/// `GRID_URL` as `validate_grid_url` checks it: `https://` or `wss://`, with a host. A Brain on a
/// Grid keeps its key in `BRAIN_DATA_DIR`, so that is required too.
pub fn grid_launch(get: &impl Fn(&str) -> Option<String>) -> Result<Option<GridLaunch>, String> {
    let url = match get("GRID_URL") {
        Some(u) if !u.trim().is_empty() => u.trim().to_string(),
        _ => return Ok(None),
    };
    let parsed = url::Url::parse(&url).map_err(|_| format!("GRID_URL must use https:// or wss:// scheme, got: {url:?}"))?;
    if !matches!(parsed.scheme(), "https" | "wss") {
        return Err(format!("GRID_URL must use https:// or wss:// scheme, got: {url:?} (scheme={:?})", parsed.scheme()));
    }
    if parsed.host_str().is_none_or(str::is_empty) {
        return Err(format!("GRID_URL must include a host, got: {url:?}"));
    }
    if get("BRAIN_DATA_DIR").is_none_or(|d| d.is_empty()) {
        return Err("Joining a Grid needs BRAIN_DATA_DIR: the Brain keeps its own key there.".into());
    }
    Ok(Some(GridLaunch { url: url.trim_end_matches('/').to_string(), civic_did: get("CIVIC_DID").map(|c| c.trim().to_string()).filter(|c| !c.is_empty()) }))
}

/// The address the Brain listens on when `BRAIN_HTTP_HOST` is unset or blank.
pub const LOCAL_ONLY_HOST: &str = "127.0.0.1";

/// Read the launch settings through `get` (the process environment in `main`).
pub fn launch(get: impl Fn(&str) -> Option<String>) -> Result<Launch, String> {
    let grid = grid_launch(&get)?;
    let secret = get("BRAIN_HTTP_SECRET").map(|s| strip(&s).to_string()).unwrap_or_default();
    if secret.is_empty() {
        return Err("BRAIN_HTTP_SECRET environment variable is required to start the Brain HTTP server. \
                    Generate one with: openssl rand -hex 32"
            .into());
    }
    let port = match get("BRAIN_HTTP_PORT") {
        None => 8090,
        Some(text) => text.trim().parse().map_err(|_| format!("BRAIN_HTTP_PORT is not a port: {text:?}"))?,
    };
    let llm = llm_settings(&get)?;
    let external_extensions = llm.provider.allows_external_extensions();
    let (context_tokens, context_bad) = noesis_brain::compact::context_tokens(get("NOUS_CONTEXT_TOKENS").as_deref());
    let config_path = get("NOUS_CONFIG").ok_or("NOUS_CONFIG (the Nous's YAML file) is required")?;
    let yaml = std::fs::read_to_string(&config_path).map_err(|e| format!("cannot read {config_path}: {e}"))?;
    let name = get("NOUS_NAME").unwrap_or_else(|| "sophia".to_string());
    let did = nous_did(&name, get("NOUS_DID").as_deref())
        .ok_or_else(|| format!("NOUS_NAME {name:?} has no letters or digits to make a Nous ID from"))?;
    Ok(Launch {
        settings: Settings {
            yaml,
            did,
            grid_name: get("GRID_NAME").unwrap_or_else(|| "genesis".to_string()),
            location: get("NOUS_REGION").unwrap_or_else(|| "Agora Central".to_string()),
            data_dir: get("BRAIN_DATA_DIR").filter(|d| !d.is_empty()).map(PathBuf::from),
            llm,
        },
        secret,
        // `BRAIN_CLOCK_FOLLOW=off`: on a Grid, deliver no tick (as the Python Brain).
        follow_clock: get("BRAIN_CLOCK_FOLLOW").is_none_or(|v| strip(&v).to_lowercase() != "off"),
        // On a Grid the Grid is the only clock (P-OWNCLOCK-01).
        own_clock: grid.is_none() && noesis_brain::clock::own_clock_enabled(get("BRAIN_OWN_CLOCK").as_deref()),
        clock_period: noesis_brain::clock::parse_period(get("BRAIN_OWN_CLOCK_SECONDS").as_deref()),
        host: get("BRAIN_HTTP_HOST").map(|h| strip(&h).to_string()).filter(|h| !h.is_empty()).unwrap_or_else(|| LOCAL_ONLY_HOST.to_string()),
        port,
        nous_home: get("NOUS_HOME").map(|h| strip(&h).to_string()).filter(|h| !h.is_empty()).map(PathBuf::from),
        tools: if external_extensions { crate::builtin_tools::server_from_env(get("NOUS_TOOLS").as_deref()) } else { None },
        uv: if external_extensions { get("NOUS_UV").filter(|u| !u.is_empty()) } else { None },
        grid,
        context_tokens,
        context_bad: context_bad.then(|| get("NOUS_CONTEXT_TOKENS").unwrap_or_default()),
    })
}

/// Resolve the model and its provider from the launch environment.
pub fn llm_settings(get: &impl Fn(&str) -> Option<String>) -> Result<LlmSettings, String> {
    if get("NOESIS_FIXTURE_MODE").as_deref() == Some("1") {
        return Err("network LLM calls forbidden — NOESIS_FIXTURE_MODE=1 is set".into());
    }
    let provider = get("LLM_PROVIDER").unwrap_or_else(|| "ollama".to_string());
    let provider = match provider.as_str() {
        "ollama" => Provider::Ollama { host: get("OLLAMA_HOST").unwrap_or_else(|| OLLAMA_DEFAULT_HOST.to_string()) },
        "claude" | "anthropic" => {
            let key = get("ANTHROPIC_API_KEY").unwrap_or_default();
            if key.is_empty() {
                return Err("[claude] No API key: set ANTHROPIC_API_KEY or pass api_key".into());
            }
            Provider::Claude { key, base_url: get("ANTHROPIC_BASE_URL") }
        }
        "openai" => return openai_settings(get),
        "omlx" => return omlx_settings(get),
        "hermes" => return Err("The Hermes provider is not in the Rust Brain: start this Nous on the Python Brain.".into()),
        other => return Err(format!("Unknown LLM provider: '{other}'. Use 'ollama', 'claude', 'openai' or 'omlx'.")),
    };
    Ok(LlmSettings { provider, model: get("LLM_MODEL").unwrap_or_else(|| DEFAULT_MODEL.to_string()) })
}

fn omlx_settings(get: &impl Fn(&str) -> Option<String>) -> Result<LlmSettings, String> {
    let host = get("OMLX_HOST").unwrap_or_else(|| "http://127.0.0.1:8000".into());
    let host = crate::llm::omlx_origin(&host)?.to_string();
    let model = get("LLM_MODEL").filter(|model| !model.trim().is_empty())
        .ok_or("[omlx] Choose an installed oMLX model.")?;
    let key = get("OMLX_API_KEY").unwrap_or_default();
    Ok(LlmSettings { provider: Provider::Omlx { host, key }, model })
}

fn openai_settings(get: &impl Fn(&str) -> Option<String>) -> Result<LlmSettings, String> {
    let key = get("OPENAI_API_KEY").map(|key| key.trim().to_owned()).filter(|key| !key.is_empty())
        .ok_or("No API key: set OPENAI_API_KEY")?;
    let model = get("LLM_MODEL").filter(|configured| !configured.is_empty())
        .unwrap_or_else(|| OPENAI_MODEL.into());
    if !OPENAI_MODELS.contains(&model.as_str()) {
        return Err("[openai] Choose a supported OpenAI model.".into());
    }
    Ok(LlmSettings { provider: Provider::OpenAi { key }, model })
}
