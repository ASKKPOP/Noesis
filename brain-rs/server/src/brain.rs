//! One Nous as the Rust Brain holds it: who it is (from its configuration), where its data
//! lives, its mood, its models, what `GET /local/state` reports about it, and a chat turn.

use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, MutexGuard};

use noesis_brain::aisthesis::Aisthesis;
use noesis_brain::config::{parse_yaml, spawn, Nous};
use noesis_brain::isotime::utc_isoformat;
use noesis_brain::json::{self, Object, Value};
use noesis_brain::psyche::Dimension;
use noesis_brain::pyint::{parse_float, parse_int};
use noesis_brain::pytext::{py_str, strip, truthy};
use noesis_brain::skills::{self, Home, SKILL_TOOL};
use noesis_brain::system_prompt::{build_system_prompt, SystemPromptInput};
use noesis_brain::telos::TelosManager;
use noesis_brain::thymos::{Emotion, ThymosTracker};
use rusqlite::Connection;

use crate::chat::{self, ChatRequest, CHAT_MAX_TOKENS, CHAT_TEMPERATURE, TRIGGER_INTENSITY};
use crate::llm::{Adapter, Claude, Failure, Ollama, OpenAi, Options, Router, OLLAMA_DEFAULT_HOST, OPENAI_MODELS};
use crate::store::{self, Databases, Fault};
use crate::tick::{Mind, TickGuard};


const BRIDGE_CAPABILITIES: [&str; 3] = ["notebook", "supervision", "sim_use"];

/// The operator bridge's consent gate, from the `bridge` section of the configuration.
#[derive(Debug, Clone, PartialEq)]
pub struct BridgeGate {
    pub enabled: bool,
    /// Recognised grants, sorted.
    pub grants: Vec<String>,
    pub sim_use_live: bool,
    pub nous_type: String,
    pub notebook_dir: Option<PathBuf>,
}

impl BridgeGate {
    /// `ConsentGate(config.get("bridge", {}))`. A section Python cannot read stops the Brain.
    pub fn from_config(section: Option<&Value>) -> Result<BridgeGate, String> {
        let empty = Vec::new();
        let config: &Object = match section {
            Some(Value::Object(object)) => object,
            Some(other) if truthy(Some(other)) => return Err("the bridge section must be a mapping".into()),
            _ => &empty,
        };
        let grants_raw = json::get(config, "grants");
        let mut grants: Vec<String> = match grants_raw {
            Some(v) if !truthy(Some(v)) => Vec::new(),
            None => Vec::new(),
            Some(Value::List(items)) => items.iter().map(|g| py_str(Some(g))).collect(),
            Some(Value::Object(object)) => object.iter().map(|(k, _)| k.clone()).collect(),
            Some(Value::Str(s)) => s.chars().map(|c| c.to_string()).collect(),
            Some(_) => return Err("bridge.grants must be a list".into()),
        };
        grants.retain(|g| BRIDGE_CAPABILITIES.contains(&g.as_str()));
        grants.sort();
        grants.dedup();
        let notebook_dir = match json::get(config, "notebook_dir") {
            Some(v) if truthy(Some(v)) => Some(expand_user(&py_str(Some(v)))),
            _ => None,
        };
        Ok(BridgeGate {
            enabled: truthy(json::get(config, "enabled")),
            grants,
            sim_use_live: truthy(json::get(config, "sim_use_live")),
            nous_type: json::get(config, "nous_type").map_or_else(|| "A".to_string(), |v| py_str(Some(v))),
            notebook_dir,
        })
    }

    pub fn allows(&self, capability: &str) -> bool {
        self.enabled && self.grants.iter().any(|g| g == capability)
    }

    /// `provider.available()`: the notebook needs its folder; the camera needs OpenCV,
    /// which the Rust Brain does not have; driving apps is always available (dry-run).
    fn available(&self, capability: &str) -> bool {
        match capability {
            "notebook" => self.notebook_dir.as_deref().is_some_and(Path::is_dir),
            "sim_use" => true,
            _ => false,
        }
    }
}

/// `Path(text).expanduser()` for `~` and `~/…`.
fn expand_user(text: &str) -> PathBuf {
    match (text.strip_prefix('~'), std::env::var_os("HOME")) {
        (Some(rest), Some(home)) if rest.is_empty() || rest.starts_with('/') => {
            PathBuf::from(format!("{}{rest}", PathBuf::from(home).display()))
        }
        _ => PathBuf::from(text),
    }
}

/// Which model server the Brain asks (`LLM_PROVIDER`).
#[derive(Clone, PartialEq)]
pub enum Provider {
    /// `OLLAMA_HOST`.
    Ollama { host: String },
    /// `ANTHROPIC_API_KEY`, and `ANTHROPIC_BASE_URL` when set.
    Claude { key: String, base_url: Option<String> },
    OpenAi { key: String },
    Omlx { host: String, key: String },
}

impl std::fmt::Debug for Provider {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Ollama { host } => f.debug_struct("Ollama").field("host", host).finish(),
            Self::Claude { .. } => f.debug_struct("Claude").finish_non_exhaustive(),
            Self::OpenAi { .. } => f.debug_struct("OpenAi").finish_non_exhaustive(),
            Self::Omlx { host, .. } => f.debug_struct("Omlx").field("host", host).finish_non_exhaustive(),
        }
    }
}

impl Provider {
    /// Only the existing providers start extensions that can reach outside the simulation.
    pub fn allows_external_extensions(&self) -> bool {
        !matches!(self, Self::OpenAi { .. } | Self::Omlx { .. })
    }
}

/// The model settings from the environment.
#[derive(Debug, Clone, PartialEq)]
pub struct LlmSettings {
    pub provider: Provider,
    /// `LLM_MODEL` as given, `qwen3:4b` when unset (the Python Brain's default).
    pub model: String,
}

pub const DEFAULT_MODEL: &str = "qwen3:4b";

impl LlmSettings {
    fn openai_tier_models(&self) -> Result<[Value; 3], String> {
        if !OPENAI_MODELS.contains(&self.model.as_str()) {
            return Err("[openai] Choose a supported OpenAI model.".into());
        }
        Ok(std::array::from_fn(|_| Value::Str(self.model.clone())))
    }
}

impl Default for LlmSettings {
    fn default() -> Self {
        LlmSettings { provider: Provider::Ollama { host: OLLAMA_DEFAULT_HOST.to_string() }, model: DEFAULT_MODEL.to_string() }
    }
}

/// Everything the Brain is started with.
#[derive(Debug, Clone)]
pub struct Settings {
    pub yaml: String,
    pub did: String,
    pub grid_name: String,
    pub location: String,
    pub data_dir: Option<PathBuf>,
    pub llm: LlmSettings,
}

/// The models for the small, primary and large tiers, as `create_brain_app` picks them for a
/// Nous that is not on a Grid: `LLM_MODEL` for every tier, else the configuration's
/// `llm.models`, else the provider's defaults. For Claude, `qwen3:4b` means "not chosen".
/// On a Grid, `create_brain_app` takes the Grid's model choice (`models_for_provider`) as the
/// tier overrides: an override that Python reads as false (`""`, `None`) — or, for Claude, the
/// sentinel `qwen3:4b` — falls back to the configuration's `llm.models`, else the defaults.
/// OpenAI keeps its supported model in all tiers even on a Grid.
pub fn grid_tier_models(llm: &LlmSettings, section: &Object, overrides: &[Value; 3]) -> Result<[Value; 3], String> {
    let (claude, defaults) = match llm.provider {
        Provider::Ollama { .. } => (false, [DEFAULT_MODEL; 3]),
        Provider::Claude { .. } => (true, ["claude-haiku-4-5-20251001", "claude-sonnet-4-6", "claude-opus-4-8"]),
        Provider::OpenAi { .. } => return llm.openai_tier_models(),
        Provider::Omlx { .. } => return Ok(std::array::from_fn(|_| Value::Str(llm.model.clone()))),
    };
    let models = match json::get(section, "models") {
        None => None,
        Some(Value::Object(m)) => Some(m),
        Some(_) => return Err("llm.models must be a mapping".to_string()),
    };
    let mut out = [Value::Null, Value::Null, Value::Null];
    for (i, tier) in ["small", "primary", "large"].into_iter().enumerate() {
        let o = &overrides[i];
        let usable = noesis_brain::pytext::truthy(Some(o)) && !(claude && *o == Value::Str(DEFAULT_MODEL.into()));
        out[i] = if usable {
            o.clone()
        } else {
            models.and_then(|m| json::get(m, tier)).cloned().unwrap_or_else(|| Value::Str(defaults[i].to_string()))
        };
    }
    Ok(out)
}

pub fn tier_models(llm: &LlmSettings, section: &Object) -> Result<[Value; 3], String> {
    let models = || match json::get(section, "models") {
        None => Ok(None),
        Some(Value::Object(m)) => Ok(Some(m)),
        Some(_) => Err("llm.models must be a mapping".to_string()),
    };
    let (chosen, defaults) = match llm.provider {
        Provider::Ollama { .. } => (!llm.model.is_empty(), [DEFAULT_MODEL; 3]),
        Provider::Claude { .. } => (
            !llm.model.is_empty() && llm.model != DEFAULT_MODEL,
            ["claude-haiku-4-5-20251001", "claude-sonnet-4-6", "claude-opus-4-8"],
        ),
        Provider::OpenAi { .. } => return llm.openai_tier_models(),
        Provider::Omlx { .. } => return Ok(std::array::from_fn(|_| Value::Str(llm.model.clone()))),
    };
    let mut out = [Value::Null, Value::Null, Value::Null];
    for (i, tier) in ["small", "primary", "large"].into_iter().enumerate() {
        out[i] = if chosen {
            Value::Str(llm.model.clone())
        } else {
            models()?.and_then(|m| json::get(m, tier)).cloned().unwrap_or_else(|| Value::Str(defaults[i].to_string()))
        };
    }
    Ok(out)
}

/// `float(v)` / `int(v)` of a configuration value: whether Python could read it.
fn py_float_ok(v: &Value) -> bool {
    match v {
        Value::Int(_) | Value::BigInt(_) | Value::Float(_) | Value::Bool(_) => true,
        Value::Str(text) => parse_float(text).is_some(),
        _ => false,
    }
}

fn py_int_ok(v: &Value) -> bool {
    match v {
        Value::Int(_) | Value::BigInt(_) | Value::Bool(_) => true,
        Value::Float(x) => x.is_finite(),
        Value::Str(text) => parse_int(text).is_some(),
        _ => false,
    }
}

/// The router `create_brain_app` builds: one model per tier on one server.
pub fn build_router(llm: &LlmSettings, config: &Object) -> Result<Router, String> {
    build_router_with(llm, config, None)
}

/// `build_router`, with the Grid's model choice when the Brain is on a Grid.
pub fn build_router_with(llm: &LlmSettings, config: &Object, grid_tiers: Option<&[Value; 3]>) -> Result<Router, String> {
    let empty = Object::new();
    let section = match json::get(config, "llm") {
        None => &empty,
        Some(Value::Object(section)) => section,
        Some(_) => return Err("the llm section must be a mapping".into()),
    };
    let [small, primary, large] = match grid_tiers {
        Some(overrides) => grid_tier_models(llm, section, overrides)?,
        None => tier_models(llm, section)?,
    };
    if json::get(section, "temperature").is_some_and(|t| !py_float_ok(t)) {
        return Err("llm.temperature is not a number".into());
    }
    if json::get(section, "max_tokens").is_some_and(|t| !py_int_ok(t)) {
        return Err("llm.max_tokens is not a whole number".into());
    }
    let make = |model: Value| -> Result<Adapter, String> {
        match &llm.provider {
            Provider::Ollama { host } => Ollama::new(model, host).map(Adapter::Ollama),
            Provider::Claude { key, base_url } => Claude::new(model, key, base_url.as_deref()).map(Adapter::Claude),
            Provider::Omlx { host, key } => Claude::new_omlx(model, key, host).map(Adapter::Omlx),
            Provider::OpenAi { key } => match model {
                Value::Str(model) => OpenAi::new(&model, key).map(Adapter::OpenAi),
                _ => Err("the OpenAI model must be a string".into()),
            },
        }
    };
    Ok(Router { usage: Default::default(), small: make(small)?, primary: make(primary)?, large: make(large)? })
}

/// D-APP-19: the router a Brain that joined its Grid while running thinks with — the Grid's model choice
/// (`grid_tier_models`), with the launch's context window (D-MIND-15).
pub fn grid_router(settings: &Settings, tiers: &[Value; 3], context_tokens: Option<usize>) -> Result<Router, String> {
    let mut router = build_router_with(&settings.llm, &parse_yaml(&settings.yaml)?, Some(tiers))?;
    router.set_context(context_tokens);
    Ok(router)
}

/// What a chat turn comes to.
#[derive(Debug, Clone, PartialEq)]
pub enum ChatAnswer {
    /// The Nous's reply (empty when the model said nothing).
    Reply(String),
    /// The model could not answer: the `LLMError` text.
    ModelFailed(String),
    /// Something Python does not catch: the server answers 500.
    Crash,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

/// The wall clock as the Python Brain stamps a memory.
pub fn now_isoformat() -> String {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    utc_isoformat(now.as_secs() as i64, now.subsec_micros())
}

/// `_tool_actions_from_trace`, one call: the digest alone, never the input or the output.
pub(crate) fn tool_used(tool: &Value, output_sha256: &str, is_error: bool) -> Value {
    let s = |x: &str| Value::Str(x.to_string());
    let metadata = Value::Object(vec![("tool_name".into(), tool.clone()), ("output_sha256".into(), s(output_sha256)), ("is_error".into(), Value::Bool(is_error))]);
    Value::Object(vec![("action_type".into(), s("tool_used")), ("channel".into(), s("")), ("text".into(), s("")), ("metadata".into(), metadata)])
}

pub struct Brain {
    pub autonomy: crate::autonomy::Autonomy,
    pub(crate) room_pilot: Arc<tokio::sync::Mutex<crate::room_pilot::Runtime>>,
    pub nous: Nous,
    pub did: String,
    pub grid_name: String,
    pub location: String,
    pub bridge: BridgeGate,
    /// `None` when the Brain was started without a data folder (nothing persists).
    pub db: Option<Mutex<Databases>>,
    /// The data folder, for the chat's journal (`journal.rs`).
    pub data_dir: Option<PathBuf>,
    /// `NOUS_HOME`, for `my_connectors`; unset, no connector is configured.
    pub nous_home: std::sync::OnceLock<PathBuf>,
    /// What `NOUS_HOME` held at start (D-MIND-12): NOUS.md and the skill files (`home.rs`); unset, no home.
    pub home: std::sync::OnceLock<Home>,
    /// The owner's connectors, started from `NOUS_HOME/mcp.json` (`connectors.rs`); none, none run.
    pub connectors: std::sync::OnceLock<std::sync::Arc<crate::connectors::Connectors>>,
    /// Without a data folder, memories live here until the Brain stops (`:memory:`).
    pub scratch: Option<Mutex<Connection>>,
    /// The mood: chat moves it, `/local/state` reports it.
    pub thymos: Mutex<ThymosTracker>,
    /// The launch's own models. A model call goes through `router()`, which is the Grid's choice once joined.
    pub llm: Router,
    /// D-APP-19: the Grid's model choice, set when the Nous joins its Grid while the Brain runs; unset, the launch's.
    pub(crate) desktop_model: bool,
    pub grid_llm: std::sync::OnceLock<Router>,
    automatic_local: std::sync::OnceLock<()>,
    /// The goals: the tick evolves them, chat and `/local/state` read them.
    pub telos: Mutex<TelosManager>,
    /// What the tick keeps between ticks (`tick.rs`).
    pub mind: Mutex<Mind>,
    pub tick_guard: TickGuard,
    /// The goal ledger (`ledger_<did>.db`, or in memory without a data folder).
    pub ledger: Mutex<Connection>,
    /// `_mind_step_inflight`: a planner or decision step is running.
    pub mind_step_inflight: AtomicBool,
    /// `_reflection_inflight`.
    pub reflection_inflight: AtomicBool,
    /// `_conversation_inflight`.
    pub conversation_inflight: AtomicBool,
    /// `_work_inflight`.
    pub work_inflight: AtomicBool,
    /// `_social_inflight`.
    pub social_inflight: AtomicBool,
    /// `_econ_inflight`.
    pub economic_inflight: AtomicBool,
    pub(crate) polis_inflight: AtomicBool,
    pub(crate) configured_obligations_inflight: AtomicBool,
    pub(crate) configured_bond_inflight: AtomicBool,
    pub(crate) configured_curation_inflight: AtomicBool,
    pub(crate) configured_police_inflight: AtomicBool,
    pub(crate) configured_evidence_inflight: AtomicBool,
    pub(crate) configured_appeal_inflight: AtomicBool,
    pub(crate) configured_market_inflight: AtomicBool,
    pub(crate) configured_type_b_finalize_inflight: AtomicBool,
    pub(crate) configured_publication_inflight: AtomicBool,
    /// `_property_inflight`.
    pub property_inflight: AtomicBool,
    /// `_property_cycle_enabled`: off unless `BRAIN_PROPERTY_CYCLE=on` (owning land is safe only on a
    /// Grid whose upkeep works).
    pub property_enabled: AtomicBool,
    /// The ballots committed and not yet revealed (`reveal.rs`).
    pub(crate) ballots: Mutex<crate::reveal::Ballots>,
    /// The mind's background steps still running (`mind.rs`).
    pub background: Mutex<Vec<tokio::task::JoinHandle<()>>>,
    pub(crate) eia_poll: Arc<tokio::sync::Mutex<crate::autonomy_research::eia::Poll>>,
    /// The Nous's hooks (D-MIND-11), from `NOUS_HOME/hooks.json`; none without a valid file.
    pub hooks: std::sync::OnceLock<crate::hooks::HookEngine>,
    /// The tools the Nous may use (`tool_loop.rs`); none, no tool cycle.
    pub tools: std::sync::OnceLock<std::sync::Arc<dyn crate::tool_loop::ToolSet>>,
    /// D-MIND-16: Stop was pressed for the running chat turn (`request_chat_stop`).
    pub chat_stop: AtomicBool,
    pub(crate) foreground: tokio::sync::RwLock<()>,
    pub(crate) weighted_active_tick: std::sync::atomic::AtomicI64,
    pub(crate) stage0_verified_tick: std::sync::atomic::AtomicI64,
    pub(crate) stage0_active_receipt: Mutex<Option<Arc<crate::stage0_release::ActiveStage0>>>,
    pub(crate) paired_inflight: AtomicBool,
    /// A setting change `my_settings_set` asked about; the next chat message answers it.
    pub pending_setting: Mutex<Option<(String, String)>>,
    /// A connector change `my_connector_add` / `my_connector_remove` asked about (the `connector`
    /// event without its `"type"`). At most one of the two pending slots is set.
    pub pending_connector: Mutex<Option<Object>>,
    /// The last chat acts, newest last (`_chat_action_log`), for `GET /local/grid`.
    pub chat_action_log: Mutex<Vec<Value>>,
    /// D-MIND-16 / port piece P3: the Grid this Nous lives in (token, HTTP, the Grid's tick), or none.
    pub grid: std::sync::OnceLock<std::sync::Arc<crate::grid::GridLink>>,
    /// D-MIND-14: the helpers of `NOUS_HOME/agents/` and their board, set at start only when there is a valid
    /// helper; unset, a chat turn is exactly as before (P-HELPERS-04).
    pub team: std::sync::OnceLock<Mutex<crate::board::Team>>,
    /// Held while a helper runs: one at a time in the whole Brain (P-HELPERS-02).
    pub helper_running: tokio::sync::Mutex<()>,
}

impl Brain {
    pub fn open(settings: &Settings) -> Result<Brain, String> {
        Brain::open_with(settings, None)
    }

    /// Start an installed Nous with its durable Automatic policy.
    pub fn open_automatic(settings: &Settings) -> Result<Brain, String> {
        Self::open_with_policy(settings, None, crate::autonomy::Autonomy::open, true)
    }

    /// Opens a Brain for legacy parity and replay fixtures with optional Grid model tiers.
    pub fn open_with(settings: &Settings, grid_tiers: Option<&[Value; 3]>) -> Result<Brain, String> {
        Self::open_with_policy(settings, grid_tiers, crate::autonomy::Autonomy::open_legacy, false)
    }

    fn open_with_policy(
        settings: &Settings,
        grid_tiers: Option<&[Value; 3]>,
        open_policy: fn(Option<&Path>, &str) -> Result<crate::autonomy::Autonomy, String>,
        desktop_model: bool,
    ) -> Result<Brain, String> {
        let nous = spawn(&settings.yaml)?;
        let config = parse_yaml(&settings.yaml)?;
        let bridge = BridgeGate::from_config(json::get(&config, "bridge"))?;
        let aisthesis = Aisthesis::from_config(json::get(&config, "aisthesis"))?;
        let mut llm = build_router_with(&settings.llm, &config, grid_tiers)?;
        if desktop_model {
            for adapter in [&mut llm.small, &mut llm.primary, &mut llm.large] {
                if let Adapter::Ollama(ollama) = adapter {
                    ollama.report_missing_model = true;
                }
            }
        }
        let (db, scratch) = match &settings.data_dir {
            Some(dir) => (Some(Mutex::new(Databases::open(dir, &settings.did).map_err(|Fault(e)| e)?)), None),
            None => (None, Some(Mutex::new(store::memory_only().map_err(|Fault(e)| e)?))),
        };
        let legacy_profile = settings.data_dir.as_ref().is_some_and(|dir| dir.join(format!("ledger_{}.db",settings.did.replace(':', "_"))).exists());
        let mut ledger = store::open_ledger(settings.data_dir.as_deref(), &settings.did).map_err(|Fault(e)| e)?;
        let profile = crate::durable_telos::open(&mut ledger, &settings.did, &nous.telos, legacy_profile)?;
        Brain::init_autonomous_tasks(&ledger).map_err(|e| e.to_string())?;
        crate::durable_telos::migrate_autonomous(&mut ledger, &profile)?;
        Brain::init_room_pilot(&ledger).map_err(|e| e.to_string())?;
        Ok(Brain {
            autonomy: open_policy(settings.data_dir.as_deref(), &settings.did)?,
            room_pilot: Default::default(),
            thymos: Mutex::new(nous.thymos.clone()),
            telos: Mutex::new(profile),
            mind: Mutex::new(Mind { aisthesis, ..Mind::default() }),
            tick_guard: TickGuard::default(),
            ledger: Mutex::new(ledger),
            mind_step_inflight: AtomicBool::new(false),
            reflection_inflight: AtomicBool::new(false),
            conversation_inflight: AtomicBool::new(false),
            work_inflight: AtomicBool::new(false),
            social_inflight: AtomicBool::new(false),
            economic_inflight: AtomicBool::new(false),
            polis_inflight: AtomicBool::new(false),
            configured_obligations_inflight: AtomicBool::new(false),
            configured_bond_inflight: AtomicBool::new(false),
            configured_curation_inflight: AtomicBool::new(false),
            configured_police_inflight: AtomicBool::new(false),
            configured_evidence_inflight: AtomicBool::new(false),
            configured_appeal_inflight: AtomicBool::new(false),
            configured_market_inflight: AtomicBool::new(false),
            configured_type_b_finalize_inflight: AtomicBool::new(false),
            configured_publication_inflight: AtomicBool::new(false),
            property_inflight: AtomicBool::new(false),
            property_enabled: AtomicBool::new(std::env::var("BRAIN_PROPERTY_CYCLE").is_ok_and(|v| v.trim().to_lowercase() == "on")),
            ballots: Mutex::new(crate::reveal::Ballots::open(settings.data_dir.as_deref())),
            background: Mutex::new(Vec::new()),
            eia_poll: Default::default(),
            hooks: std::sync::OnceLock::new(),
            tools: std::sync::OnceLock::new(),
            grid: std::sync::OnceLock::new(),
            desktop_model,
            grid_llm: std::sync::OnceLock::new(),
            automatic_local: std::sync::OnceLock::new(),
            team: std::sync::OnceLock::new(),
            helper_running: tokio::sync::Mutex::new(()),
            chat_stop: AtomicBool::new(false),
            foreground: Default::default(),
            weighted_active_tick: std::sync::atomic::AtomicI64::new(-1),
            stage0_verified_tick: std::sync::atomic::AtomicI64::new(-1),
            stage0_active_receipt: Mutex::new(None),
            paired_inflight: AtomicBool::new(false),
            pending_setting: Default::default(),
            pending_connector: Default::default(),
            chat_action_log: Mutex::new(Vec::new()),
            nous,
            did: settings.did.clone(),
            grid_name: settings.grid_name.clone(),
            location: settings.location.clone(),
            bridge,
            db,
            data_dir: settings.data_dir.clone(),
            nous_home: Default::default(),
            home: Default::default(),
            connectors: Default::default(),
            scratch,
            llm,
        })
    }

    pub(crate) fn uses_openai(&self) -> bool {
        matches!(&self.llm.primary, Adapter::OpenAi(_))
    }

    pub fn allows_external_extensions(&self) -> bool {
        !matches!(&self.llm.primary, Adapter::OpenAi(_) | Adapter::Omlx(_))
    }

    /// Probe the local inventory once before attaching the Grid. Do not run inference here.
    pub(crate) async fn check_automatic_model(&self, grid: &Router, selected: Option<&str>) {
        let (Adapter::Ollama(app), Adapter::Ollama(primary)) = (&self.llm.primary, &grid.primary) else { return };
        let (Value::Str(model), Value::Str(wanted)) = (&app.model, &primary.model) else { return };
        if !self.autonomy.configured() || selected != Some(model.as_str()) || model.is_empty()
            || app.base != primary.base || model == wanted || !crate::llm::local_schema_supported(&app.base, &app.model)
        {
            return;
        }
        let Ok(Ok(names)) = tokio::time::timeout(std::time::Duration::from_secs(2), app.list_models()).await else { return };
        if prefer_installed(&names, model, wanted) {
            let _ = self.automatic_local.set(());
        }
    }

    pub fn automatic_router(&self) -> &Router {
        if self.desktop_model || self.automatic_local.get().is_some() { &self.llm } else { self.router() }
    }

    /// Installed Nous use the desktop selection in every Grid. Legacy fixtures retain their model tiers.
    pub fn router(&self) -> &Router {
        if self.desktop_model { &self.llm } else { self.grid_llm.get().unwrap_or(&self.llm) }
    }

    /// D-APP-19: the Nous joins its Grid while the Brain runs — the Grid's models first, then the link (ticks,
    /// presence, the Grid's tools in chat). Once only; `false` when it was already joined.
    pub fn attach_grid(&self, link: Arc<crate::grid::GridLink>, mut router: Router) -> bool {
        if self.desktop_model { return self.grid.set(link).is_ok(); }
        router.usage = self.llm.usage.clone();
        if self.grid.get().is_some() || self.grid_llm.set(router).is_err() {
            return false;
        }
        self.grid.set(link).is_ok()
    }

    /// A system prompt as it leaves for the model (D-MIND-12): the call's own prompt and notes, then the home
    /// layer (NOUS.md, the skill list) once, last; unchanged without a home (P-NOUSMD-01/03). Called only where
    /// the prompt leaves, never by a prompt builder, and never for a reply to another person on the Grid
    /// (`conversation.rs`, P-NOUSMD-04).
    pub fn with_home(&self, system: &str) -> String {
        self.home.get().map_or_else(|| system.to_string(), |home| skills::compose(system, home))
    }

    /// The home, when it has a skill: every tool loop then offers the `Skill` tool (P-SKILLFILE-04).
    pub fn home_skills(&self) -> Option<&Home> {
        self.home.get().filter(|home| !home.skills.is_empty())
    }

    /// Whether a call by this name is the home's `Skill` tool, which shadows any other tool of its name.
    pub fn is_home_skill(&self, name: &str) -> bool {
        name == SKILL_TOOL && self.home_skills().is_some()
    }

    pub fn lock_thymos(&self) -> MutexGuard<'_, ThymosTracker> {
        lock(&self.thymos)
    }

    pub(crate) fn change_telos<T>(&self, edit: impl FnOnce(&mut TelosManager) -> T) -> Result<T, String> {
        let mut telos = self.lock_telos();
        let revision = telos.revision;
        crate::durable_telos::change(&self.lock_ledger(), &self.did, &mut telos, revision, edit)
    }

    pub fn lock_telos(&self) -> MutexGuard<'_, TelosManager> {
        lock(&self.telos)
    }

    /// The committed ballots not yet revealed, by proposal.
    pub fn ballots(&self) -> Vec<(String, crate::reveal::Ballot)> {
        self.lock_ballots().all()
    }

    pub(crate) fn lock_ballots(&self) -> std::sync::MutexGuard<'_, crate::reveal::Ballots> {
        self.ballots.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn lock_mind(&self) -> MutexGuard<'_, Mind> {
        lock(&self.mind)
    }

    pub fn lock_ledger(&self) -> MutexGuard<'_, Connection> {
        lock(&self.ledger)
    }

    pub fn lock_db<'a>(&self, db: &'a Mutex<Databases>) -> MutexGuard<'a, Databases> {
        lock(db)
    }

    /// Run `f` on the memory database: `nous.db`, or the in-memory one.
    pub fn with_memory<T>(&self, f: impl FnOnce(&Connection) -> T) -> T {
        match (&self.db, &self.scratch) {
            (Some(db), _) => f(&lock(db).nous),
            (None, Some(scratch)) => f(&lock(scratch)),
            (None, None) => unreachable!("a Brain has a data folder or an in-memory store"),
        }
    }

    /// P-DISCUSS-01. The desktop sends the context for this discussion. Keep the normal
    /// chat prompt (including private home files), hooks, tools and memory out of it.
    pub async fn discuss(&self, text: &str, history: &[(chat::Role, String)]) -> ChatAnswer {
        let _active = self.foreground.read().await;
        let name = &self.nous.psyche.name;
        let guidance = format!(
            "You are {name}, the human's Nous in the Noēsis desktop app. Help them make decisions \
             about the simulated Grid and the app. When asked to act, draft supported changes in the \
             desktop's requested proposal format. Only the human can click Apply. You cannot inspect \
             private data or execute changes. Never claim success or request credentials or secrets. \
             Answer the latest message in the human's language and follow the requested format."
        );
        // Discussion.history sends the screen and drafting guidance first on every turn.
        let (context, turns) = history.split_at(history.len().min(2));
        let mut visible = vec![(chat::Role::Earlier, guidance)];
        visible.extend_from_slice(context);
        let fixed = chat::transcript(name, &visible, text);
        // Qwen3 can put unfinished analysis in the answer when its separate thinking channel is off.
        let qwen = matches!(&self.router().primary, Adapter::Ollama(o) if matches!(&o.model, Value::Str(m) if m == DEFAULT_MODEL));
        // Reasoning shares the output budget. Leave at least half the normal window for the conversation.
        let max_tokens = match (qwen, self.router().window()) {
            (true, Some(window)) => ((window / 2) as i64).clamp(CHAT_MAX_TOKENS, 8192),
            _ => CHAT_MAX_TOKENS,
        };
        visible.extend(self.chat_history(turns, &[&fixed], max_tokens).await);
        let prompt = chat::transcript(name, &visible, text);
        let options = Options {
            max_tokens,
            think: Some(qwen),
            temperature: 0.3,
            ..Options::default()
        };
        match self.router().generate(&prompt, &options).await {
            Ok(reply) => {
                let text = match &reply.text {
                    Value::Str(answer) => crate::llm::visible_answer(answer),
                    _ => "",
                };
                if text.is_empty() { ChatAnswer::ModelFailed("Empty discussion reply".into()) } else { ChatAnswer::Reply(text.into()) }
            }
            Err(Failure::Llm(why)) => ChatAnswer::ModelFailed(why),
            Err(Failure::Crash(_)) => ChatAnswer::Crash,
        }
    }

    /// `BrainHandler.local_chat`: the message stirs the mood, the model answers with the
    /// Nous's system prompt, the mood settles, and an answered turn is kept as a memory.
    /// Nothing reaches the Grid. A model failure leaves the mood unsettled and no memory.
    pub async fn chat(&self, request: &ChatRequest) -> ChatAnswer {
        if let Some(why) = self.router().blind_to(&request.images).await {
            return ChatAnswer::ModelFailed(why);
        }
        let location = self.place();
        let system = {
            let telos = self.lock_telos().clone();
            let mut thymos = lock(&self.thymos);
            thymos.apply_triggers(&request.text, TRIGGER_INTENSITY);
            let seen = self.lock_mind().last_tick_seen.unwrap_or(0).max(0);
            self.fire_hook("ChatReceived", &request.text, seen, vec![("message".into(), Value::Str(request.text.clone()))]);
            let mut input = SystemPromptInput::new(&self.nous.psyche, &thymos, &telos);
            input.grid_name = &self.grid_name;
            input.location = &location;
            build_system_prompt(&input)
        };
        let fixed = [self.with_home(&system), chat::prompt(&self.nous.psyche.name, &[], &request.text)];
        let history = self.chat_history(&request.history, &fixed.each_ref().map(String::as_str), CHAT_MAX_TOKENS).await;
        let prompt = chat::prompt(&self.nous.psyche.name, &history, &request.text);
        let options = Options {
            system_prompt: Some(self.with_home(&system)),
            temperature: CHAT_TEMPERATURE,
            max_tokens: CHAT_MAX_TOKENS,
            think: Some(true),
            images: request.images.clone(),
            ..Options::default()
        };
        let reply = match self.router().generate(&prompt, &options).await {
            Ok(reply) => reply,
            Err(Failure::Llm(why)) => return ChatAnswer::ModelFailed(why),
            Err(Failure::Crash(_)) => return ChatAnswer::Crash,
        };
        let Value::Str(text) = &reply.text else { return ChatAnswer::Crash }; // `.strip()` of a non-string
        let reply_text = strip(text).to_string();
        lock(&self.thymos).decay();
        if !reply_text.is_empty() {
            let content = chat::memory_content(&request.text, &reply_text);
            if self.with_memory(|conn| store::record_event(conn, &content, &self.did, 0, &now_isoformat())).is_err() {
                return ChatAnswer::Crash;
            }
        }
        ChatAnswer::Reply(reply_text)
    }

    /// A chat's history as its prompt shows it (D-MIND-15, P-COMPACT-09): with a context window, compacted against
    /// what the window leaves beside `fixed` (the system prompt as sent, the prompt without history, the tool
    /// specs) and the reply's `max_tokens`; without one, as the app sent it.
    pub(crate) async fn chat_history(&self, history: &[(chat::Role, String)], fixed: &[&str], max_tokens: i64) -> Vec<(chat::Role, String)> {
        let Some(window) = self.router().window() else { return history.to_vec() };
        let budget = noesis_brain::compact::budget(window, fixed, max_tokens.max(0) as usize);
        let summarise = |prompt: String| crate::compact::summarise(self.router(), prompt);
        crate::compact::compact_history(history, budget, noesis_brain::compact::summary_room(window), crate::compact::SUMMARY_TIMEOUT, summarise).await
    }

    /// `_chat_grid_tools`: the Grid catalog's tools, or none off a Grid, when the catalog cannot be
    /// read or when it offers nothing.
    pub(crate) async fn chat_grid_tools(&self, tick: &Arc<dyn Fn() -> i64 + Send + Sync>) -> Option<crate::grid_tools::GridTools> {
        let link = self.grid.get()?;
        let catalog = link.catalog().await?;
        let grid = crate::grid_tools::GridTools::from_catalog(&catalog, Arc::new(link.caller()), tick.clone());
        Some(grid).filter(|g| !crate::tool_loop::ToolSet::specs(g).is_empty())
    }

    /// `BrainHandler.local_tools` (`GET /local/tools`): the tools a streamed chat turn would offer
    /// right now, in the same order. Every model client here can use tools. Runs no tool.
    pub async fn local_tools(self: &Arc<Self>) -> Value {
        use crate::tool_loop::ToolSet;
        let tick: Arc<dyn Fn() -> i64 + Send + Sync> = Arc::new(|| 0);
        let own = crate::own_tools::OwnTools {
            brain: self.clone(),
            tick: tick.clone(),
            ask: Some(Arc::new(|_, _| {}) as crate::own_tools::Ask),
            plan: Some(Arc::new(|_| {}) as crate::own_tools::Plan),
            propose: Some(Arc::new(|_, _| {}) as crate::own_tools::Propose),
        };
        let connectors = self.connectors.get().map(|c| c.session());
        let tools = crate::own_tools::ChatTools { own, research: self.tools.get().cloned(), grid: self.chat_grid_tools(&tick).await, connectors };
        // with helpers, the board's tools and `helper_run` after the chat's (D-MIND-14)
        let lead = self.team.get().map(|team| crate::helpers::lead_specs(&team.lock().unwrap_or_else(|p| p.into_inner()), &tools));
        let fixed = crate::tool_loop::FixedTools { specs: lead.unwrap_or_default(), answers: Vec::new() };
        let offered: &dyn ToolSet = if self.team.get().is_some() { &fixed } else { &tools };
        // as the tool loop offers them: the home's `Skill` first when it has a skill (P-SKILLFILE-04)
        let limit = if self.uses_openai() { OpenAi::TOOL_LIMIT } else { usize::MAX };
        let list = crate::tool_loop::WithSkill::new(self, offered)
            .specs()
            .into_iter()
            .take(limit)
            .map(|s| {
                let kind = crate::helpers::kind(&tools, &s.name);
                Value::Object(vec![("name".into(), Value::Str(s.name)), ("kind".into(), Value::Str(kind)), ("description".into(), Value::Str(s.description))])
            })
            .collect();
        let mut answer = vec![
            ("model_tools".into(), Value::Bool(true)),
            ("grid".into(), Value::Bool(tools.grid.is_some())),
            ("tools".into(), Value::List(list)),
        ];
        if tools.connectors.is_some() {
            answer.push(("connectors".into(), self.connector_status()));
        }
        Value::Object(answer)
    }

    /// The connectors of `NOUS_HOME/mcp.json`, each with whether it is switched off.
    pub fn connectors_configured(&self) -> Vec<(String, bool)> {
        crate::own_tools::configured_connectors(self.nous_home.get().map(|p| p.as_path()))
    }

    /// `[{"name", "running"}]` of the configured connectors, as `my_connectors` and `/local/tools` say it;
    /// one the owner switched off also has `"off": true`.
    pub fn connector_status(&self) -> Value {
        let started = self.connectors.get();
        Value::List(
            self.connectors_configured()
                .into_iter()
                .map(|(name, off)| {
                    let up = started.is_some_and(|c| c.running(&name));
                    let mut row = vec![("name".to_string(), Value::Str(name)), ("running".to_string(), Value::Bool(up))];
                    if off {
                        row.push(("off".to_string(), Value::Bool(true)));
                    }
                    Value::Object(row)
                })
                .collect(),
        )
    }

    /// `BrainHandler.local_grid` (`GET /local/grid`): the Grid this Nous lives in — the Grid, its
    /// Civic-DID, the last Grid tick, its account and dues read now with its own token (null when the
    /// Grid does not answer), and the last chat acts. `{"joined": false}` off a Grid.
    pub async fn local_grid(&self) -> Value {
        let Some(link) = self.grid.get().cloned() else { return Value::Object(vec![("joined".into(), Value::Bool(false))]) };
        // `_econ_get`: the parsed JSON on a 2xx, else none.
        let read = |path: &'static str| {
            let link = link.clone();
            async move {
                match link.get_json(path).await {
                    Some((status, v)) if (200..300).contains(&status) => Some(v),
                    _ => None,
                }
            }
        };
        let account = match read("/api/v1/civic/account").await {
            Some(v @ Value::Object(_)) => v,
            _ => Value::Null,
        };
        let (dues, standing) = match read("/api/v1/civic/dues").await {
            Some(Value::Object(o)) => (
                match json::get(&o, "dues") {
                    Some(l @ Value::List(_)) => l.clone(),
                    _ => Value::Null,
                },
                match json::get(&o, "standing") {
                    Some(s @ Value::Str(_)) => s.clone(),
                    _ => Value::Null,
                },
            ),
            _ => (Value::Null, Value::Null),
        };
        let tick = link.tick();
        Value::Object(vec![
            ("joined".into(), Value::Bool(true)),
            ("grid_url".into(), Value::Str(link.base_url.clone())),
            ("civic_did".into(), Value::Str(link.tokens.civic_did().to_string())),
            ("tick".into(), if tick >= 0 { Value::Int(tick) } else { Value::Null }),
            ("account".into(), account),
            ("dues".into(), dues),
            ("standing".into(), standing),
            ("recent_actions".into(), Value::List(lock(&self.chat_action_log).clone())),
        ])
    }

    /// The tick a chat turn uses (`max(_last_tick_seen, 0)`): the Grid's on a Grid.
    pub fn seen_tick(&self) -> i64 {
        match self.grid.get() {
            Some(link) => link.tick().max(0),
            None => self.lock_mind().last_tick_seen.unwrap_or(0).max(0),
        }
    }

    /// D-MIND-16 / port piece P3b: a chat turn, as `local_chat` runs it: a tool loop, with what ran.
    /// On a Grid whose catalog can be read, over the Nous's own tools and the Grid's (the Grid's law
    /// decides every call); otherwise over the own tools only, and nothing reaches a Grid (owner
    /// 2026-12-04). Every model client here can use tools, so the plain `chat` is not used for it.
    pub async fn chat_turn(self: &Arc<Self>, request: &ChatRequest) -> (ChatAnswer, Vec<Value>) {
        self.chat_turn_with(request, None).await
    }

    /// `chat_turn` for `/local/chat/stream`: the working messages go to `events` as they happen
    /// (`say`, `tool_start`, `tool_end`, `ask`, `stopped`), `ask_owner` is offered (a question ends
    /// the turn; it is the reply), and `request_chat_stop` ends the turn before its next tool.
    pub async fn chat_turn_with(self: &Arc<Self>, request: &ChatRequest, events: Option<Arc<dyn Fn(Value) + Send + Sync>>) -> (ChatAnswer, Vec<Value>) {
        let _active = self.foreground.read().await;
        self.chat_stop.store(false, std::sync::atomic::Ordering::SeqCst);
        if let Some(why) = self.router().blind_to(&request.images).await {
            return (ChatAnswer::ModelFailed(why), Vec::new());
        }
        let setting = lock(&self.pending_setting).take().map(|(s, v)| crate::own_tools::Change::Setting(s, v));
        let connector = lock(&self.pending_connector).take().map(crate::own_tools::Change::Connector);
        if let (Some(change), Some(emit)) = (connector.or(setting), &events) {
            if request.text == crate::own_tools::SETTING_YES {
                // the owner's own words confirm it; no model call, the app applies it
                let (event, reply) = match change {
                    crate::own_tools::Change::Setting(setting, value) => {
                        let said = crate::own_tools::SETTINGS.iter().find(|(n, _)| *n == setting).map_or(setting.as_str(), |(_, s)| s);
                        let reply = match setting.as_str() {
                            "connector_on" => format!("I asked the app to turn on the connector {value}."),
                            "connector_off" => format!("I asked the app to turn off the connector {value}."),
                            _ => format!("I asked the app to change {said} to {value}."),
                        };
                        (vec![("type".into(), Value::Str("setting".into())), ("setting".into(), Value::Str(setting)), ("value".into(), Value::Str(value))], reply)
                    }
                    crate::own_tools::Change::Connector(fields) => {
                        let field = |k: &str| match json::get(&fields, k) {
                            Some(Value::Str(v)) => v.clone(),
                            _ => String::new(),
                        };
                        let reply = format!("I asked the app to {} the connector {}.", field("action"), field("name"));
                        (std::iter::once(("type".into(), Value::Str("connector".into()))).chain(fields).collect(), reply)
                    }
                };
                emit(Value::Object(event));
                let content = chat::memory_content(&request.text, &reply);
                if self.with_memory(|conn| store::record_event(conn, &content, &self.did, 0, &now_isoformat())).is_err() {
                    return (ChatAnswer::Crash, Vec::new());
                }
                return (ChatAnswer::Reply(reply), Vec::new());
            }
        }
        if request.images.is_empty() {
            let reply = match crate::grounded_recall::answer(self, &request.text, events.as_ref()) {
                Ok(Some(reply)) => Some(reply),
                Ok(None) => self.with_memory(|conn| crate::adaptive_lessons::outcome_answer(conn, &self.did, &request.text)),
                Err(_) => return (ChatAnswer::Crash, Vec::new()),
            };
            if let Some(reply) = reply {
                let content = chat::memory_content(&request.text, &reply);
                if self.with_memory(|conn| store::record_event(conn, &content, &self.did, 0, &now_isoformat())).is_err() {
                    return (ChatAnswer::Crash, Vec::new());
                }
                return (ChatAnswer::Reply(reply), Vec::new());
            }
        }
        let link = self.grid.get().cloned();
        let tick: Arc<dyn Fn() -> i64 + Send + Sync> = match &link {
            Some(link) => {
                let link = link.clone();
                Arc::new(move || link.tick().max(0))
            }
            None => {
                let brain = self.clone();
                Arc::new(move || brain.seen_tick())
            }
        };
        let grid = self.chat_grid_tools(&tick).await;
        let on_grid = grid.is_some();
        let seen = self.seen_tick();
        let location = self.place();
        let mut system = {
            let telos = self.lock_telos().clone();
            let mut thymos = lock(&self.thymos);
            thymos.apply_triggers(&request.text, TRIGGER_INTENSITY);
            self.fire_hook("ChatReceived", &request.text, seen, vec![("message".into(), Value::Str(request.text.clone()))]);
            let mut input = SystemPromptInput::new(&self.nous.psyche, &thymos, &telos);
            input.grid_name = &self.grid_name;
            input.location = &location;
            build_system_prompt(&input)
        };
        self.include_lessons(&mut system, &request.text);
        let asked: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let ask: Option<crate::own_tools::Ask> = events.clone().map(|ev| {
            let asked = asked.clone();
            Arc::new(move |question: String, choices: Vec<String>| {
                lock(&asked).push(question.clone());
                ev(Value::Object(vec![
                    ("type".into(), Value::Str("ask".into())),
                    ("question".into(), Value::Str(question)),
                    ("choices".into(), Value::List(choices.into_iter().map(Value::Str).collect())),
                ]));
            }) as crate::own_tools::Ask
        });
        let journal_tick = tick.clone();
        let plan: Option<crate::own_tools::Plan> = events.clone().map(|ev| {
            Arc::new(move |steps: Value| ev(Value::Object(vec![("type".into(), Value::Str("plan".into())), ("steps".into(), steps)]))) as crate::own_tools::Plan
        });
        let streamed = events.is_some();
        let propose: Option<crate::own_tools::Propose> = ask.clone().map(|ask| {
            let brain = self.clone();
            Arc::new(move |change: crate::own_tools::Change, question: String| {
                // one pending slot: asking about one kind of change drops the other
                let (mut setting, mut connector) = (lock(&brain.pending_setting), lock(&brain.pending_connector));
                (*setting, *connector) = match change {
                    crate::own_tools::Change::Setting(s, v) => (Some((s, v)), None),
                    crate::own_tools::Change::Connector(c) => (None, Some(c)),
                };
                drop((setting, connector));
                ask(question, vec![crate::own_tools::SETTING_YES.to_string(), crate::own_tools::SETTING_NO.to_string()]);
            }) as crate::own_tools::Propose
        });
        let connectors = self.connectors.get().map(|c| c.session());
        let sent = grid.as_ref().map(|g| g.sent.clone()).unwrap_or_default();
        let to_grid: Arc<Mutex<(usize, Vec<Value>)>> = Arc::default(); // requests seen, tool_used actions
        let research = self.tools.get().cloned();
        let has_research = research.is_some();
        let tools = Arc::new(crate::own_tools::ChatTools { own: crate::own_tools::OwnTools { brain: self.clone(), tick, ask, plan, propose }, research, grid, connectors });
        let plain_system = system.clone();
        let system = if on_grid { format!("{system}{}", chat::tools_note(&self.grid_name)) } else { format!("{system}{}", chat::OWN_TOOLS_NOTE) };
        let system = format!("{system}{}{}{}", if has_research { chat::RESEARCH_NOTE } else { "" }, chat::RECAP_NOTE, if streamed { chat::PLAN_NOTE } else { "" });
        let system = format!("{system}{}", self.connectors.get().map(|c| c.section()).unwrap_or_default());
        let (stop_brain, stop_asked) = (self.clone(), asked.clone());
        let should_stop: Arc<dyn Fn() -> bool + Send + Sync> =
            Arc::new(move || stop_brain.chat_stop.load(std::sync::atomic::Ordering::SeqCst) || !lock(&stop_asked).is_empty());
        let journal_dir = self.data_dir.clone();
        let ran = Arc::new(std::sync::atomic::AtomicBool::new(false));
        // every call as it ends, the lead's (`None`) and its helpers' alike: (name, refused, helper)
        let log: crate::helpers::CallLog = Arc::default();
        let record: crate::helpers::Record = {
            let (ran, to_grid, log) = (ran.clone(), to_grid.clone(), log.clone());
            Arc::new(move |c: crate::tool_loop::Call<'_>, helper: Option<&str>| {
                ran.store(true, std::sync::atomic::Ordering::SeqCst);
                let now = sent.load(std::sync::atomic::Ordering::SeqCst);
                let mut mirrored = lock(&to_grid);
                if now != mirrored.0 {
                    mirrored.0 = now;
                    mirrored.1.push(tool_used(c.tool, c.output_sha256, c.is_error));
                }
                drop(mirrored);
                lock(&log).push((crate::tool_loop::name_text(c.tool), c.is_error, helper.map(str::to_string)));
                if let Some(dir) = &journal_dir {
                    let who = helper.map_or_else(|| "chat".to_string(), |h| format!("helper:{h}"));
                    crate::journal::record(dir, journal_tick(), &who, c.tool, c.input, c.output_sha256, c.is_error);
                }
            })
        };
        // D-MIND-14: with helpers, the lead is offered the team board and `helper_run` after its chat tools
        let lead = self.team.get().map(|_| {
            crate::helpers::LeadTools(Arc::new(crate::helpers::Turn {
                brain: self.clone(),
                tools: tools.clone(),
                events: events.clone(),
                should_stop: should_stop.clone(),
                record: record.clone(),
                tick: seen,
                runs: Default::default(),
            }))
        });
        let offered: &dyn crate::tool_loop::ToolSet = match &lead {
            Some(lead) => lead,
            None => &*tools,
        };
        // Qwen3 spends its output budget on both reasoning and the final tool request.
        let router = self.router();
        let qwen = matches!(&router.primary, Adapter::Ollama(o) if matches!(&o.model, Value::Str(m) if m == "qwen3" || m.starts_with("qwen3:")));
        let max_tokens = match (qwen, router.window()) {
            (true, Some(window)) => (window / 2).min(8192) as i64,
            _ => Options::default().max_tokens,
        };
        let direct = (self.desktop_model && streamed && request.images.is_empty())
            .then(|| crate::tool_loop::direct::arguments(&request.text)).flatten();
        let history = match router.window() {
            _ if direct.is_some() => Vec::new(),
            Some(_) => {
                let specs = crate::compact::specs_text(&crate::tool_loop::ToolSet::specs(&crate::tool_loop::WithSkill::new(self, offered)));
                let fixed = [self.with_home(&system), chat::tool_prompt(&self.nous.psyche.name, &[], &request.text, on_grid), specs];
                self.chat_history(&request.history, &fixed.each_ref().map(String::as_str), max_tokens).await
            }
            None => request.history.clone(),
        };
        let user = chat::tool_prompt(&self.nous.psyche.name, &history, &request.text, on_grid);
        let on_event = events.clone();
        let emit = move |e: Value| {
            if let Some(f) = &on_event {
                f(e);
            }
        };
        let lead_record = |c: crate::tool_loop::Call<'_>| record(c, None);
        let hooks = crate::tool_loop::RunHooks {
            on_event: events.as_ref().map(|_| &emit as &(dyn Fn(Value) + Send + Sync)),
            should_stop: Some(&*should_stop),
            on_call: Some(&lead_record),
            images: &request.images,
        };
        let skill_write = qwen && {
            let text = request.text.trim_start().to_ascii_lowercase();
            let text = text.strip_prefix("please ").unwrap_or(&text);
            ["use my_skill_learn", "call my_skill_learn", "call the my_skill_learn"]
                .iter().any(|prefix| text.strip_prefix(prefix).is_some_and(|rest| rest.is_empty() || rest.starts_with(char::is_whitespace)))
        };
        let recovery = qwen.then_some((max_tokens, skill_write));
        let result = crate::tool_loop::run_chat_tools(self, router, offered, &system, &user, seen, &hooks, recovery, direct).await;
        // the Grid's audit chain gets the digests, also when the turn then fails
        let actions = std::mem::take(&mut lock(&to_grid).1);
        if let (Some(link), false) = (&link, actions.is_empty()) {
            link.post_actions(self.seen_tick().max(0), actions).await;
        }
        let result = match result {
            Ok(r) => r,
            // a model without tools talks on, and says so; only if nothing has run
            Err(Failure::Llm(why)) if !skill_write && !ran.load(std::sync::atomic::Ordering::SeqCst) && why.contains(crate::llm::NO_TOOLS) => return self.chat_without_tools(request, &history, plain_system).await,
            Err(Failure::Llm(why)) => return (ChatAnswer::ModelFailed(why), Vec::new()),
            Err(Failure::Crash(_)) => return (ChatAnswer::Crash, Vec::new()),
        };
        // every call of the turn in the order it ended, a helper's marked with its name (P-HELPERS-05); without
        // helpers exactly `result.calls`
        let actions: Vec<Value> = std::mem::take(&mut *lock(&log))
            .into_iter()
            .map(|(name, refused, helper)| {
                let kind = crate::helpers::kind(&tools, &name);
                let mut action = vec![("tool".into(), Value::Str(name)), ("kind".into(), Value::Str(kind)), ("refused".into(), Value::Bool(refused))];
                if let Some(h) = helper {
                    action.push(("helper".into(), Value::Str(h)));
                }
                Value::Object(action)
            })
            .collect();
        if on_grid {
            // The Live State's Grid section shows the last acts there (newest last), at most CHAT_ACTION_LOG.
            chat::keep_last(&mut lock(&self.chat_action_log), &actions, chat::CHAT_ACTION_LOG);
        }
        // `(result.final_text or "").strip()`
        let mut reply_text = match &result.final_text {
            Value::Str(t) => strip(t).to_string(),
            v if !noesis_brain::pytext::truthy(Some(v)) => String::new(),
            _ => return (ChatAnswer::Crash, actions),
        };
        if skill_write && !result.stopped && !result.calls.iter().any(|(name, error)| name == "my_skill_learn" && !error) {
            reply_text = "No skill change was confirmed. Check the skill history before trying again.".into();
        }
        let first_question = lock(&asked).first().cloned();
        if let Some(question) = first_question {
            reply_text = question;
        } else if result.stopped {
            if let Some(f) = &events {
                f(Value::Object(vec![("type".into(), Value::Str("stopped".into()))]));
            }
        }
        if qwen && reply_text.is_empty() && !result.stopped {
            reply_text = if actions.is_empty() {
                "The local model returned no answer. No tool ran."
            } else {
                "The local model returned no final answer. Check the tool results before retrying."
            }.into();
        }
        lock(&self.thymos).decay();
        if !reply_text.is_empty() {
            let content = chat::memory_content(&request.text, &reply_text);
            if self.with_memory(|conn| store::record_event(conn, &content, &self.did, 0, &now_isoformat())).is_err() {
                return (ChatAnswer::Crash, actions);
            }
        }
        (ChatAnswer::Reply(reply_text), actions)
    }

    /// The plain chat of a model that cannot use tools: the reply includes `NO_TOOLS_NOTE`. `history` is
    /// the tool chat's, already compacted for a larger prompt than this one (P-COMPACT-09).
    async fn chat_without_tools(&self, request: &ChatRequest, history: &[(chat::Role, String)], system: String) -> (ChatAnswer, Vec<Value>) {
        let prompt = chat::prompt(&self.nous.psyche.name, history, &request.text);
        let options = Options {
            system_prompt: Some(self.with_home(&system)),
            temperature: CHAT_TEMPERATURE,
            max_tokens: CHAT_MAX_TOKENS,
            think: Some(true),
            images: request.images.clone(),
            ..Options::default()
        };
        let reply = match self.router().generate(&prompt, &options).await {
            Ok(reply) => reply,
            Err(Failure::Llm(why)) => return (ChatAnswer::ModelFailed(why), Vec::new()),
            Err(Failure::Crash(_)) => return (ChatAnswer::Crash, Vec::new()),
        };
        let Value::Str(text) = &reply.text else { return (ChatAnswer::Crash, Vec::new()) };
        let reply_text = chat::with_no_tools_note(crate::llm::visible_answer(text));
        lock(&self.thymos).decay();
        let content = chat::memory_content(&request.text, &reply_text);
        if self.with_memory(|conn| store::record_event(conn, &content, &self.did, 0, &now_isoformat())).is_err() {
            return (ChatAnswer::Crash, Vec::new());
        }
        (ChatAnswer::Reply(reply_text), Vec::new())
    }

    /// `BrainHandler.get_state()`. Only the memory part may fail quietly (an empty list),
    /// as in Python; any other unreadable row fails the request.
    pub fn state(&self) -> Result<Value, Fault> {
        let psyche = &self.nous.psyche;
        // Each part is copied under its own lock, never two at once (the tick takes them one by one).
        let thymos = &self.lock_thymos().clone();
        let telos = &self.lock_telos().clone();
        let praxis = self.lock_mind().praxis.snapshot();
        let goals: Vec<Value> = telos
            .active_goals()
            .into_iter()
            .map(|g| {
                obj(vec![("id", Value::Str(g.id.clone())), ("description", s(&g.description)), ("priority", Value::Float(g.priority))])
            })
            .collect();
        let resilience = psyche.numeric(Dimension::Resilience);
        let psyche_dict = obj(vec![
            ("openness", Value::Float(psyche.numeric(Dimension::Openness))),
            ("conscientiousness", Value::Float(psyche.numeric(Dimension::Conscientiousness))),
            ("extraversion", Value::Float(psyche.numeric(Dimension::Extraversion))),
            ("agreeableness", Value::Float(psyche.numeric(Dimension::Agreeableness))),
            ("neuroticism", Value::Float(0.0_f64.max(1.0_f64.min(1.0 - resilience)))),
            ("resilience", Value::Float(resilience)),
            ("ambition", Value::Float(psyche.numeric(Dimension::Ambition))),
            ("archetype", s(&psyche.archetype)),
        ]);
        let emotions: Object = Emotion::ALL
            .iter()
            .map(|e| (e.as_str().to_string(), Value::Float(0.0_f64.max(1.0_f64.min(thymos.intensities[*e as usize])))))
            .collect();

        let guard = self.db.as_ref().map(|m| lock(m));
        let db = guard.as_deref();
        let scratch = self.scratch.as_ref().map(|m| lock(m));
        let memory_conn = db.map(|d| &d.nous).or(scratch.as_deref());
        let highlights = match memory_conn {
            None => Vec::new(),
            // Python logs and shows no highlights when the memories cannot be read.
            Some(conn) => store::recent_memories(conn, 5).map_or_else(|_| Vec::new(), |memories| {
                memories
                    .into_iter()
                    .map(|m| {
                        let summary = if truthy(Some(&m.content)) { py_str(Some(&m.content)) } else { String::new() };
                        obj(vec![("timestamp", Value::Str(m.created_at)), ("kind", Value::Str(m.memory_type)), ("summary", Value::Str(summary))])
                    })
                    .collect()
            }),
        };
        let synopsis = match db {
            None => obj(vec![("count", Value::Int(0)), ("latest", Value::Null)]),
            Some(db) => store::synopsis_snapshot(&db.synopsis)?,
        };
        let scheduler = match db {
            None => obj(vec![("counts", Value::Object(Vec::new())), ("next_due_tick", Value::Null)]),
            Some(db) => store::scheduler_snapshot(&db.scheduler)?,
        };
        let journal = store::bridge_journal(db.map(|d| &d.bridge))?;
        let gate = &self.bridge;
        let bridge = obj(vec![
            (
                "gate",
                obj(vec![
                    ("enabled", Value::Bool(gate.enabled)),
                    ("grants", Value::List(gate.grants.iter().map(|g| s(g)).collect())),
                    ("sim_use_live", Value::Bool(gate.sim_use_live)),
                    ("nous_type", s(&gate.nous_type)),
                ]),
            ),
            (
                "capabilities",
                Value::Object(
                    BRIDGE_CAPABILITIES
                        .iter()
                        .map(|cap| {
                            let registered = gate.allows(cap);
                            (
                                cap.to_string(),
                                obj(vec![
                                    ("granted", Value::Bool(gate.allows(cap))),
                                    ("registered", Value::Bool(registered)),
                                    ("available", Value::Bool(registered && gate.available(cap))),
                                ]),
                            )
                        })
                        .collect(),
                ),
            ),
            ("journal_count", journal.count),
            ("journal_by_capability", Value::Object(journal.by_capability)),
            ("recent", Value::List(journal.recent)),
        ]);

        Ok(obj(vec![
            ("name", s(&psyche.name)),
            ("archetype", s(&psyche.archetype)),
            ("mood", s(thymos.current_mood())),
            ("emotions", s(&thymos.describe())),
            ("active_goals", Value::List(telos.active_goals().iter().map(|g| s(&g.description)).collect())),
            ("location", s(&self.place())),
            ("did", s(&self.did)),
            ("grid_name", s(&self.grid_name)),
            ("psyche", psyche_dict),
            ("thymos", obj(vec![("mood", s(thymos.current_mood())), ("emotions", Value::Object(emotions))])),
            ("telos", obj(vec![("active_goals", Value::List(goals))])),
            ("memory_highlights", Value::List(highlights)),
            ("aisthesis", self.lock_mind().aisthesis.snapshot()),
            ("praxis", praxis),
            ("synopsis", synopsis),
            ("scheduler", scheduler),
            ("bridge", bridge),
        ]))
    }
}

fn s(text: &str) -> Value {
    Value::Str(text.to_string())
}

fn obj(entries: Vec<(&str, Value)>) -> Value {
    Value::Object(entries.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

fn prefer_installed(names: &[Value], selected: &str, grid: &str) -> bool {
    let installed = |name: &str| names.iter().any(|tag| {
        matches!(tag, Value::Str(s) if s == name || s.strip_suffix(":latest") == Some(name) || name.strip_suffix(":latest") == Some(s))
    });
    installed(selected) && !installed(grid)
}

#[cfg(test)]
mod automatic_model_tests {
    use super::*;
    use proptest::prelude::*;

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        // P-DESKMODEL-01
        #[test]
        fn desktop_selection_survives_join(model in "[a-z][a-z0-9_]{0,20}", grid_model in "[a-z][a-z0-9_]{0,20}", calls in prop::collection::vec(any::<bool>(),1..13)) {
            let settings = Settings {
                yaml: "identity: {name: Fixture}".into(), did: "did:noesis:nous:model".into(),
                grid_name: "genesis".into(), location: "Here".into(), data_dir: None,
                llm: LlmSettings { provider: Provider::Ollama { host: "http://127.0.0.1:9".into() }, model: model.clone() }
            };
            let brain = Brain::open_automatic(&settings).unwrap();
            let other = LlmSettings { model: grid_model, ..settings.llm };
            let link = Arc::new(crate::grid::GridLink::new("http://127.0.0.1:9", Arc::new(
                crate::grid::TokenManager::test_identity(&settings.did,"did:civic:noesis:model")
            )));
            for join in calls {
                if join && brain.grid.get().is_none() {
                    prop_assert!(brain.attach_grid(link.clone(),build_router(&other,&vec![]).unwrap()));
                    // Also exercise a populated legacy router injected by older callers.
                    let _ = brain.grid_llm.set(build_router(&other,&vec![]).unwrap());
                }
                for route in [brain.router(),brain.automatic_router()] {
                    for adapter in [&route.primary,&route.small,&route.large] {
                        let Adapter::Ollama(adapter)=adapter else { return Err(TestCaseError::fail("provider changed")); };
                        prop_assert_eq!(&adapter.model,&Value::Str(model.clone()));
                    }
                }
            }
        }
        // P-AUTOLOCAL-01
        #[test]
        fn installed_selection(app in any::<bool>(), grid in any::<bool>(), latest in any::<bool>(), noise in 0..20usize) {
            let mut names = vec![Value::Str("unrelated".into()); noise];
            if app { names.push(Value::Str("gpt-oss:120b".into())); }
            if grid { names.push(Value::Str(if latest { "grid:latest" } else { "grid" }.into())); }
            prop_assert_eq!(prefer_installed(&names, "gpt-oss:120b", "grid"), app && !grid);
            prop_assert!(!prefer_installed(&names, "grid", "grid:latest"));
        }
    }
}
