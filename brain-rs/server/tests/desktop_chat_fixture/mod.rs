use noesis_brain_server::chat::{RECAP_NOTE, REPLY_STYLE, VISUAL_REPLY_NOTE};
use serde_json::Value as J;

/// The desktop chat guidance is Rust-specific. Compare the rest of the wire exchange to Python.
pub fn desktop_chat_requests(recorded: &J) -> J {
    let escape = |text: &str| {
        let encoded = serde_json::to_string(text).unwrap();
        encoded[1..encoded.len() - 1].to_string()
    };
    let reply_style = escape(&format!("{REPLY_STYLE}\n\n{VISUAL_REPLY_NOTE}"));
    let recap = escape(RECAP_NOTE);
    let mut expected = recorded.clone();
    for request in expected.as_array_mut().unwrap() {
        if request["method"] != "POST" {
            continue;
        }
        let body = request["body"].as_str().unwrap();
        request["body"] = J::String(body
            .replace("Plain prose, 1-4 sentences. Give only your reply.", &reply_style)
            .replace(" When you finish a job you did with tools, end with a short recap: what is now true and what is not done.", &recap));
    }
    expected
}
