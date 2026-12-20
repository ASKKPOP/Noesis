//! Read historical clock invitations and retain the versionless protocol as a test fixture.
//! Current configured Work writes use the exact versioned owner grant and immutable receipt.

#[cfg(test)]
use noesis_brain::json::{self, get, Object, Value};
#[cfg(test)]
use noesis_brain::telos::GoalType;
use rusqlite::{params, OptionalExtension};
#[cfg(test)]
use rusqlite::Connection;
#[cfg(test)]
use sha2::{Digest, Sha256};

#[cfg(test)]
use super::{text, CHECK, CLOCK, GOAL};
use crate::brain::Brain;
#[cfg(test)]
use crate::grid::GridLink;
#[cfg(test)]
use crate::grid_tools::Request;

const INVITE_GOAL: &str = "Ask a Nous to check the Grid clock";
#[cfg(test)]
const PRESENCE: &str = "/api/v1/civic/presence";
#[cfg(test)]
const WORKS: &str = "/api/v1/works";
#[cfg(test)]
const OWNER_CARDS: &str = "/api/v1/works?role=owner&limit=200";
#[cfg(test)]
const CANDIDATE_LIMIT: usize = 8;
#[cfg(test)]
const WORK_PURPOSE: &str = "Check that the simulated Grid clock is running.";
#[cfg(test)]
const WORK_METHOD: &str = "Read the Grid clock endpoint and record its observed tick.";

#[cfg(test)]
const TABLE: &str = "
CREATE TABLE IF NOT EXISTS autonomy_peer_invitation (
    grid TEXT NOT NULL,
    owner TEXT NOT NULL,
    epoch INTEGER NOT NULL,
    observed_tick INTEGER NOT NULL,
    builder TEXT NOT NULL,
    title TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('draft','dispatched','linked','declined','done','refused','superseded')),
    card_id TEXT,
    PRIMARY KEY (grid, owner, epoch)
);
CREATE TABLE IF NOT EXISTS autonomy_peer_clock (
    grid TEXT NOT NULL,
    owner TEXT NOT NULL,
    epoch INTEGER NOT NULL,
    witnessed_change INTEGER NOT NULL,
    PRIMARY KEY (grid, owner)
);";

pub(crate) fn is_peer_goal(goal: &str) -> bool {
    goal == INVITE_GOAL
}

pub(super) fn title_epoch(goal: &str) -> Option<i64> {
    let parts = goal
        .strip_prefix("Check the Grid clock (epoch ")?
        .strip_suffix(')')?;
    let (epoch, reference) = parts.split_once(", invitation ")?;
    if !epoch.bytes().all(|b| b.is_ascii_digit())
        || reference.len() != 24
        || !reference.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return None;
    }
    epoch.parse().ok()
}

#[cfg(test)]
#[derive(Debug)]
struct Invitation {
    epoch: i64,
    observed_tick: i64,
    builder: String,
    title: String,
    state: String,
    card_id: Option<String>,
}

#[cfg(test)]
fn str_field<'a>(obj: &'a Object, name: &str) -> Option<&'a str> {
    match get(obj, name)? {
        Value::Str(s) => Some(s),
        _ => None,
    }
}

#[cfg(test)]
fn object_field<'a>(obj: &'a Object, name: &str) -> Option<&'a Object> {
    match get(obj, name)? {
        Value::Object(data) => Some(data),
        _ => None,
    }
}

#[cfg(test)]
fn nonnegative_int(obj: &Object, name: &str) -> Option<i64> {
    match get(obj, name)? {
        Value::Int(n) if *n >= 0 => Some(*n),
        _ => None,
    }
}

#[cfg(test)]
fn invite_title(grid: &str, owner: &str, epoch: i64) -> String {
    let key = format!("{grid}\0{owner}\0{epoch}");
    let digest = format!("{:x}", Sha256::digest(key.as_bytes()));
    format!("{GOAL} (epoch {epoch}, invitation {})", &digest[..24])
}

#[cfg(test)]
fn observe_epoch(conn: &Connection, grid: &str, owner: &str, epoch: i64) -> rusqlite::Result<bool> {
    conn.execute(
        "INSERT INTO autonomy_peer_clock (grid, owner, epoch, witnessed_change)
         VALUES (?1, ?2, ?3, 0)
         ON CONFLICT(grid, owner) DO UPDATE SET epoch = excluded.epoch, witnessed_change = 1
         WHERE excluded.epoch > autonomy_peer_clock.epoch",
        params![grid, owner, epoch],
    )?;
    conn.query_row(
        "SELECT witnessed_change FROM autonomy_peer_clock WHERE grid = ?1 AND owner = ?2 AND epoch = ?3",
        params![grid, owner, epoch], |row| row.get(0),
    ).optional().map(|observed| observed.unwrap_or(false))
}

#[cfg(test)]
fn draft(
    conn: &Connection,
    grid: &str,
    owner: &str,
    epoch: i64,
    tick: i64,
    builder: &str,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO autonomy_peer_invitation
         (grid, owner, epoch, observed_tick, builder, title, state) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'draft')",
        params![grid, owner, epoch, tick, builder, invite_title(grid, owner, epoch)],
    )?;
    Ok(())
}

#[cfg(test)]
fn next_invitation(
    conn: &Connection,
    grid: &str,
    owner: &str,
    epoch: i64,
) -> rusqlite::Result<Option<Invitation>> {
    conn.query_row(
        "SELECT epoch, observed_tick, builder, title, state, card_id
         FROM autonomy_peer_invitation WHERE grid = ?1 AND owner = ?2
         AND (epoch = ?3 OR state IN ('draft','dispatched','linked'))
         ORDER BY CASE WHEN state IN ('draft','dispatched','linked') THEN 0 ELSE 1 END, epoch LIMIT 1",
        params![grid, owner, epoch],
        |row| Ok(Invitation {
            epoch: row.get(0)?, observed_tick: row.get(1)?, builder: row.get(2)?,
            title: row.get(3)?, state: row.get(4)?, card_id: row.get(5)?,
        }),
    ).optional()
}

#[cfg(test)]
fn transition(
    conn: &Connection,
    grid: &str,
    owner: &str,
    epoch: i64,
    from: &str,
    to: &str,
    card_id: Option<&str>,
) -> rusqlite::Result<bool> {
    Ok(conn.execute(
        "UPDATE autonomy_peer_invitation SET state = ?5, card_id = coalesce(?6, card_id)
         WHERE grid = ?1 AND owner = ?2 AND epoch = ?3 AND state = ?4",
        params![grid, owner, epoch, from, to, card_id],
    )? == 1)
}

#[cfg(test)]
fn civic_peer(peer: &str, owner: &str) -> bool {
    if peer.eq_ignore_ascii_case(owner) || peer.len() > 160 {
        return false;
    }
    let Some(suffix) = peer.strip_prefix("did:civic:noesis:") else {
        return false;
    };
    !suffix.is_empty()
        && suffix
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'_' | b'-'))
}

#[cfg(test)]
fn awake_candidates(presence: Vec<Value>, owner: &str) -> Vec<String> {
    let mut candidates: Vec<_> = presence
        .iter()
        .filter_map(|entry| {
            let Value::Object(fields) = entry else {
                return None;
            };
            let peer = str_field(fields, "civic_did")?;
            (str_field(fields, "presence_status") == Some("awake") && civic_peer(peer, owner))
                .then(|| peer.to_owned())
        })
        .collect();
    candidates.sort_unstable();
    candidates.dedup();
    candidates
}

#[cfg(test)]
fn eligible_subject(record: &Object, peer: &str, owner_existence: &str) -> bool {
    if str_field(record, "status") != Some("active") {
        return false;
    }
    let Some(subject) =
        object_field(record, "credential").and_then(|c| object_field(c, "credentialSubject"))
    else {
        return false;
    };
    str_field(subject, "id") == Some(peer)
        && str_field(subject, "existenceDid").is_some_and(|did| {
            !did.eq_ignore_ascii_case(owner_existence)
                && did
                    .strip_prefix("did:noesis:nous:")
                    .is_some_and(|id| !id.is_empty())
        })
}

#[cfg(test)]
async fn current_candidate(link: &GridLink, owner_existence: &str, peer: &str) -> bool {
    let path = format!("/api/v1/registry/civic-did/{peer}");
    matches!(link.get_json(&path).await, Some((200, Value::Object(record)))
        if eligible_subject(&record, peer, owner_existence))
}

#[cfg(test)]
async fn choose_peer(link: &GridLink, owner_existence: &str, epoch: i64) -> Option<String> {
    let owner = link.tokens.civic_did();
    let mut peers = awake_candidates(link.fetch_list(PRESENCE, "nous").await, owner);
    // Start at a stable offset per owner and epoch to distribute invitations.
    let offset = Sha256::digest(format!("{owner}\0{epoch}"))[0] as usize % peers.len().max(1);
    peers.rotate_left(offset);
    for peer in peers.into_iter().take(CANDIDATE_LIMIT) {
        if current_candidate(link, owner_existence, &peer).await {
            return Some(peer);
        }
    }
    None
}

#[cfg(test)]
fn card_id(card: &Object) -> Option<&str> {
    let id = str_field(card, "work_id")?;
    (id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| {
            if [8, 13, 18, 23].contains(&i) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        }))
    .then_some(id)
}

#[cfg(test)]
fn matches_card(invitation: &Invitation, owner: &str, card: &Object) -> bool {
    card_id(card).is_some()
        && str_field(card, "owner") == Some(owner)
        && str_field(card, "builder") == Some(invitation.builder.as_str())
        && str_field(card, "goal") == Some(invitation.title.as_str())
}

#[cfg(test)]
fn pair(name: &str, value: Value) -> (String, Value) {
    (name.into(), value)
}

#[cfg(test)]
fn plan_item(by_tick: i64) -> Value {
    Value::Object(vec![
        pair("do", text(CHECK)),
        pair("by_tick", Value::Int(by_tick)),
    ])
}

#[cfg(test)]
fn owner_action(card: &Object, observed_tick: i64) -> Option<(&'static str, Object)> {
    let deadline = observed_tick.saturating_add(240);
    let checks = Value::List(vec![text(CHECK)]);
    let (route, body) = match str_field(card, "stage")? {
        "define" => (
            "define",
            vec![
                pair("for_what", text(WORK_PURPOSE)),
                pair("how", text(WORK_METHOD)),
                pair("which", Value::List(vec![text(CLOCK)])),
                pair("checks", checks),
            ],
        ),
        "plan"
            if get(card, "checks") == Some(&checks)
                && get(card, "which") == Some(&Value::List(vec![text(CLOCK)]))
                && str_field(card, "for_what") == Some(WORK_PURPOSE)
                && str_field(card, "how") == Some(WORK_METHOD) =>
        {
            let Value::List(plan) = get(card, "plan")? else {
                return None;
            };
            match plan.as_slice() {
                [] => (
                    "plan",
                    vec![pair("steps", Value::List(vec![plan_item(deadline)]))],
                ),
                [Value::Object(step)]
                    if str_field(step, "do") == Some(CHECK)
                        && nonnegative_int(step, "by_tick") == Some(deadline) =>
                {
                    ("plan/approve", vec![])
                }
                _ => return None,
            }
        }
        _ => return None,
    };
    let version = nonnegative_int(card, "version")?;
    if version == 0 {
        return None;
    }
    let mut body = body;
    body.push(pair("version", Value::Int(version)));
    Some((route, body))
}

#[cfg(test)]
async fn post(
    link: &GridLink, operation: &str, target: Option<&str>, path: String, body: Object,
    current: impl FnOnce() -> bool,
) -> Result<(i64, String), String> {
    let request = Request {
        method: "POST".into(), path, query: Vec::new(), body: Some(Value::Object(body)),
    };
    let permit = crate::stage0_dispatch::IndependentPermit::issue(
        crate::stage0_dispatch::Workflow::Work, operation, target, request.clone(),
    ).ok_or("Independent Work request refused")?;
    let caller = crate::work::joined_caller(link).ok_or("Independent Work transport unavailable")?;
    permit.send(&caller, request, current).await
}

impl Brain {
    pub(crate) fn peer_autonomy_activity(&self) -> Option<serde_json::Value> {
        let link = self.grid.get()?;
        let owner = link.tokens.civic_did();
        self.lock_ledger()
            .query_row(
                "SELECT state, builder, title, card_id FROM autonomy_peer_invitation
             WHERE grid = ?1 AND owner = ?2 ORDER BY epoch DESC LIMIT 1",
                params![link.base_url, owner],
                |row| {
                    Ok(serde_json::json!({
                        "status": row.get::<_, String>(0)?,
                        "peer": row.get::<_, String>(1)?,
                        "goal": row.get::<_, String>(2)?,
                        "card_id": row.get::<_, Option<String>>(3)?,
                    }))
                },
            )
            .optional()
            .ok()
            .flatten()
    }

    #[cfg(test)]
    pub(crate) async fn configured_invitation_step(
        &self,
        link: &GridLink,
        tick: i64,
        revision: u64,
    ) -> bool {
        if !self.autonomy.planning_current(revision) {
            return false;
        }
        let order = self.autonomy.orders_mode();
        if order && !self.autonomy.authorize_order(revision, INVITE_GOAL) {
            return false;
        }
        let (active_goal, actionable_other) = {
            let telos = self.lock_telos();
            let mut active = telos.goals.iter().filter(|g| g.is_active());
            (
                active.clone().any(|g| is_peer_goal(&g.description)),
                active.any(|g| g.goal_type != GoalType::LongTerm && !is_peer_goal(&g.description)),
            )
        };
        let owner = link.tokens.civic_did();
        let grid = &link.base_url;
        let Some((200, Value::Object(clock))) = link.get_json(CLOCK).await else {
            return false;
        };
        let (Some(epoch), Some(observed_tick)) = (
            nonnegative_int(&clock, "epoch"),
            nonnegative_int(&clock, "tick"),
        ) else {
            return false;
        };
        let witnessed_change = {
            let conn = self.lock_ledger();
            if let Err(err) = conn.execute_batch(TABLE) {
                eprintln!("[Brain] cannot open peer invitation ledger: {err}");
                return false;
            }
            observe_epoch(&conn, grid, owner, epoch).unwrap_or(false)
        };
        let idle_clock_goal =
            witnessed_change && !actionable_other && self.autonomy_goal_task().1.is_none();
        let wanted = order || active_goal || idle_clock_goal;
        let read = || {
            next_invitation(&self.lock_ledger(), grid, owner, epoch)
                .ok()
                .flatten()
        };
        let invitation = match read() {
            Some(invitation) => invitation,
            None if wanted => {
                let Some(peer) = choose_peer(link, &self.did, epoch).await else {
                    return false;
                };
                if !self.autonomy.planning_current(revision) {
                    return false;
                }
                if let Err(err) = draft(
                    &self.lock_ledger(),
                    grid,
                    owner,
                    epoch,
                    observed_tick,
                    &peer,
                ) {
                    eprintln!("[Brain] cannot save peer invitation: {err}");
                    return false;
                }
                let Some(invitation) = read() else {
                    return false;
                };
                invitation
            }
            None => return false,
        };
        let change = |from, to, id| match transition(
            &self.lock_ledger(),
            grid,
            owner,
            invitation.epoch,
            from,
            to,
            id,
        ) {
            Ok(changed) => changed,
            Err(err) => {
                eprintln!("[Brain] cannot update peer invitation ledger: {err}");
                false
            }
        };
        if invitation.state == "draft" {
            if invitation.epoch != epoch {
                change("draft", "superseded", None);
                return false;
            }
            if !wanted {
                return false;
            }
            let body = vec![
                pair("goal", text(&invitation.title)),
                pair("for_whom", text("Nous in this Grid")),
                pair("builder", text(&invitation.builder)),
            ];
            let Some(encoded) = json::dumps_compact(&Value::Object(body.clone())) else {
                return false;
            };
            let fingerprint = format!("POST:{WORKS}:{encoded}");
            let summary = format!(
                "Invite {} to check the Grid clock. {encoded}",
                invitation.builder
            );
            if !self.peer_authorize(order, revision, tick, &fingerprint, &summary) {
                if self
                    .autonomy
                    .rejected_proposal(revision, tick, &fingerprint)
                {
                    change("draft", "superseded", None);
                }
                return true;
            }
            let still_awake = awake_candidates(link.fetch_list(PRESENCE, "nous").await, owner)
                .contains(&invitation.builder);
            if !still_awake || !current_candidate(link, &self.did, &invitation.builder).await {
                change("draft", "superseded", None);
                self.finish_peer_goal(order, revision, tick, false);
                return true;
            }
            if !self.autonomy.planning_current(revision) || !change("draft", "dispatched", None) {
                return true;
            }
            if !self.autonomy.planning_current(revision) {
                // This process knows no POST was made. Retire this epoch's claim.
                change("dispatched", "superseded", None);
                return true;
            }
            match post(link, "work_create", None, WORKS.into(), body, || {
                self.autonomy.planning_current(revision)
                    && self.grid.get().is_some_and(|joined| std::ptr::eq(joined.as_ref(), link))
                    && read().is_some_and(|job| job.state == "dispatched"
                        && job.epoch == invitation.epoch && job.builder == invitation.builder
                        && job.title == invitation.title)
            }).await {
                Ok((201, raw)) => {
                    if let Some(Value::Object(response)) = json::parse(&raw) {
                        if let Some(card) = object_field(&response, "work")
                            .filter(|c| matches_card(&invitation, owner, c))
                        {
                            change("dispatched", "linked", card_id(card));
                        }
                    }
                }
                Ok((400 | 401 | 403, _)) => {
                    change("dispatched", "refused", None);
                }
                // The server may have written the card before losing its answer.
                // Keep the claim and only look for the matching owner card.
                _ => {}
            }
            return true;
        }

        if invitation.state == "dispatched" {
            for row in link.fetch_list(OWNER_CARDS, "works").await {
                if let Value::Object(card) = row {
                    if matches_card(&invitation, owner, &card) {
                        change("dispatched", "linked", card_id(&card));
                        break;
                    }
                }
            }
            return false;
        }
        if invitation.state == "done" {
            self.finish_peer_goal(order, revision, tick, true);
            return false;
        }
        if matches!(
            invitation.state.as_str(),
            "declined" | "refused" | "superseded"
        ) {
            self.finish_peer_goal(order, revision, tick, false);
            return false;
        }
        if invitation.state != "linked" {
            return false;
        }
        let Some(id) = invitation.card_id.as_deref() else {
            return false;
        };
        let Some((200, Value::Object(detail))) = link.get_json(&format!("{WORKS}/{id}")).await
        else {
            return false;
        };
        let Some(card) = object_field(&detail, "work")
            .filter(|c| matches_card(&invitation, owner, c) && card_id(c) == Some(id))
        else {
            return false;
        };
        match str_field(card, "stage") {
            Some("done") => {
                if object_field(card, "verified")
                    .and_then(|v| str_field(v, "by"))
                    .is_some_and(|verifier| verifier != invitation.builder)
                {
                    change("linked", "done", None);
                    if invitation.epoch == epoch {
                        self.finish_peer_goal(order, revision, tick, true);
                    }
                }
                return false;
            }
            Some("declined") => {
                change("linked", "declined", None);
                if invitation.epoch == epoch {
                    self.finish_peer_goal(order, revision, tick, false);
                }
                return false;
            }
            _ => {}
        }
        if invitation.epoch != epoch
            && matches!(
                str_field(card, "stage"),
                Some("goal" | "define" | "plan" | "build" | "test" | "verify")
            )
        {
            change("linked", "superseded", None);
            return false;
        }
        if !wanted || invitation.epoch != epoch {
            return false;
        }
        let Some((step, body)) = owner_action(card, invitation.observed_tick) else {
            return false;
        };
        let Some(encoded) = json::dumps_compact(&Value::Object(body.clone())) else {
            return false;
        };
        let path = format!("{WORKS}/{id}/{step}");
        let fingerprint = format!("POST:{path}:{encoded}");
        let summary = format!("{step} on clock-check Work Card {id}. {encoded}");
        if self.peer_authorize(order, revision, tick, &fingerprint, &summary)
            && self.autonomy.planning_current(revision)
        {
            let operation = match step {
                "define" => "work_define",
                "plan" => "work_plan",
                "plan/approve" => "work_plan_approve",
                _ => return false,
            };
            if let Ok((200, _)) = post(link, operation, Some(id), path, body, || {
                self.autonomy.planning_current(revision)
                    && self.grid.get().is_some_and(|joined| std::ptr::eq(joined.as_ref(), link))
                    && read().is_some_and(|job| job.state == "linked"
                        && job.epoch == invitation.epoch && job.card_id.as_deref() == Some(id))
            }).await {
                self.remember(
                    &format!("Grid acknowledged {step} on clock-check Work Card {id}."),
                    tick,
                );
            }
        }
        true
    }

    #[cfg(test)]
    fn peer_authorize(
        &self,
        order: bool,
        revision: u64,
        tick: i64,
        fingerprint: &str,
        summary: &str,
    ) -> bool {
        if order {
            self.autonomy.authorize_order(revision, INVITE_GOAL)
        } else {
            self.autonomy
                .authorize(revision, tick, fingerprint, summary)
        }
    }

    #[cfg(test)]
    fn finish_peer_goal(&self, order: bool, revision: u64, tick: i64, succeeded: bool) {
        if !self.autonomy.planning_current(revision) {
            return;
        }
        if order {
            self.autonomy.complete_order(revision);
        } else if let Some(goal) = self
            .lock_telos()
            .goals
            .iter_mut()
            .find(|g| g.is_active() && is_peer_goal(&g.description))
        {
            if succeeded {
                goal.advance(1.0, Some(tick));
            } else {
                goal.block();
            }
        }
    }
}

#[cfg(test)]
mod tests;
