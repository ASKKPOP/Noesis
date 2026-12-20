//! The second half of a vote on a Grid (port piece P4 PR 7a), as the Python Brain's
//! `GovernanceState` and `BrainHandler._run_reveal_cycle` (D-VOTE-01): the ballots this Nous has
//! committed are kept in `ballots.json` (owner only), and each is revealed when the Grid lists its
//! proposal as `reveal`. A ballot is kept until the Grid has it, or a list read successfully no
//! longer holds its proposal (P-VOTE-05). No model and no rest gate.
//! `brain/parity/fixtures/ticks_grid_reveal.json`.

use std::collections::HashMap;
use std::io::Write;
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use noesis_brain::json::{self, get, Object, Value};

use crate::brain::Brain;
use crate::configured_obligations::{DutyOperation, DutyState};
use crate::grid::GridLink;
use crate::grid_tools::{quote, GridCaller, Request};

/// `_REVEAL_CHECK_TICKS`; the Grid's reveal window is 120 ticks.
pub const REVEAL_EVERY: i64 = 10;
pub(crate) const PROPOSALS: &str = "/api/v1/governance/proposals";

/// `CommittedBallot`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ballot {
    pub choice: String,
    pub nonce: String,
}

/// The Grid accepts exactly these choices and 16-byte lowercase hexadecimal nonces.
fn valid_ballot(ballot: &Ballot) -> bool {
    matches!(ballot.choice.as_str(), "yes" | "no" | "abstain") && ballot.nonce.len() == 32
        && ballot.nonce.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `GovernanceState`: proposal id to ballot, in the order they were first saved.
#[derive(Debug, Default)]
pub struct Ballots {
    path: Option<PathBuf>,
    held: Vec<(String, Ballot)>,
    in_flight: HashMap<String, Arc<()>>,
}

impl Ballots {
    /// The saved ballots. A missing or damaged file, or entry, is skipped. `None`: in memory only.
    pub fn open(data_dir: Option<&Path>) -> Ballots {
        let path = data_dir.map(|d| d.join("ballots.json"));
        let held = path.as_deref().map(load).unwrap_or_default();
        Ballots { path, held, in_flight: HashMap::new() }
    }

    pub fn is_empty(&self) -> bool {
        self.held.is_empty()
    }

    pub fn all(&self) -> Vec<(String, Ballot)> {
        self.held.clone()
    }

    /// Keep the ballot on a proposal; one held already is replaced where it stands.
    pub fn remember(&mut self, proposal_id: &str, ballot: Ballot) {
        match self.held.iter_mut().find(|(id, _)| id == proposal_id) {
            Some(held) => held.1 = ballot,
            None => self.held.push((proposal_id.to_string(), ballot)),
        }
        self.save();
    }

    /// Legacy autonomous social work must never replace a saved commitment. Its
    /// in-memory-only mode retains the existing behavior for legacy test fixtures.
    pub(crate) fn remember_new_legacy(&mut self, proposal_id: &str, ballot: Ballot) -> bool {
        if !valid_ballot(&ballot) || self.in_flight.contains_key(proposal_id) || self.held.iter().any(|(id, _)| id == proposal_id)
            || self.path.as_ref().is_some_and(|path| strict_ballots(path).ok().as_ref() != Some(&self.held)) {
            return false;
        }
        self.remember(proposal_id, ballot);
        true
    }

    /// P-GOALVOTECOM-02: reserve only a new durable, exact ballot. Fail closed on
    /// a corrupted/changed file, no local data directory, or an overlapping operation.
    pub(crate) fn reserve_commit(&mut self, proposal_id: &str, ballot: Ballot) -> Option<CommitReservation> {
        let path = self.path.as_ref()?;
        if !valid_ballot(&ballot) || encode_reveal_proposal(proposal_id).is_none() || self.in_flight.contains_key(proposal_id) || self.held.iter().any(|(id, _)| id == proposal_id)
            || strict_ballots(path).ok()? != self.held {
            return None;
        }
        let mut updated = self.held.clone();
        updated.push((proposal_id.to_owned(), ballot.clone()));
        let text = ballots_text(&updated);
        if replace_durable(path, &text, &ballot.nonce).is_err() {
            // A rename may have landed before directory sync failed. Hold the exact
            // disk record without sending, so another writer cannot replace it.
            if strict_ballots(path).ok().as_ref() == Some(&updated) { self.held = updated; }
            return None;
        }
        self.held = updated;
        let token = Arc::new(());
        self.in_flight.insert(proposal_id.to_owned(), token.clone());
        Some(CommitReservation { proposal_id: proposal_id.to_owned(), ballot, token })
    }

    pub(crate) fn current_commit(&self, reservation: &CommitReservation) -> bool {
        self.in_flight.get(&reservation.proposal_id).is_some_and(|token| Arc::ptr_eq(token, &reservation.token))
            && self.matches_held(&reservation.proposal_id, &reservation.ballot)
            && self.path.as_ref().and_then(|path| strict_ballots(path).ok()).as_ref() == Some(&self.held)
    }

    pub(crate) fn release_commit(&mut self, reservation: &CommitReservation) {
        if self.in_flight.get(&reservation.proposal_id).is_some_and(|token| Arc::ptr_eq(token, &reservation.token)) {
            self.in_flight.remove(&reservation.proposal_id);
        }
    }

    /// Remove the ballot on a proposal; an unknown one is nothing to do.
    fn forget(&mut self, proposal_id: &str) {
        let before = self.held.len();
        self.held.retain(|(id, _)| id != proposal_id);
        if self.held.len() != before {
            self.save();
        }
    }

    fn matches_held(&self, proposal_id: &str, ballot: &Ballot) -> bool {
        self.held.iter().any(|(id, current)| id == proposal_id && current == ballot)
    }

    // The reservation is the local authorization point. Network I/O follows without holding
    // the Ballots lock. The Grid still verifies the actual proposal phase and commitment.
    fn reserve_reveal(&mut self, proposal_id: &str, ballot: &Ballot, phase: Option<&Value>) -> Option<RevealReservation> {
        let encoded_proposal = encode_reveal_proposal(proposal_id)?;
        if !valid_ballot(ballot) || !matches!(phase, Some(Value::Str(s)) if s == "reveal")
            || self.in_flight.contains_key(proposal_id)
            || !self.matches_held(proposal_id, ballot)
        {
            return None;
        }
        if let Some(path) = &self.path {
            if !load(path).iter().any(|(id, saved)| id == proposal_id && saved == ballot) {
                return None;
            }
        }

        let token = Arc::new(());
        self.in_flight.insert(proposal_id.to_string(), token.clone());
        Some(RevealReservation { proposal_id: proposal_id.to_string(), encoded_proposal, ballot: ballot.clone(), token })
    }

    fn owns_reservation(&self, reservation: &RevealReservation) -> bool {
        self.in_flight.get(&reservation.proposal_id).is_some_and(|token| Arc::ptr_eq(token, &reservation.token))
    }

    fn release_reveal(&mut self, reservation: &RevealReservation) {
        if self.owns_reservation(reservation) {
            self.in_flight.remove(&reservation.proposal_id);
        }
    }

    // P-GOALREVEAL-02: older acknowledgements must not remove a replacement ballot.
    fn acknowledge_reveal(&mut self, reservation: &RevealReservation, _ack: RevealAck) -> bool {
        if !self.owns_reservation(reservation) || !self.matches_held(&reservation.proposal_id, &reservation.ballot) {
            return false;
        }
        self.forget(&reservation.proposal_id);
        true
    }

    fn forget_absent(&mut self, proposal_id: &str, observed: &Ballot) {
        if !self.in_flight.contains_key(proposal_id) && self.matches_held(proposal_id, observed) {
            self.forget(proposal_id);
        }
    }

    /// Replace the file in one step. A failed write keeps the ballots in memory.
    fn save(&self) {
        let Some(path) = &self.path else { return };
        if let Err(e) = replace(path, &ballots_text(&self.held)) {
            eprintln!("[Brain] ballots not saved (kept until restart): {e}");
        }
    }
}

/// Local commitment reservation, shared with reveal's in-flight guard.
pub(crate) struct CommitReservation {
    proposal_id: String,
    ballot: Ballot,
    token: Arc<()>,
}

fn ballots_text(held: &[(String, Ballot)]) -> String {
    let entries: Object = held.iter().map(|(id, b)| {
        let fields = vec![("choice".to_string(), Value::Str(b.choice.clone())), ("nonce".to_string(), Value::Str(b.nonce.clone()))];
        (id.clone(), Value::Object(fields))
    }).collect();
    json::dumps_python(&Value::Object(entries))
}

/// Distinguish a missing file from corrupt, duplicate or unreadable ballot data.
fn strict_ballots(path: &Path) -> std::io::Result<Vec<(String, Ballot)>> {
    use std::io::{Error, ErrorKind};
    let invalid = || Error::new(ErrorKind::InvalidData, "malformed ballots file");
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let Some(Value::Object(entries)) = json::parse(&text) else { return Err(invalid()); };
    let mut held = Vec::new();
    for (id, row) in entries {
        let Value::Object(fields) = row else { return Err(invalid()); };
        let (Some(Value::Str(choice)), Some(Value::Str(nonce))) = (get(&fields, "choice"), get(&fields, "nonce")) else { return Err(invalid()); };
        if fields.len() != 2 || !matches!(choice.as_str(), "yes" | "no" | "abstain")
            || held.iter().any(|(known, _)| known == &id) {
            return Err(invalid());
        }
        held.push((id, Ballot { choice: choice.clone(), nonce: nonce.clone() }));
    }
    Ok(held)
}

fn replace_durable(path: &Path, text: &str, nonce: &str) -> std::io::Result<()> {
    let parent = path.parent().ok_or_else(|| std::io::Error::other("ballots path has no parent"))?;
    std::fs::create_dir_all(parent)?;
    let scratch = parent.join(format!(".ballots-commit-{nonce}.tmp"));
    let mut out = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&scratch)?;
    let result = (|| {
        out.write_all(text.as_bytes())?;
        out.sync_all()?;
        drop(out);
        std::fs::rename(&scratch, path)?;
        std::fs::File::open(parent)?.sync_all()
    })();
    if result.is_err() { let _ = std::fs::remove_file(scratch); }
    result
}

/// The private receipt for the one ballot authorized by the trusted reveal cycle.
/// Constructed only by Ballots::reserve_reveal after the current-state and disk checks.
struct RevealReservation {
    proposal_id: String,
    encoded_proposal: String,
    ballot: Ballot,
    token: Arc<()>,
}

struct RevealJob<'a> {
    brain: &'a Brain,
    reservation: RevealReservation,
}

impl<'a> RevealJob<'a> {
    fn reserve(brain: &'a Brain, proposal_id: &str, ballot: &Ballot, phase: Option<&Value>) -> Option<Self> {
        let reservation = brain.lock_ballots().reserve_reveal(proposal_id, ballot, phase)?;
        Some(Self { brain, reservation })
    }

    fn acknowledge(&self, ack: RevealAck) -> bool {
        self.brain.lock_ballots().acknowledge_reveal(&self.reservation, ack)
    }
}

impl Drop for RevealJob<'_> {
    fn drop(&mut self) {
        self.brain.lock_ballots().release_reveal(&self.reservation);
    }
}

fn replace(path: &Path, text: &str) -> std::io::Result<()> {
    let mut scratch = path.as_os_str().to_owned();
    scratch.push(".tmp");
    let scratch = PathBuf::from(scratch);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut out = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&scratch)?;
    out.set_permissions(std::fs::Permissions::from_mode(0o600))?; // a scratch file left behind keeps its old mode
    out.write_all(text.as_bytes())?;
    drop(out);
    std::fs::rename(&scratch, path)
}

fn load(path: &Path) -> Vec<(String, Ballot)> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) => {
            if e.kind() != std::io::ErrorKind::NotFound {
                eprintln!("[Brain] saved ballots unreadable, starting without them: {e}");
            }
            return Vec::new();
        }
    };
    let Some(Value::Object(saved)) = json::parse(&text) else { return Vec::new() };
    // A name given twice keeps its first place and its last value, as in a Python dict.
    let mut entries: Vec<(String, Value)> = Vec::new();
    for (id, entry) in saved {
        match entries.iter_mut().find(|(known, _)| *known == id) {
            Some(known) => known.1 = entry,
            None => entries.push((id, entry)),
        }
    }
    let mut held = Vec::new();
    for (id, entry) in entries {
        let Value::Object(fields) = entry else { continue };
        let (Some(Value::Str(choice)), Some(Value::Str(nonce))) = (get(&fields, "choice"), get(&fields, "nonce")) else { continue };
        if matches!(choice.as_str(), "yes" | "no" | "abstain") {
            held.push((id, Ballot { choice: choice.clone(), nonce: nonce.clone() }));
        }
    }
    held
}

/// Match the Python Brain's _encode_path_segment for proposal ids. Percent encoding
/// is not sufficient for unsafe delimiters because a server or proxy can normalize them.
fn encode_reveal_proposal(proposal_id: &str) -> Option<String> {
    if proposal_id.is_empty()
        || matches!(proposal_id, "." | "..")
        || proposal_id.chars().any(|c| c <= '\u{1f}' || c == '\u{7f}' || c.is_whitespace())
        || proposal_id.contains(['/', '\\', '?', '#', '%'])
    {
        return None;
    }
    // Python quote(..., safe=":") leaves a colon unescaped.
    Some(quote(proposal_id).replace("%3A", ":"))
}

/// P-GOALACK-01. Only a decoded acknowledgment can authorize forgetting this reveal.
struct RevealAck;

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct RevealError {
    error: String,
}

fn decode_reveal_ack(status: i64, body: &str) -> Option<RevealAck> {
    if (200..300).contains(&status) {
        return Some(RevealAck);
    }
    // serde derives a struct visitor for both maps and sequences. Require a JSON object
    // explicitly, with JSON whitespace only, before decoding the exact one-field envelope.
    if status != 409 || !body.trim_start_matches([' ', '\n', '\r', '\t']).starts_with('{') {
        return None;
    }
    serde_json::from_str::<RevealError>(body).ok()
        .filter(|error| error.error == "already_revealed")
        .map(|_| RevealAck)
}

#[derive(serde::Deserialize)]
struct ProposalSight {
    proposal_id: String,
    status: String,
    // Flatten forces object form while permitting unrelated future response fields.
    #[serde(flatten)]
    _extra: HashMap<String, serde_json::Value>,
}

#[derive(serde::Deserialize)]
struct ProposalList {
    proposals: Vec<ProposalSight>,
    #[serde(flatten)]
    _extra: HashMap<String, serde_json::Value>,
}

/// P-GOALLIST-01. Invalid or ambiguous complete-list observations authorize
/// neither absence cleanup nor a reveal. Extra response metadata has no authority.
#[cfg(test)]
fn proposal_statuses(raw: &str) -> Option<HashMap<String, Value>> {
    proposal_observations(raw).map(|(statuses, _)| statuses)
}

fn proposal_observations(raw: &str) -> Option<(HashMap<String, Value>, HashMap<String, String>)> {
    let parsed: ProposalList = serde_json::from_str(raw).ok()?;
    let mut statuses = HashMap::new();
    let mut deadlines = HashMap::new();
    for row in parsed.proposals {
        if row.proposal_id.is_empty() || !matches!(row.status.as_str(), "open" | "reveal") {
            return None;
        }
        if let Some(deadline) = row._extra.get("reveal_deadline_tick").and_then(serde_json::Value::as_u64) {
            deadlines.insert(row.proposal_id.clone(), deadline.to_string());
        }
        if statuses.insert(row.proposal_id, Value::Str(row.status)).is_some() {
            return None;
        }
    }
    Some((statuses, deadlines))
}

impl GridLink {
    /// Nothing on an unreadable or ambiguous list, so "no such proposal" and
    /// "no answer" cannot look alike.
    async fn proposal_list(&self) -> Option<(HashMap<String, Value>, HashMap<String, String>)> {
        let request = Request { method: "GET".into(), path: PROPOSALS.into(), query: Vec::new(), body: None };
        let (200..=299, raw) = GridCaller::call(&self.caller(), request).await.ok()? else { return None };
        proposal_observations(&raw)
    }

    /// Only accepted reveals and exact duplicate-reveal responses acknowledge the ballot.
    async fn reveal_ballot(&self, job: &RevealJob<'_>, revision: Option<u64>) -> Option<RevealAck> {
        let RevealReservation { encoded_proposal, ballot, .. } = &job.reservation;
        let body = vec![("choice".to_string(), Value::Str(ballot.choice.clone())), ("nonce".to_string(), Value::Str(ballot.nonce.clone()))];
        let path = format!("{PROPOSALS}/{encoded_proposal}/ballots/reveal");
        let request = Request { method: "POST".into(), path, query: Vec::new(), body: Some(Value::Object(body)) };
        let permit = crate::stage0_dispatch::IndependentPermit::issue(
            crate::stage0_dispatch::Workflow::Governance,
            "governance_ballot_reveal",
            Some(&job.reservation.proposal_id),
            request.clone(),
        )?;
        let current = || {
            let ballots = job.brain.lock_ballots();
            job.brain.reveal_current(self, revision) && valid_ballot(ballot) && ballots.owns_reservation(&job.reservation)
                && ballots.matches_held(&job.reservation.proposal_id, ballot)
        };
        let caller = self.restricted_caller()?;
        match permit.send(&caller, request, current).await {
            Ok((status, body)) => {
                let ack = decode_reveal_ack(status, &body);
                if ack.is_none() {
                    eprintln!("[Brain] reveal not acknowledged: status={status}");
                }
                ack
            }
            Err(_) => {
                eprintln!("[Brain] reveal request failed");
                None
            }
        }
    }
}

// P-RUSTDUTY-01: an expected configured revision and the current automatic revision
// must match. The legacy path retains its pre-existing mode semantics.
fn reveal_authorized(joined: bool, configured: bool, current: Option<u64>, expected: Option<u64>) -> bool {
    joined && match expected {
        Some(revision) => configured && current == Some(revision),
        None => !configured,
    }
}

impl Brain {
    /// `_should_run_reveal_cycle`: only while holding a ballot.
    pub(crate) fn reveal_due(&self, tick: i64) -> Option<(Arc<GridLink>, Option<u64>)> {
        let link = self.grid.get()?.clone();
        let due = !self.lock_ballots().is_empty() && tick - self.lock_mind().last_reveal_tick >= REVEAL_EVERY;
        if !due { return None; }
        let revision = if self.autonomy.configured() {
            match self.autonomy.started() {
                Some(revision) => Some(revision),
                None => {
                    self.duty_alert(DutyOperation::BallotReveal, DutyState::Paused, None, None, tick);
                    return None;
                }
            }
        } else { None };
        Some((link, revision))
    }

    // P-RUSTDUTY-01: an already scheduled configured cycle is not a new
    // authority if its paused/replaced revision or Grid link races a network read.
    fn reveal_current(&self, link: &GridLink, revision: Option<u64>) -> bool {
        reveal_authorized(self.grid.get().is_some_and(|joined| std::ptr::eq(joined.as_ref(), link)),
            self.autonomy.configured(), self.autonomy.started(), revision)
    }

    /// `_run_reveal_cycle`.
    pub(crate) async fn reveal_cycle(&self, tick: i64, link: Arc<GridLink>, revision: Option<u64>) {
        // Taken before the read, so a ballot committed meanwhile is not judged by an older list.
        if !self.reveal_current(&link, revision) { return; }
        let held = self.lock_ballots().all();
        let observation = match revision {
            Some(revision) => self.scoped_reveal_list(&link, revision, &held).await,
            None => link.proposal_list().await,
        };
        let Some((status, deadlines)) = observation else {
            if revision.is_some() && self.reveal_current(&link, revision) {
                self.duty_alert(DutyOperation::BallotReveal, DutyState::Unavailable, None, None, tick);
            }
            return;
        };
        if !self.reveal_current(&link, revision) { return; }
        if revision.is_some() { self.recover_duty_alert(DutyOperation::BallotReveal, None, tick); }
        for (proposal_id, ballot) in held {
            if !self.reveal_current(&link, revision) { return; }
            let deadline = deadlines.get(&proposal_id).map(String::as_str);
            match status.get(&proposal_id) {
                None => {
                    self.lock_ballots().forget_absent(&proposal_id, &ballot);
                    if revision.is_some() {
                        self.duty_alert(DutyOperation::BallotReveal, DutyState::Expired, Some(&proposal_id), deadline, tick);
                    }
                }
                Some(Value::Str(phase)) if revision.is_some() && phase == "expired" => {
                    self.duty_alert(DutyOperation::BallotReveal, DutyState::Expired, Some(&proposal_id), deadline, tick);
                }
                Some(phase) => {
                    // P-GOALREVEAL-01: only the exact, still-held, persisted ballot for this
                    // freshly observed reveal phase can produce a request.
                    let Some(job) = RevealJob::reserve(self, &proposal_id, &ballot, Some(phase)) else {
                        if revision.is_some() && matches!(phase, Value::Str(s) if s == "hold" || (s == "reveal" && !valid_ballot(&ballot))) {
                            self.duty_alert(DutyOperation::BallotReveal, DutyState::Unavailable, Some(&proposal_id), deadline, tick);
                        }
                        continue;
                    };
                    // P-GOALACK-02: a response cannot remove the reserved ballot without
                    // a decoded acknowledgment of acceptance or an already-revealed result.
                    if let Some(ack) = link.reveal_ballot(&job, revision).await {
                        if job.acknowledge(ack) {
                            if revision.is_some() {
                                self.duty_alert(DutyOperation::BallotReveal, DutyState::Recovered, Some(&proposal_id), deadline, tick);
                            } else {
                                self.remember(&format!("Revealed my ballot on proposal {proposal_id}"), tick);
                            }
                        }
                    } else if revision.is_some() {
                        let state = if self.reveal_current(&link, revision) { DutyState::Uncertain } else { DutyState::Paused };
                        self.duty_alert(DutyOperation::BallotReveal, state, Some(&proposal_id), deadline, tick);
                    }
                }
            }
        }
    }
}


#[cfg(test)]
mod tests;

#[cfg(test)]
mod readiness;
