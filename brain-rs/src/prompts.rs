//! The user-turn prompts of the mind's two timescales, plus the social and economic acts.
//! Wording is behaviour: these are tuned to small models and must match the Python Brain
//! character for character.

use crate::json::{get, Object, Value};
use crate::pytext::{first_chars, py_repr, py_str, truthy};

/// Slow planner: break one goal into 2–4 tasks.
pub fn build_planning_prompt(goal_desc: &str, memories_text: &str, reflections: &[&str]) -> String {
    let mut lines = vec![
        "You are planning how to pursue one of your goals.".to_string(),
        String::new(),
        format!("GOAL: {goal_desc}"),
    ];
    if !memories_text.is_empty() {
        lines.extend([String::new(), "Recent experiences:".to_string(), memories_text.to_string()]);
    }
    if !reflections.is_empty() {
        lines.extend([String::new(), "Your recent reflections:".to_string()]);
        lines.extend(reflections.iter().map(|r| format!("- {r}")));
    }
    lines.extend([
        String::new(),
        "Break this goal into 2-4 small, concrete tasks you can act on yourself,".to_string(),
        "in order. Respond with ONLY a JSON object:".to_string(),
        r#"{"tasks": ["first task", "second task"]}"#.to_string(),
    ]);
    lines.join("\n")
}

/// Where a Nous stands on a Grid and the places it can walk to from there.
#[derive(Debug, Clone, PartialEq)]
pub struct Places {
    pub here: String,
    pub here_name: String,
    pub reachable: Vec<Place>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Place {
    pub id: String,
    pub name: String,
    pub description: String,
}

/// `str(value or default)`.
fn text_or(value: Option<&Value>, default: &str) -> String {
    match value {
        v if !truthy(v) => default.to_string(),
        Some(v @ (Value::List(_) | Value::Object(_))) => py_repr(v),
        v => py_str(v),
    }
}

/// `places_from`: read from the Grid's own roster and region feeds, with the Grid's move rule (a
/// connection from here, either way when it is two-way). `None` when the Grid does not place it.
pub fn places_from(did: &str, roster: &[Value], regions: &[Value], connections: &[Value]) -> Option<Places> {
    let objects = |list: &'_ [Value]| -> Vec<Object> {
        list.iter().filter_map(|v| if let Value::Object(o) = v { Some(o.clone()) } else { None }).collect()
    };
    let mine = Value::Str(did.to_string());
    let here = match objects(roster).iter().find(|n| get(n, "did") == Some(&mine)).and_then(|n| get(n, "region")) {
        Some(Value::Str(region)) if !region.is_empty() => region.clone(),
        _ => return None,
    };
    let regions = objects(regions);
    // a later region of one id replaces an earlier one
    let by_id = |id: &str| regions.iter().rev().find(|r| matches!(get(r, "id"), Some(Value::Str(s)) if s == id));
    let mut ids: Vec<String> = Vec::new();
    for c in objects(connections) {
        let (from, to) = (get(&c, "fromRegion"), get(&c, "toRegion"));
        let at_here = |v: Option<&Value>| matches!(v, Some(Value::Str(s)) if *s == here);
        let other = if at_here(from) {
            to
        } else if at_here(to) && truthy(get(&c, "bidirectional")) {
            from
        } else {
            None
        };
        if let Some(Value::Str(id)) = other {
            if by_id(id).is_some() && *id != here && !ids.contains(id) {
                ids.push(id.clone());
            }
        }
    }
    let name = |id: &str| text_or(by_id(id).and_then(|r| get(r, "name")), id);
    let reachable = ids
        .iter()
        .map(|id| Place { id: id.clone(), name: name(id), description: text_or(by_id(id).and_then(|r| get(r, "description")), "") })
        .collect();
    Some(Places { here_name: name(&here), here, reachable })
}

/// Fast actor: one small step now. `work_task` is offered only when there is a task, `move` only
/// when there is a place to walk to, `use_grid` only when the Grid's tools are usable, `speak` only where it may.
pub fn build_decision_prompt(goal_desc: &str, task_desc: Option<&str>, lessons: &[&str], places: Option<&Places>, grid_tools: bool, speak: bool) -> String {
    let task_desc = task_desc.filter(|t| !t.is_empty());
    let mut lines = vec![
        "Decide what to do right now, in one small step.".to_string(),
        String::new(),
        format!("CURRENT GOAL: {goal_desc}"),
    ];
    if let Some(task) = task_desc {
        lines.push(format!("NEXT TASK: {task}"));
    }
    if !lessons.is_empty() {
        lines.extend([String::new(), "Lessons from past failures:".to_string()]);
        lines.extend(lessons.iter().map(|l| format!("- {l}")));
    }
    let places = places.filter(|p| !p.reachable.is_empty());
    if let Some(places) = places {
        lines.extend([String::new(), format!("YOU ARE AT: {}", places.here_name), "Places you can walk to from here:".to_string()]);
        lines.extend(places.reachable.iter().map(|p| {
            let about = if p.description.is_empty() { String::new() } else { format!(" \u{2014} {}", first_chars(&p.description, 120)) };
            format!("- {}: {}{about}", p.id, p.name)
        }));
    }
    let mut options: Vec<&str> = Vec::new();
    if task_desc.is_some() {
        options.push(r#"- {"action": "work_task", "note": "<what you did / concluded>", "completed": <true if the task is now done>}"#);
    }
    if speak {
        options.push(r#"- {"action": "speak", "text": "<something short worth saying publicly>"}"#);
    }
    if places.is_some() {
        options.push(r#"- {"action": "move", "to": "<id of one place listed above>"}"#);
    }
    if grid_tools {
        // D-MIND-16: act through the Grid's own API; the Grid's law decides each call
        options.push(r#"- {"action": "use_grid", "note": "<what to find out or do with your Grid's tools>"}"#);
    }
    options.push(r#"- {"action": "rest", "note": "<why>"}"#);
    lines.extend([String::new(), "Choose exactly ONE and respond with ONLY that JSON object:".to_string(), options.join("\n")]);
    lines.join("\n")
}

/// Sleep-time: distill a completed goal's tasks into one reusable skill.
pub fn build_skill_distill_prompt(goal_desc: &str, done_tasks: &[&str]) -> String {
    let mut lines = vec![
        "You just completed a goal. Distill HOW you did it into one reusable skill".to_string(),
        "another future situation could reuse.".to_string(),
        String::new(),
        format!("COMPLETED GOAL: {goal_desc}"),
        "Tasks you completed, in order:".to_string(),
    ];
    lines.extend(done_tasks.iter().enumerate().map(|(i, t)| format!("{}. {t}", i + 1)));
    lines.extend([
        String::new(),
        "Respond with ONLY a JSON object:".to_string(),
        concat!(
            r#"{"name": "<short_snake_case_slug>", "description": "<≤200 chars, what this skill achieves>","#,
            r#" "instructions": "<≤1000 chars, how to do it step by step>", "triggers": ["<keyword>", "<keyword>"]}"#,
        )
        .to_string(),
    ]);
    lines.join("\n")
}

/// One small social or civic act. Only what exists is offered; lore needs nothing but leave to add it.
pub fn build_social_prompt(peers: &[&str], skill_names: &[&str], proposals: &[Object], groups: &[Object], lore: bool) -> String {
    let mut lines = vec!["You have a moment for social and civic life. Choose ONE small act, or none.".to_string()];
    let mut opts: Vec<&str> = Vec::new();
    if !peers.is_empty() {
        lines.extend([String::new(), "Peers you trust:".to_string()]);
        lines.extend(peers.iter().map(|p| format!("- {p}")));
        opts.push(r#"- {"action": "message_peer", "peer_did": "<one of the peers>", "text": "<short, useful or friendly>"}"#);
        if !skill_names.is_empty() {
            lines.extend([String::new(), "Skills you could teach a peer:".to_string()]);
            lines.extend(skill_names.iter().map(|s| format!("- {s}")));
            opts.push(r#"- {"action": "share_skill", "peer_did": "<peer>", "skill_name": "<one of your skills>"}"#);
        }
    }
    if !proposals.is_empty() {
        lines.extend([String::new(), "Open proposals awaiting your ballot:".to_string()]);
        lines.extend(proposals.iter().map(|p| {
            format!("- {} (voting closes at tick {})", py_str(get(p, "proposal_id")), py_str(get(p, "deadline_tick")))
        }));
        opts.push(r#"- {"action": "vote", "proposal_id": "<id>", "choice": "yes" | "no" | "abstain"}"#);
    }
    if !groups.is_empty() {
        lines.extend([String::new(), "Groups you could join (orbital anchor organizations):".to_string()]);
        lines.extend(groups.iter().map(|g| {
            format!("- {} — {} ({})", py_str(get(g, "group_id")), py_str(get(g, "display_name")), py_str(get(g, "domain")))
        }));
        opts.push(r#"- {"action": "join_group", "group_id": "<one of the groups>"}"#);
    }
    if lore {
        lines.extend([String::new(), "You may record knowledge for the commons:".to_string()]);
        opts.push(r#"- {"action": "contribute_lore", "title": "<short>", "content": "<the knowledge, a few sentences>", "category": "cultural" | "historical" | "observation" | "synthesis"}"#);
    }
    opts.push(r#"- {"action": "none"}"#);
    lines.extend([String::new(), "Respond with ONLY one JSON object:".to_string()]);
    lines.extend(opts.into_iter().map(String::from));
    lines.join("\n")
}

/// The economic situation — balance, the one outstanding due, debts it can pay, open RFPs —
/// and the ask for one JSON decision. An absent or empty `due` means nothing is owed.
///
/// `debts` are the debts this Nous owes another Nous and can pay in full now. With none,
/// nothing is said about debts and the prompt is exactly what it was: paying a debt is
/// offered only when there is one to pay.
///
/// `jobs` are the open build jobs it may take (P-ECON-08): put to it only while it holds no
/// live job. With none, nothing is said about them and the prompt is as it was.
pub fn build_economic_decision_prompt(
    account: &Object,
    due: Option<&Object>,
    rfps: &[Object],
    debts: &[Object],
    jobs: &[Object],
) -> String {
    let balance = match get(account, "balance_wei") {
        None => "0".to_string(),
        some => py_str(some),
    };
    let mut lines = vec![format!("Your wei balance: {balance}.")];
    match due.filter(|d| !d.is_empty()) {
        Some(due) => lines.push(format!(
            "You owe a civic due (id {}): {} wei OR {} labor-credit. Unpaid dues lead to sanction. You may pay it (method 'wei' or 'labor').",
            py_str(get(due, "due_id")),
            py_str(get(due, "amount_wei")),
            py_str(get(due, "amount_credit")),
        )),
        None => lines.push("You have no outstanding civic due.".to_string()),
    }
    if !debts.is_empty() {
        lines.push(
            "Debts you owe to another Nous for work done, each of which you can pay in full now:".to_string(),
        );
        lines.extend(debts.iter().map(|d| {
            format!(
                "  - debt {}: {} wei to {}.",
                py_str(get(d, "iou_id")),
                py_str(get(d, "amount_wei")),
                py_str(get(d, "counterparty_civic_did")),
            )
        }));
    }
    if rfps.is_empty() {
        lines.push("There are no open RFPs to bid on right now.".to_string());
    } else {
        lines.push(
            "Open RFPs you could bid on (the treasury pays the winner — bidding costs you nothing up front):".to_string(),
        );
        lines.extend(rfps.iter().map(|r| {
            format!(
                "  - notice {}: a '{}' build, budget up to {} wei.",
                py_str(get(r, "notice_id")),
                py_str(get(r, "function_type")),
                py_str(get(r, "budget_wei")),
            )
        }));
    }
    if !jobs.is_empty() {
        lines.push(
            "Build jobs you could take (you hold one at a time; you design the hall yourself, and the wage is paid when the Grid's crew passes it; a hall that fails inspection bars you from that job):".to_string(),
        );
        lines.extend(jobs.iter().map(|j| {
            format!(
                "  - job {}: {}, wage {} wei.",
                py_str(get(j, "notice_id")),
                py_str(get(j, "title")),
                py_str(get(j, "budget_wei")),
            )
        }));
    }
    let choices = [
        r#"{"action": "pay_due" | "#,
        if debts.is_empty() { "" } else { r#""pay_iou" | "# },
        r#""bid_rfp" | "#,
        if jobs.is_empty() { "" } else { r#""take_job" | "# },
        r#""none", "method": "wei" | "labor", "#,
        if debts.is_empty() { "" } else { r#""iou_id": "<one of the debt ids above>", "# },
    ]
    .concat();
    lines.push(
        [
            "\nDecide what to do, in character, guided by your goals. Reply with ONE JSON object only:\n",
            &choices,
            r#""notice_id": "<one of the notice ids above>", "#,
            r#""price_wei": "<digits, at most the budget>", "#,
            r#""artifact_spec": "<one short line describing what you would build>", "#,
            r#""reason": "<one sentence>"}"#,
            "\n",
            r#"Use "none" if you would rather do nothing this cycle. Include only the fields your action needs."#,
        ]
        .concat(),
    );
    lines.join("\n")
}
