//! The Nous's built-in tools in the Rust Brain (port piece P4L step 5c, D-MIND-13): the Brain package's
//! own research tools (`web_search`, `web_fetch`, and `run_code` with Docker) served by the first-party
//! MCP connector `noesis-tools` (`noesis_brain.connectors.tools_server`), started as a separate process.
//!
//! The Nous Mac app starts it for every Nous on the Rust engine (operator, 2026-12-02: "Automatic") and
//! names the command in `NOUS_TOOLS` (`{"command": …, "args": […]}`). Unlike a connector the owner adds,
//! its tools are listed to the model up front under their plain names, as the Python Brain lists them;
//! each call still goes through the connector's gate and journal.

use std::path::Path;
use std::sync::Arc;

use noesis_brain::json::{self, Value};
use noesis_brain::mcp::Server;

use crate::hooks::BoxFuture;
use crate::llm::ToolSpec;
use crate::mcp::{Conversation, McpHub, Timeouts};
use crate::tool_loop::ToolSet;

pub const SERVER: &str = noesis_brain::mcp::BUILTIN_SERVER;

/// `NOUS_TOOLS`: the command that starts the connector, or none (no built-in tools).
pub fn server_from_env(text: Option<&str>) -> Option<Server> {
    let Some(Value::Object(o)) = json::parse(text?) else { return None };
    let command = match json::get(&o, "command") {
        Some(Value::Str(c)) if !c.is_empty() => c.clone(),
        _ => return None,
    };
    let args = match json::get(&o, "args") {
        None => Vec::new(),
        Some(Value::List(a)) => a.iter().map(|v| if let Value::Str(s) = v { Some(s.clone()) } else { None }).collect::<Option<Vec<_>>>()?,
        Some(_) => return None,
    };
    Some(Server { name: SERVER.into(), command, args, env: Vec::new(), allow: Vec::new(), instructions: false })
}

/// The connector's tools as the Nous's `ToolSet`.
pub struct BuiltinTools {
    hub: Arc<McpHub>,
    specs: Vec<ToolSpec>,
    conversation: Conversation,
}

fn prefix() -> String {
    format!("mcp__{SERVER}__")
}

impl BuiltinTools {
    /// Start the connector and read its tools; none when it does not come up or offers none.
    pub async fn start(server: Server, home: &Path, data_dir: Option<&Path>, uv: Option<String>) -> Option<BuiltinTools> {
        let hub = McpHub::start_servers(vec![server], home, data_dir, uv, Timeouts::default()).await?;
        let tools = hub.tools().await;
        let specs: Vec<ToolSpec> = tools
            .iter()
            .filter_map(|t| {
                let name = t.name.strip_prefix(&prefix())?.to_string();
                let input_schema = json::parse(&t.schema).unwrap_or(Value::Object(Vec::new()));
                Some(ToolSpec { name, description: t.description.clone(), input_schema })
            })
            .collect();
        if specs.is_empty() {
            hub.close().await;
            return None;
        }
        let conversation = Conversation::with_tools(tools.into_iter().map(|t| t.name));
        Some(BuiltinTools { hub: Arc::new(hub), specs, conversation })
    }

    pub fn specs_names(&self) -> Vec<String> {
        self.specs.iter().map(|s| s.name.clone()).collect()
    }

    pub async fn close(&self) {
        self.hub.close().await;
    }
}

impl ToolSet for BuiltinTools {
    fn specs(&self) -> Vec<ToolSpec> {
        self.specs.clone()
    }

    fn execute(&self, name: String, input: Value) -> BoxFuture<Result<String, String>> {
        let (hub, conversation) = (self.hub.clone(), self.conversation.clone());
        Box::pin(async move { hub.call(&conversation, &format!("{}{name}", prefix()), input).await })
    }
}
