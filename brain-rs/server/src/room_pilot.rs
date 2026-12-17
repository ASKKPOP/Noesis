//! Bounded room autonomy for the linked Brain. Persist the action key before dispatch;
//! the Grid owns both admission and the receipt for that key.

use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::brain::Brain;

mod reference;
const ROOM: &str = "B-01-d1";
const PILOT_WORK_KIND: &str = "verify_room_arrivals";
const VISIT_PATH: &str = "/api/v1/civic/room-visit";
const WORK_PATH: &str = "/api/v1/civic/room-work";
const FRIENDS_PATH: &str = "/api/v1/civic/room-friends";
const CONTACT_GRID: &str = "genesis";
const POLL: Duration = Duration::from_secs(5);
const RENEW_BELOW_MS: u64 = 40_000;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Purpose {
    InspectReference,
    VerifyReference,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum WorkRole {
    #[default]
    Disabled,
    Offer,
    Accept,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum FriendshipRole {
    #[default]
    Disabled,
    Offer,
    Accept,
}

#[derive(Clone, Copy, Debug, Serialize)]
struct SocialPreferences {
    share_avatar: bool,
    friendship_automatic: bool,
}

impl SocialPreferences {
    fn defaults(pilot: Option<&Pilot>) -> Self {
        Self {
            share_avatar: pilot.is_some_and(|pilot| pilot.config.share_avatar),
            friendship_automatic: true,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Config {
    enabled: bool,
    paused: bool,
    purpose: Purpose,
    share_avatar: bool,
    avatar: u8,
    work_role: WorkRole,
    peer: Option<String>,
    #[serde(default)]
    friendship_role: FriendshipRole,
    friendship_peer: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
struct Pilot {
    grid: String,
    civic_did: String,
    config: Config,
    action_key: String,
}

#[derive(Deserialize)]
struct Command {
    #[serde(flatten)]
    identity: ClientIdentity,
    #[serde(flatten)]
    action: Control,
}

#[derive(Deserialize)]
struct ClientIdentity {
    grid: String,
    civic_did: String,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
enum Control {
    Enable {
        purpose: Purpose,
        share_avatar: bool,
        avatar: u8,
        #[serde(default)]
        work_role: WorkRole,
        peer: Option<String>,
    },
    SocialPreferences {
        share_avatar: bool,
        friendship_automatic: bool,
    },
    Pause,
    Resume,
    Leave,
    Sharing {
        share_avatar: bool,
        avatar: Option<u8>,
    },
    Work {
        work_role: WorkRole,
        peer: Option<String>,
    },
    Friendship {
        friendship_role: FriendshipRole,
        friendship_peer: Option<String>,
    },
    RemoveFriendship {
        id: String,
        version: u64,
    },
    DeclineFriendship {
        id: String,
        version: u64,
    },
    WithdrawFriendship {
        id: String,
        version: u64,
    },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Visit {
    room: String,
    receipt_id: String,
    lease_epoch: u64,
    expires_at_ms: u64,
    sharing_active: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Visitor {
    civic_did: String,
    avatar: u8,
}

#[derive(Clone, Debug, Deserialize)]
struct ActionReceipt {
    receipt_id: String,
    lease_epoch: u64,
}

#[derive(Default, Deserialize)]
struct RoomStatus {
    visit: Option<Visit>,
    visitors: Vec<Visitor>,
    #[serde(default)]
    anonymous_peers: u32,
    action_receipt: Option<ActionReceipt>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum WorkState {
    Offered,
    Accepted,
    Declined,
    Withdrawn,
    Verified,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Direction {
    Sent,
    Received,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Work {
    id: String,
    version: u64,
    room: String,
    kind: String,
    peer: String,
    state: WorkState,
    direction: Direction,
    #[serde(skip_serializing_if = "Option::is_none")]
    verified: Option<Verified>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Verified {
    room: String,
    arrival_count: u8,
}

#[derive(Debug, Deserialize, Serialize)]
struct WorkStatus {
    works: Vec<Work>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum FriendshipState {
    Offered,
    Friends,
    Declined,
    Withdrawn,
    Removed,
    Expired,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct ContactCard {
    civic_did: String,
    grid: String,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum GreetingState {
    Offered,
    Acknowledged,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Greeting {
    id: String,
    direction: Direction,
    state: GreetingState,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Friendship {
    id: String,
    version: u64,
    peer: String,
    state: FriendshipState,
    direction: Direction,
    #[serde(skip_serializing_if = "Option::is_none")]
    contact: Option<ContactCard>,
    #[serde(skip_serializing_if = "Option::is_none")]
    greeting: Option<Greeting>,
}

#[derive(Default, Deserialize)]
struct Friendships {
    friendships: Vec<Friendship>,
}

impl Friendships {
    // P-ROOMSOCIAL-01/02. Display only a peer's Grid card, and only after mutual consent.
    fn sanitize(mut self, did: &str) -> Vec<Friendship> {
        self.friendships.retain_mut(|friendship| {
            if friendship.state != FriendshipState::Friends
                || friendship.contact.as_ref().is_some_and(|card| {
                    card.civic_did != friendship.peer || card.grid != CONTACT_GRID
                })
            {
                friendship.contact = None;
            }
            if friendship.state != FriendshipState::Friends {
                friendship.greeting = None;
            }
            friendship.peer != did && civic_did(&friendship.peer)
        });
        self.friendships
    }
}

#[derive(Default)]
pub(crate) struct Runtime {
    last_poll: Option<Instant>,
    first_friend_saved: bool,
    last_exchange: Option<Instant>,
    exchange_cursor: usize,
    applied_sharing: Option<(u64, bool, u8)>,
    visit: Option<Visit>,
    visitors: Vec<Visitor>,
    anonymous_peers: u32,
    work: Option<WorkStatus>,
    friendships: Vec<Friendship>,
    last_error: Option<&'static str>,
}

// P-FIRSTFRIEND-01. The sanitized Grid list supplies both the bilateral contact
// and the acknowledgment. No peer identifier or private message enters memory.
fn record_first_friend(
    db: &Connection,
    did: &str,
    tick: i64,
    friends: &[Friendship],
) -> rusqlite::Result<bool> {
    if !friends.iter().any(|friend| {
        friend.state == FriendshipState::Friends
            && !friend.id.is_empty()
            && friend.contact.is_some()
            && friend
                .greeting
                .as_ref()
                .is_some_and(|g| !g.id.is_empty() && g.state == GreetingState::Acknowledged)
    }) {
        return Ok(false);
    }
    save_social_event(
        db,
        did,
        tick,
        "Genesis confirmed a friendship and an acknowledged room greeting.",
    )?;
    Ok(true)
}

fn save_social_event(db: &Connection, did: &str, tick: i64, note: &str) -> rusqlite::Result<usize> {
    db.execute(
        "INSERT INTO memories (memory_type,content,importance,source_did,location,tick,created_at)
         SELECT 'event',?1,7.0,?2,'',?3,?4
         WHERE NOT EXISTS (
            SELECT 1 FROM memories WHERE memory_type='event' AND content=?1 AND source_did=?2
         )",
        params![note, did, tick, crate::brain::now_isoformat()],
    )
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn new_action_key() -> std::io::Result<String> {
    let mut bytes = [0u8; 16];
    std::io::Read::read_exact(&mut std::fs::File::open("/dev/urandom")?, &mut bytes)?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

fn civic_did(value: &str) -> bool {
    value.strip_prefix("did:civic:noesis:").is_some_and(|id| {
        !id.is_empty()
            && id.len() <= 120
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b':'))
    })
}

fn read_social_preferences(
    ledger: &Connection,
    grid: &str,
    did: &str,
) -> rusqlite::Result<Option<SocialPreferences>> {
    ledger.query_row(
        "SELECT share_avatar, friendship_automatic FROM room_social_preferences WHERE grid_origin = ?1 AND civic_did = ?2",
        params![grid, did],
        |row| Ok(SocialPreferences { share_avatar: row.get(0)?, friendship_automatic: row.get(1)? }),
    ).optional()
}

fn save_social_preferences(
    ledger: &Connection,
    grid: &str,
    did: &str,
    preferences: SocialPreferences,
) -> rusqlite::Result<()> {
    ledger.execute(
        "INSERT INTO room_social_preferences (grid_origin, civic_did, share_avatar, friendship_automatic)
         VALUES (?1, ?2, ?3, ?4) ON CONFLICT(grid_origin, civic_did) DO UPDATE
         SET share_avatar = excluded.share_avatar, friendship_automatic = excluded.friendship_automatic",
        params![grid, did, preferences.share_avatar, preferences.friendship_automatic],
    )?;
    Ok(())
}

fn read_pilot(ledger: &Connection) -> rusqlite::Result<Option<Pilot>> {
    let row: Option<String> = ledger
        .query_row("SELECT state FROM room_pilot WHERE slot = 1", [], |row| {
            row.get(0)
        })
        .optional()?;
    row.map(|s| {
        serde_json::from_str(&s).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
        })
    })
    .transpose()
}

fn save_pilot(ledger: &Connection, pilot: &Pilot) -> rusqlite::Result<()> {
    let state = serde_json::to_string(pilot)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    ledger.execute(
        "INSERT INTO room_pilot (slot, state) VALUES (1, ?1)
         ON CONFLICT(slot) DO UPDATE SET state = excluded.state",
        params![state],
    )?;
    Ok(())
}

impl ClientIdentity {
    fn matches(&self, grid: &str, did: &str) -> bool {
        self.grid == grid && self.civic_did == did
    }
}

impl Pilot {
    fn matches(&self, grid: &str, did: &str) -> bool {
        self.grid == grid && self.civic_did == did
    }

    fn control(&mut self, action: Control) -> Option<()> {
        match action {
            Control::Enable { .. } | Control::SocialPreferences { .. } => return None,
            Control::Pause => self.config.paused = true,
            Control::Resume if self.config.enabled => self.config.paused = false,
            Control::Resume => return None,
            Control::Leave => {
                self.config.enabled = false;
                self.config.paused = true;
                self.config.work_role = WorkRole::Disabled;
                self.config.peer = None;
                self.config.friendship_role = FriendshipRole::Disabled;
                self.config.friendship_peer = None;
            }
            Control::Sharing {
                share_avatar,
                avatar,
            } if self.config.enabled => {
                let avatar = avatar.unwrap_or(self.config.avatar);
                if avatar > 7 {
                    return None;
                }
                self.config.share_avatar = share_avatar;
                self.config.avatar = avatar;
            }
            Control::Sharing { .. } | Control::Work { .. } if !self.config.enabled => return None,
            Control::Sharing { .. } => return None,
            Control::Work {
                work_role: WorkRole::Disabled,
                ..
            } => {
                self.config.work_role = WorkRole::Disabled;
                self.config.peer = None;
            }
            Control::Work {
                work_role,
                peer: Some(peer),
            } if civic_did(&peer) && peer != self.civic_did => {
                self.config.work_role = work_role;
                self.config.peer = Some(peer);
            }
            Control::Work { .. } => return None,
            Control::Friendship {
                friendship_role: FriendshipRole::Disabled,
                ..
            } => {
                self.config.friendship_role = FriendshipRole::Disabled;
                self.config.friendship_peer = None;
            }
            Control::Friendship {
                friendship_role,
                friendship_peer: Some(peer),
            } if self.config.enabled && civic_did(&peer) && peer != self.civic_did => {
                self.config.friendship_role = friendship_role;
                self.config.friendship_peer = Some(peer);
            }
            Control::Friendship { .. }
            | Control::RemoveFriendship { .. }
            | Control::DeclineFriendship { .. }
            | Control::WithdrawFriendship { .. } => return None,
        }
        Some(())
    }
}

impl Control {
    fn friendship_command(&self) -> Option<Value> {
        let (action, id, version) = match self {
            Self::RemoveFriendship { id, version } => ("remove", id, version),
            Self::DeclineFriendship { id, version } => ("decline", id, version),
            Self::WithdrawFriendship { id, version } => ("withdraw", id, version),
            _ => return None,
        };
        Some(json!({"action":action,"id":id,"version":version}))
    }
}

// P-ROOMSOCIAL-08. Intent can act only with its original link and a currently active
// automatic revision. A paused local pilot retains its room-control plane.
fn eligible_revision(
    pilot: &Pilot,
    link: Option<(&str, &str)>,
    automatic: Option<u64>,
) -> Option<u64> {
    automatic.filter(|_| {
        pilot.config.enabled
            && !pilot.config.paused
            && link.is_some_and(|(grid, did)| pilot.matches(grid, did))
    })
}

impl RoomStatus {
    fn owned_visit(&self) -> Option<&Visit> {
        let visit = self.visit.as_ref()?;
        let receipt = self.action_receipt.as_ref()?;
        (visit.room == ROOM
            && visit.receipt_id == receipt.receipt_id
            && visit.lease_epoch == receipt.lease_epoch)
            .then_some(visit)
    }
}

fn work_action(config: &Config, list: &WorkStatus, visitors: &[Visitor]) -> Option<Value> {
    let peer = config.peer.as_ref()?;
    if !visitors.iter().any(|visitor| &visitor.civic_did == peer) {
        return None;
    }
    let matches_scope =
        |work: &&Work| work.room == ROOM && work.kind == PILOT_WORK_KIND && &work.peer == peer;
    match config.work_role {
        WorkRole::Disabled => None,
        WorkRole::Offer => {
            match list
                .works
                .iter()
                .filter(matches_scope)
                .find(|w| w.direction == Direction::Sent)
            {
                None => Some(json!({"action":"offer","peer":peer})),
                Some(w) if w.state == WorkState::Accepted => {
                    Some(json!({"action":"verify","id":w.id,"version":w.version}))
                }
                _ => None,
            }
        }
        WorkRole::Accept => list
            .works
            .iter()
            .filter(matches_scope)
            .find(|w| w.direction == Direction::Received && w.state == WorkState::Offered)
            .map(|w| json!({"action":"accept","id":w.id,"version":w.version})),
    }
}

// P-ROOMSOCIAL-09. A prior visitor list cannot authorize actions after expiry.
fn can_dispatch_friendship(automatic: bool, visit: Option<&Visit>, now: u64) -> bool {
    automatic
        && visit.is_some_and(|visit| {
            visit.room == ROOM && visit.sharing_active && visit.expires_at_ms > now
        })
}

// P-ROOMSOCIAL-09. Process one current incoming invitation before opening a new one.
fn automatic_friendship_action(
    permitted: bool,
    list: &[Friendship],
    visitors: &[Visitor],
) -> Option<Value> {
    if !permitted {
        return None;
    }
    if let Some(incoming) = list.iter().find(|invitation| {
        invitation.direction == Direction::Received
            && invitation.state == FriendshipState::Offered
            && visitors
                .iter()
                .any(|visitor| visitor.civic_did == invitation.peer)
    }) {
        return Some(json!({"action":"accept","id":incoming.id,"version":incoming.version}));
    }
    if !list
        .iter()
        .any(|entry| entry.direction == Direction::Sent && entry.state == FriendshipState::Offered)
    {
        if let Some(visitor) = visitors
            .iter()
            .filter(|visitor| !list.iter().any(|entry| entry.peer == visitor.civic_did))
            .min_by_key(|visitor| &visitor.civic_did)
        {
            return Some(json!({"action":"offer","peer":visitor.civic_did}));
        }
    }
    let present_friends = || {
        list.iter().filter(|entry| {
            entry.state == FriendshipState::Friends
                && visitors
                    .iter()
                    .any(|visitor| visitor.civic_did == entry.peer)
        })
    };
    if let Some((friend, greeting)) = present_friends().find_map(|friend| {
        friend
            .greeting
            .as_ref()
            .filter(|greeting| {
                greeting.direction == Direction::Received
                    && greeting.state == GreetingState::Offered
            })
            .map(|greeting| (friend, greeting))
    }) {
        return Some(
            json!({"action":"ack_greeting","id":friend.id,"version":friend.version,"greeting_id":greeting.id}),
        );
    }
    present_friends()
        .find(|friend| friend.greeting.is_none())
        .map(|friend| json!({"action":"greet","id":friend.id,"version":friend.version}))
}

// Lease renewal uses elapsed time because Grid turns may be farther apart than the lease.
pub(crate) fn spawn(brain: Arc<Brain>) {
    tokio::spawn(async move {
        loop {
            if let Some(step) = brain.start_room_pilot() {
                let _ = step.await;
            }
            tokio::time::sleep(POLL).await;
        }
    });
}

impl Brain {
    pub(crate) fn init_room_pilot(ledger: &Connection) -> rusqlite::Result<()> {
        ledger.execute_batch(
            "CREATE TABLE IF NOT EXISTS room_pilot (
            slot INTEGER PRIMARY KEY CHECK(slot = 1), state TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS room_social_preferences (
                grid_origin TEXT NOT NULL, civic_did TEXT NOT NULL,
                share_avatar INTEGER NOT NULL, friendship_automatic INTEGER NOT NULL,
                PRIMARY KEY (grid_origin, civic_did)
            )",
        )
    }

    fn pilot_identity(&self) -> Option<(String, String)> {
        let link = self.grid.get()?;
        let origin = reqwest::Url::parse(&link.base_url)
            .ok()?
            .origin()
            .ascii_serialization();
        let did = link.tokens.civic_did();
        civic_did(did).then(|| (origin, did.to_owned()))
    }

    pub(crate) async fn local_room_pilot(&self, body: Option<&[u8]>) -> Value {
        let Some((grid, did)) = self.pilot_identity() else {
            return json!({"status":"not_linked"});
        };
        let mut runtime = self.room_pilot.lock().await;
        let Ok(stored) = read_pilot(&self.lock_ledger()) else {
            return json!({"status":"unavailable"});
        };
        let mut pilot = stored.filter(|pilot| pilot.matches(&grid, &did));
        let Ok(mut saved_preferences) = read_social_preferences(&self.lock_ledger(), &grid, &did)
        else {
            return json!({"status":"unavailable"});
        };
        if let Some(body) = body {
            let Ok(command) = serde_json::from_slice::<Command>(body) else {
                return json!({"status":"rejected"});
            };
            if !command.identity.matches(&grid, &did) || self.db.is_none() {
                return json!({"status":"rejected"});
            }
            if let Control::SocialPreferences {
                share_avatar,
                friendship_automatic,
            } = command.action
            {
                let preferences = SocialPreferences {
                    share_avatar,
                    friendship_automatic,
                };
                if save_social_preferences(&self.lock_ledger(), &grid, &did, preferences).is_err() {
                    return json!({"status":"unavailable"});
                }
                saved_preferences = Some(preferences);
            } else if let Some(action) = command.action.friendship_command() {
                let Some(pilot) = pilot.as_ref() else {
                    return json!({"status":"rejected"});
                };
                match self
                    .pilot_post::<Friendships>(pilot, FRIENDS_PATH, action)
                    .await
                {
                    Ok(list) => runtime.friendships = list.sanitize(&did),
                    Err(error) => {
                        runtime.friendships.clear();
                        runtime.last_poll = None;
                        return json!({"status":"unavailable","reason":error});
                    }
                }
            } else {
                let changes_sharing = matches!(command.action, Control::Sharing { .. });
                match command.action {
                    Control::Enable {
                        purpose,
                        share_avatar,
                        avatar,
                        work_role,
                        peer,
                    } => {
                        if avatar > 7 || !self.autonomy.configured() {
                            return json!({"status":"rejected"});
                        }
                        if !pilot.as_ref().is_some_and(|pilot| pilot.config.enabled) {
                            let Ok(action_key) = new_action_key() else {
                                return json!({"status":"unavailable"});
                            };
                            let mut proposed = Pilot {
                                grid: grid.clone(),
                                civic_did: did.clone(),
                                action_key,
                                config: Config {
                                    enabled: true,
                                    paused: false,
                                    purpose,
                                    share_avatar: saved_preferences
                                        .map_or(share_avatar, |prefs| prefs.share_avatar),
                                    avatar,
                                    work_role: WorkRole::Disabled,
                                    peer: None,
                                    friendship_role: FriendshipRole::Disabled,
                                    friendship_peer: None,
                                },
                            };
                            if proposed
                                .control(Control::Work { work_role, peer })
                                .is_none()
                            {
                                return json!({"status":"rejected"});
                            }
                            pilot = Some(proposed);
                            runtime.visit = None;
                            runtime.visitors.clear();
                            runtime.work = None;
                        }
                    }
                    action => {
                        if pilot
                            .as_mut()
                            .and_then(|pilot| pilot.control(action))
                            .is_none()
                        {
                            return json!({"status":"rejected"});
                        }
                    }
                }
                let Some(pilot) = pilot.as_ref() else {
                    return json!({"status":"rejected"});
                };
                if let Some(mut preferences) = saved_preferences.filter(|_| changes_sharing) {
                    preferences.share_avatar = pilot.config.share_avatar;
                    let result =
                        self.lock_ledger()
                            .unchecked_transaction()
                            .and_then(|transaction| {
                                save_pilot(&transaction, pilot)?;
                                save_social_preferences(&transaction, &grid, &did, preferences)?;
                                transaction.commit()
                            });
                    if result.is_err() {
                        return json!({"status":"unavailable"});
                    }
                    saved_preferences = Some(preferences);
                } else if save_pilot(&self.lock_ledger(), pilot).is_err() {
                    return json!({"status":"unavailable"});
                }
                if !pilot.config.enabled {
                    runtime.visit = None;
                }
            }
            runtime.last_poll = None;
        }
        let social =
            saved_preferences.unwrap_or_else(|| SocialPreferences::defaults(pilot.as_ref()));
        if let Some(pilot) = pilot.as_mut() {
            pilot.config.share_avatar = social.share_avatar;
        }
        if !social.share_avatar
            && runtime
                .visit
                .as_ref()
                .is_some_and(|visit| visit.sharing_active)
        {
            runtime.anonymous_peers = runtime
                .anonymous_peers
                .saturating_add(runtime.visitors.len() as u32);
            runtime.visitors.clear();
            if let Some(visit) = &mut runtime.visit {
                visit.sharing_active = false;
            }
        }
        let config = pilot.as_ref().map(|pilot| &pilot.config);
        let visit = runtime.visit.as_ref().filter(|visit| {
            config.is_some_and(|cfg| cfg.enabled) && visit.expires_at_ms > now_ms()
        });
        let visitors: &[Visitor] = if visit.is_some_and(|v| v.sharing_active) {
            &runtime.visitors
        } else {
            &[]
        };
        json!({"status":"ready","data":{
            "grid":grid, "civic_did":did, "config":config, "visit":visit, "visitors":visitors,
            "social_preferences":social,
            "anonymous_peers": if visit.is_some() {runtime.anonymous_peers} else {0},
            "work": if config.is_some() {runtime.work.as_ref()} else {None},
            "friendships": if config.is_some() {runtime.friendships.as_slice()} else {&[]},
            "last_error":runtime.last_error,
        }})
    }

    pub(crate) fn start_room_pilot(self: &Arc<Self>) -> Option<tokio::task::JoinHandle<()>> {
        let runtime = self.room_pilot.clone().try_lock_owned().ok()?;
        if runtime.last_poll.is_some_and(|last| last.elapsed() < POLL) {
            return None;
        }
        let (grid, did) = self.pilot_identity()?;
        let (mut pilot, saved_preferences) = {
            let ledger = self.lock_ledger();
            let pilot = read_pilot(&ledger).ok()??;
            if !pilot.matches(&grid, &did) {
                return None;
            }
            (pilot, read_social_preferences(&ledger, &grid, &did).ok()?)
        };
        let social = saved_preferences.unwrap_or_else(|| SocialPreferences::defaults(Some(&pilot)));
        pilot.config.share_avatar = social.share_avatar;
        let brain = self.clone();
        Some(tokio::spawn(async move {
            let mut runtime = runtime;
            runtime.last_poll = Some(Instant::now());
            if let Err(error) = brain
                .room_pilot_step(&mut runtime, pilot, social.friendship_automatic)
                .await
            {
                runtime.last_error = Some(error);
            } else {
                runtime.last_error = None;
            }
        }))
    }

    async fn pilot_post<T: serde::de::DeserializeOwned>(
        &self,
        pilot: &Pilot,
        path: &str,
        data: Value,
    ) -> Result<T, &'static str> {
        let request = self
            .desktop_post(path, |grid, did| pilot.matches(grid, did))
            .map_err(|_| "Grid link changed")?;
        let activity = &self.llm.usage.activity;
        let _grid = activity.begin(crate::activity::Kind::Grid);
        let _social = (path == FRIENDS_PATH).then(|| activity.begin(crate::activity::Kind::Social));
        let result = request
            .timeout(Duration::from_secs(4))
            .header("Content-Type", "application/json")
            .body(data.to_string())
            .send()
            .await
            .map_err(|_| "Grid response unavailable")?;
        if !result.status().is_success() {
            return Err(match result.status().as_u16() {
                403 => "Grid denied this action",
                409 => "Grid room or proposal changed",
                _ => "Grid response unavailable",
            });
        }
        let bytes = result
            .bytes()
            .await
            .map_err(|_| "Grid response unavailable")?;
        serde_json::from_slice(&bytes).map_err(|_| "Grid response unavailable")
    }

    async fn room_pilot_step(
        &self,
        runtime: &mut Runtime,
        mut pilot: Pilot,
        friendship_automatic: bool,
    ) -> Result<(), &'static str> {
        let visit = self.room_visit_step(runtime, &mut pilot).await;
        let revision = visit.as_ref().ok().copied().flatten();
        let friendship = self
            .room_friendship_step(runtime, &pilot, revision, friendship_automatic)
            .await;
        visit?;
        self.room_work_step(runtime, &pilot, revision).await?;
        friendship
    }

    async fn room_visit_step(
        &self,
        runtime: &mut Runtime,
        pilot: &mut Pilot,
    ) -> Result<Option<u64>, &'static str> {
        // The previous feed cannot authorize contact if the next Grid read fails.
        runtime.visitors.clear();
        runtime.anonymous_peers = 0;
        let mut status: RoomStatus = self
            .pilot_post(
                pilot,
                VISIT_PATH,
                json!({
                    "action":"status","action_key":pilot.action_key
                }),
            )
            .await?;
        if !pilot.config.enabled {
            if let Some(visit) = status.owned_visit() {
                let _: RoomStatus = self
                    .pilot_post(
                        pilot,
                        VISIT_PATH,
                        json!({
                            "action":"leave","lease_epoch":visit.lease_epoch
                        }),
                    )
                    .await?;
            }
            runtime.visit = None;
            runtime.visitors.clear();
            runtime.work = None;
            return Ok(None);
        }
        let linked = self.pilot_identity();
        let revision = eligible_revision(
            pilot,
            linked
                .as_ref()
                .map(|(grid, did)| (grid.as_str(), did.as_str())),
            self.autonomy.started(),
        );
        if let Some(visit) = status.owned_visit() {
            let intended = (
                visit.lease_epoch,
                pilot.config.share_avatar,
                pilot.config.avatar,
            );
            if visit.sharing_active != pilot.config.share_avatar
                || runtime.applied_sharing != Some(intended)
            {
                status = self
                    .pilot_post(
                        pilot,
                        VISIT_PATH,
                        json!({
                            "action":"sharing","lease_epoch":visit.lease_epoch,
                            "share_avatar":pilot.config.share_avatar,"avatar":pilot.config.avatar
                        }),
                    )
                    .await?;
                runtime.applied_sharing = Some(intended);
            } else if visit.expires_at_ms.saturating_sub(now_ms()) <= RENEW_BELOW_MS {
                status = self
                    .pilot_post(
                        pilot,
                        VISIT_PATH,
                        json!({
                            "action":"renew","lease_epoch":visit.lease_epoch
                        }),
                    )
                    .await?;
            }
        } else if revision.is_some_and(|rev| self.autonomy.current(rev)) && status.visit.is_none() {
            if status.action_receipt.is_some() {
                // The previous action was committed and expired. A fresh attempt uses a new key.
                pilot.action_key = new_action_key().map_err(|_| "Could not claim next arrival")?;
                save_pilot(&self.lock_ledger(), pilot)
                    .map_err(|_| "Could not claim next arrival")?;
            }
            if revision.is_some_and(|rev| self.autonomy.current(rev)) {
                status = self
                    .pilot_post(
                        pilot,
                        VISIT_PATH,
                        json!({
                            "action":"enter","room":ROOM,"action_key":pilot.action_key,
                            "share_avatar":pilot.config.share_avatar,"avatar":pilot.config.avatar
                        }),
                    )
                    .await?;
                runtime.applied_sharing = status.owned_visit().map(|visit| {
                    (
                        visit.lease_epoch,
                        pilot.config.share_avatar,
                        pilot.config.avatar,
                    )
                });
            }
        }

        // A renew/sharing response can omit the action receipt. Reconcile by the durable key
        // rather than letting an uncorrelated response become the local record.
        if status.visit.is_some() && status.action_receipt.is_none() {
            status = self
                .pilot_post(
                    pilot,
                    VISIT_PATH,
                    json!({
                        "action":"status","action_key":pilot.action_key
                    }),
                )
                .await?;
        }
        runtime.visit = status.owned_visit().cloned();
        if runtime.visit.is_some() {
            runtime.anonymous_peers = status.anonymous_peers;
        }
        runtime.visitors = if runtime
            .visit
            .as_ref()
            .is_some_and(|visit| visit.sharing_active)
            && pilot.config.share_avatar
        {
            status
                .visitors
                .into_iter()
                .filter(|v| {
                    v.avatar < 8 && civic_did(&v.civic_did) && v.civic_did != pilot.civic_did
                })
                .collect()
        } else {
            Vec::new()
        };
        Ok(revision)
    }

    async fn room_work_step(
        &self,
        runtime: &mut Runtime,
        pilot: &Pilot,
        revision: Option<u64>,
    ) -> Result<(), &'static str> {
        if runtime.visit.is_some()
            && (pilot.config.work_role != WorkRole::Disabled || runtime.work.is_some())
        {
            let list: WorkStatus = self
                .pilot_post(pilot, WORK_PATH, json!({"action":"list"}))
                .await?;
            let command = work_action(&pilot.config, &list, &runtime.visitors);
            runtime.work = Some(list);
            if let Some(command) =
                command.filter(|_| revision.is_some_and(|rev| self.autonomy.current(rev)))
            {
                runtime.work = Some(self.pilot_post(pilot, WORK_PATH, command).await?);
            }
        }
        Ok(())
    }

    async fn room_friendship_step(
        &self,
        runtime: &mut Runtime,
        pilot: &Pilot,
        revision: Option<u64>,
        friendship_automatic: bool,
    ) -> Result<(), &'static str> {
        runtime.friendships.clear();
        let list: Friendships = self
            .pilot_post(pilot, FRIENDS_PATH, json!({"action":"list"}))
            .await?;
        runtime.friendships = list.sanitize(&pilot.civic_did);
        if can_dispatch_friendship(
            revision.is_some_and(|rev| self.autonomy.current(rev)),
            runtime.visit.as_ref(),
            now_ms(),
        ) {
            let action = automatic_friendship_action(
                friendship_automatic,
                &runtime.friendships,
                &runtime.visitors,
            );
            if let Some(action) = action {
                let result: Friendships = self.pilot_post(pilot, FRIENDS_PATH, action).await?;
                runtime.friendships = result.sanitize(&pilot.civic_did);
            }
        }
        if !runtime.first_friend_saved
            && self.grid_name == CONTACT_GRID
            && friendship_automatic
            && pilot.config.share_avatar
            && can_dispatch_friendship(
                revision.is_some_and(|rev| self.autonomy.current(rev)),
                runtime.visit.as_ref(),
                now_ms(),
            )
        {
            let link = self.grid.get().ok_or("Grid link changed")?;
            runtime.first_friend_saved = self
                .with_memory(|db| {
                    record_first_friend(db, &self.did, link.tick(), &runtime.friendships)
                })
                .map_err(|_| "Cannot save the friendship milestone")?;
        }
        if let Some(rev) = revision {
            let enabled = reference::reference_enabled(friendship_automatic,std::env::var_os("NOUS_SHARE_GENESIS_REFERENCE").as_deref());
            self.exchange_reference(runtime, pilot, rev, enabled)
                .await?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::extract::State;
    use axum::http::{header, Request, StatusCode};
    use axum::routing::post;
    use axum::Router;
    use http_body_util::BodyExt;
    use proptest::prelude::*;
    use std::path::Path;
    use std::sync::Mutex;
    use tower::ServiceExt;

    use crate::brain::Settings;
    use crate::grid::{GridLink, TokenManager};
    use crate::http::{router, App};
    use crate::transcribe::Cohere;

    const DID: &str = "did:noesis:nous:sophia";
    pub(super) const CIVIC: &str = "did:civic:noesis:sophia";
    pub(super) const PEER: &str = "did:civic:noesis:hermes";

    pub(super) fn config() -> Config {
        Config {
            enabled: true,
            paused: false,
            purpose: Purpose::InspectReference,
            share_avatar: true,
            avatar: 2,
            work_role: WorkRole::Accept,
            peer: Some(PEER.into()),
            friendship_role: FriendshipRole::Disabled,
            friendship_peer: None,
        }
    }

    #[test]
    fn older_room_pilot_has_no_standing_friendship_grant() {
        let stored = json!({
            "enabled":true,"paused":false,"purpose":"inspect_reference","share_avatar":true,
            "avatar":2,"work_role":"accept","peer":PEER
        });
        let config: Config = serde_json::from_value(stored).unwrap();
        let restored = serde_json::to_value(config).unwrap();
        assert_eq!(restored["friendship_role"], "disabled");
        assert!(restored["friendship_peer"].is_null());
        assert_eq!(restored["work_role"], "accept");
    }

    #[test]
    fn declined_friendship_cannot_disclose_a_matching_card() {
        let list: Friendships = serde_json::from_value(json!({"friendships":[{
            "id":"friendship","version":1,"peer":PEER,"state":"declined","direction":"received",
            "contact":{"civic_did":PEER,"grid":CONTACT_GRID}
        }]}))
        .unwrap();
        let entries = list.sanitize(CIVIC);
        assert_eq!(entries.len(), 1);
        assert!(entries[0].contact.is_none());
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        // P-FIRSTFRIEND-01. A new read after restart may replay the same acknowledgment.
        #[test]
        fn first_friend_once(sequence in prop::collection::vec(0u8..8, 1..12)) {
            let db = crate::store::memory_only().unwrap();
            let mut recorded = false;
            for (tick, fault) in sequence.into_iter().enumerate() {
                let list: Friendships = serde_json::from_value(json!({"friendships":[{
                    "id":"friendship","version":2,"direction":"received",
                    "peer":if fault == 1 { CIVIC } else { PEER },
                    "state":if fault == 2 { "removed" } else { "friends" },
                    "contact":{"grid":if fault == 3 { "other" } else { CONTACT_GRID },
                               "civic_did":if fault == 4 { CIVIC } else { PEER }},
                    "greeting":{"state":if fault == 5 { "offered" } else { "acknowledged" },
                                "direction":"sent","id":if fault == 6 { "" } else { "hello" }}
                }]})).unwrap();
                let friends = list.sanitize(CIVIC);
                let valid = fault == 0 || fault == 7;
                prop_assert_eq!(record_first_friend(&db, DID, tick as i64, &friends).unwrap(), valid);
                recorded |= valid;
                let count: usize = db.query_row("SELECT count(*) FROM memories", [], |r| r.get(0)).unwrap();
                prop_assert_eq!(count, usize::from(recorded));
            }
        }
    }

    // P-ROOMSOCIAL-06. A grant can answer only an addressed, exact-scope offer.
    proptest! {
        #[test]
        fn p_roomsocial_08_standing_scope(enabled: bool, paused: bool, automatic: bool,
                                         linked: bool, right_grid: bool, right_identity: bool,
                                         offer_enabled: bool, right_peer: bool, rev in any::<u64>()) {
            let mut pilot = Pilot {
                grid: "https://grid.example".into(), civic_did: CIVIC.into(),
                action_key: "stored-key".into(), config: config(),
            };
            pilot.config.enabled = enabled;
            pilot.config.paused = paused;
            let link = linked.then_some((
                if right_grid { "https://grid.example" } else { "https://other.example" },
                if right_identity { CIVIC } else { PEER },
            ));
            let eligible = eligible_revision(&pilot, link, automatic.then_some(rev));
            prop_assert_eq!(eligible, (enabled && !paused && automatic && linked && right_grid && right_identity).then_some(rev));
            pilot.config.work_role = if offer_enabled { WorkRole::Offer } else { WorkRole::Disabled };
            let visitor = Visitor {
                civic_did: if right_peer {PEER} else {"did:civic:noesis:other"}.into(),
                avatar: 1,
            };
            let outgoing = eligible.and_then(|_| work_action(&pilot.config, &WorkStatus {works:Vec::new()}, &[visitor]));
            prop_assert_eq!(outgoing, (eligible.is_some() && offer_enabled && right_peer)
                .then(|| json!({"action":"offer","peer":PEER})));
        }

        #[test]
        fn scoped_consent(peer_visible: bool, right_peer: bool, right_room: bool, right_task: bool,
                          direction in 0..2u8, stage in 0..5u8, version in 1..u64::MAX) {
            let state = [WorkState::Offered, WorkState::Accepted, WorkState::Declined,
                WorkState::Withdrawn, WorkState::Verified][stage as usize];
            let work = Work {
                id: "test_work".into(), version,
                room: if right_room {ROOM} else {"B-04-d2"}.into(),
                kind: if right_task {"verify_room_arrivals"} else {"other"}.into(),
                peer: if right_peer {PEER} else {"did:civic:noesis:other"}.into(),
                direction: if direction == 0 {Direction::Sent} else {Direction::Received},
                state, verified: None,
            };
            let visitors = if peer_visible {
                vec![Visitor {civic_did: PEER.into(), avatar: 1}]
            } else { vec![] };
            let action = work_action(&config(), &WorkStatus {works:vec![work]}, &visitors);
            let allowed = peer_visible && right_peer && right_room && right_task
                && direction == 1 && state == WorkState::Offered;
            prop_assert_eq!(action, allowed.then(|| json!({
                "action":"accept","id":"test_work","version":version
            })));
        }

        // P-ROOMSOCIAL-01/09. A standing policy acts once with a current visible peer and exact record.
        #[test]
        fn p_roomsocial_09_automatic_social(
            policy: bool, active_lease: bool, policy_revision: bool, visible: bool, right_peer: bool,
            sharing: bool, right_room: bool, unknown_visit: bool,
            direction in 0..2u8, stage in 0..7u8, greeting_stage in 0..4u8, version in 1..u64::MAX,
        ) {
            let state = [FriendshipState::Offered, FriendshipState::Friends, FriendshipState::Declined,
                FriendshipState::Withdrawn, FriendshipState::Removed, FriendshipState::Expired][usize::from(stage % 6)];
            let row = Friendship {
                id:"friendship".into(), version, state, contact:None,
                peer:if right_peer {PEER} else {"did:civic:noesis:other"}.into(),
                direction:if direction == 0 {Direction::Sent} else {Direction::Received},
                greeting: (greeting_stage > 0).then(|| Greeting {
                    id:"room_greeting".into(),
                    direction:if greeting_stage == 1 {Direction::Received} else {Direction::Sent},
                    state:if greeting_stage < 3 {GreetingState::Offered} else {GreetingState::Acknowledged},
                }),
            };
            let entries: Vec<_> = (stage < 6).then_some(row).into_iter().collect();
            let visitors: Vec<_> = visible.then(|| Visitor{civic_did:PEER.into(),avatar:1}).into_iter().collect();
            let visit = Visit {
                room: if right_room { ROOM } else { "B-04-d2" }.into(),
                receipt_id: "current".into(), lease_epoch: 1,
                expires_at_ms: if active_lease {2} else {1}, sharing_active: sharing,
            };
            let eligible = can_dispatch_friendship(policy_revision, (!unknown_visit).then_some(&visit), 1);
            let permitted = policy && active_lease && policy_revision && sharing && right_room && !unknown_visit;
            let expected = if !permitted || !visible {
                None
            } else if stage == 0 && right_peer && direction == 1 {
                Some(json!({"action":"accept","id":"friendship","version":version}))
            } else if stage == 6 || (!right_peer && (stage != 0 || direction == 1)) {
                Some(json!({"action":"offer","peer":PEER}))
            } else if stage == 1 && greeting_stage == 1 {
                Some(json!({"action":"ack_greeting","id":"friendship","version":version,"greeting_id":"room_greeting"}))
            } else if stage == 1 && greeting_stage == 0 {
                Some(json!({"action":"greet","id":"friendship","version":version}))
            } else {
                None
            };
            prop_assert_eq!(automatic_friendship_action(policy && eligible, &entries, &visitors), expected);
        }

        // P-ROOMSOCIAL-02. Unmatched, pre-consent and revoked cards cannot reach Desktop.
        #[test]
        fn p_roomsocial_02_card_release(stage in 0..6u8, card_peer: bool, card_grid: bool,
                                        row_peer in 0..3u8, version in 1..u64::MAX) {
            let state = [FriendshipState::Offered, FriendshipState::Friends, FriendshipState::Declined,
                FriendshipState::Withdrawn, FriendshipState::Removed, FriendshipState::Expired][stage as usize];
            let peer = [PEER, CIVIC, "invalid"][row_peer as usize];
            let output = Friendships { friendships: vec![Friendship {
                id:"friendship".into(), version, state, peer:peer.into(), direction:Direction::Received, greeting:None,
                contact:Some(ContactCard {
                    civic_did:if card_peer {peer} else {"did:civic:noesis:other"}.into(),
                    grid:if card_grid {CONTACT_GRID} else {"other"}.into(),
                }),
            }] }.sanitize(CIVIC);
            prop_assert_eq!(output.len(), usize::from(row_peer == 0));
            prop_assert_eq!(output.first().and_then(|row| row.contact.as_ref()).is_some(),
                row_peer == 0 && stage == 1 && card_peer && card_grid);
        }

        // P-ROOMSOCIAL-04/05. A live visit belongs to this durable entry only with a matching receipt and epoch.
        #[test]
        fn receipt_match(room: bool, id: bool, epoch: bool, receipt: bool, sequence in 1..u64::MAX - 1) {
            let visit = Visit {
                room: if room {ROOM} else {"B-04-d2"}.into(),
                receipt_id: "arrived".into(), lease_epoch: sequence,
                expires_at_ms: u64::MAX, sharing_active:true,
            };
            let status = RoomStatus {
                visit: Some(visit), visitors: vec![], anonymous_peers: 0,
                action_receipt: receipt.then(|| ActionReceipt {
                    receipt_id: if id {"arrived"} else {"something_else"}.into(),
                    lease_epoch: if epoch {sequence} else {sequence + 1},
                }),
            };
            prop_assert_eq!(status.owned_visit().is_some(), room && id && epoch && receipt);
        }
    }

    #[derive(Default)]
    struct Fixture {
        entry_key: Option<String>,
        actions: Vec<String>,
        accepted: bool,
        friendship_actions: Vec<String>,
        friendship_state: Option<&'static str>,
        greeting_acknowledged: bool,
        left: bool,
    }

    async fn grid(
        State(fixture): State<Arc<Mutex<Fixture>>>,
        request: Request<Body>,
    ) -> (StatusCode, String) {
        assert!(request.headers()[header::AUTHORIZATION]
            .to_str()
            .unwrap()
            .starts_with("Bearer "));
        assert!(!request.headers().contains_key("x-brain-secret"));
        let route = request.uri().path().to_owned();
        let data: Value =
            serde_json::from_slice(&request.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        let action = data["action"].as_str().unwrap();
        let mut fixture = fixture.lock().unwrap();
        if route == FRIENDS_PATH {
            fixture.friendship_actions.push(action.into());
        } else {
            fixture.actions.push(action.into());
        }
        let response = match (route.as_str(), action) {
            (VISIT_PATH, "enter") => {
                assert!(
                    fixture.entry_key.is_none(),
                    "an already committed entry was dispatched again"
                );
                assert_eq!(data["room"], ROOM);
                fixture.entry_key = Some(data["action_key"].as_str().unwrap().into());
                return (StatusCode::SERVICE_UNAVAILABLE, String::new());
            }
            (VISIT_PATH, "status" | "sharing") => {
                if let Some(key) = fixture.entry_key.as_ref().filter(|_| !fixture.left) {
                    if action == "status" {
                        assert_eq!(data["action_key"], *key);
                    }
                    json!({
                        "visit": {"room": ROOM,"receipt_id":"first-arrival", "lease_epoch":1,
                            "expires_at_ms":now_ms() + 60_000,"sharing_active":true},
                        "action_receipt":{"receipt_id":"first-arrival","lease_epoch":1},
                        "visitors":[{"civic_did":PEER,"avatar":1}],
                        "anonymous_peers":1
                    })
                } else {
                    json!({"visit":null,"visitors":[]})
                }
            }
            (VISIT_PATH, "leave") => {
                fixture.left = true;
                json!({"visit":null,"visitors":[]})
            }
            (WORK_PATH, "list" | "accept") => {
                if action == "accept" {
                    assert_eq!(data["id"], "first-proposal");
                    assert_eq!(data["version"], 1);
                    assert!(!fixture.accepted);
                    fixture.accepted = true;
                }
                json!({"works":[{
                    "id":"first-proposal", "version":if fixture.accepted {2} else {1},
                    "room":ROOM,"kind":"verify_room_arrivals","peer":PEER,"direction":"received",
                    "state":if fixture.accepted {"accepted"} else {"offered"}
                }]})
            }
            (FRIENDS_PATH, "list" | "accept" | "remove" | "ack_greeting") => {
                if action == "accept" {
                    assert!(!fixture.left);
                    assert_eq!(
                        data,
                        json!({"action":"accept","id":"friendship","version":1})
                    );
                    assert_eq!(fixture.friendship_state, Some("offered"));
                    fixture.friendship_state = Some("friends");
                } else if action == "ack_greeting" {
                    assert!(!fixture.left);
                    assert!(!fixture.greeting_acknowledged);
                    assert_eq!(
                        data,
                        json!({"action":"ack_greeting","id":"friendship","version":2,"greeting_id":"room_greeting"})
                    );
                    fixture.greeting_acknowledged = true;
                } else if action == "remove" {
                    assert_eq!(
                        data,
                        json!({"action":"remove","id":"friendship","version":2})
                    );
                    assert_eq!(fixture.friendship_state, Some("friends"));
                    fixture.friendship_state = Some("removed");
                }
                let friendships: Vec<_> = fixture.friendship_state.map(|state| json!({
                    "id":"friendship", "version": match state {"offered" => 1, "friends" => 2, _ => 3},
                    "peer":PEER,"direction":"received","state":state,
                    "contact":{"civic_did":PEER,"grid":CONTACT_GRID,"private":"discard this"},
                    "greeting": (state == "friends").then(|| json!({
                        "id":"room_greeting","direction":"received",
                        "state": if fixture.greeting_acknowledged { "acknowledged" } else { "offered" },
                        "private":"discard this"
                    }))
                })).into_iter().collect();
                json!({"friendships":friendships})
            }
            _ => panic!("Unexpected Grid call {route} {action}"),
        };
        (StatusCode::OK, response.to_string())
    }

    pub(super) fn open(dir: &Path, url: &str) -> Arc<Brain> {
        let brain = Arc::new(
            Brain::open_automatic(&Settings {
                yaml: "{}\n".into(),
                did: DID.into(),
                grid_name: "genesis".into(),
                location: "Agora Central".into(),
                data_dir: Some(dir.into()),
                llm: Default::default(),
            })
            .unwrap(),
        );
        let tokens = TokenManager::test_identity(DID, CIVIC);
        assert!(brain
            .grid
            .set(Arc::new(GridLink::new(url, Arc::new(tokens))))
            .is_ok());
        brain
    }

    async fn local(
        brain: &Arc<Brain>,
        body: Option<Value>,
        authorized: bool,
    ) -> (StatusCode, Value) {
        let app = router(Arc::new(App {
            brain: brain.clone(),
            secret: "pilot-fixture-secret".into(),
            streaming: Default::default(),
            cohere: Cohere::from_env(&|_| None),
        }));
        let mut req = Request::builder()
            .uri("/local/room-pilot")
            .method(if body.is_some() { "POST" } else { "GET" });
        if authorized {
            req = req.header("X-Brain-Secret", "pilot-fixture-secret");
        }
        let response = app
            .oneshot(
                req.body(body.map_or_else(Body::empty, |v| Body::from(v.to_string())))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    #[test]
    fn live_sharing_in_another_room_cannot_authorize_background_social_actions() {
        let visit = Visit {
            room: "B-04-d2".into(),
            receipt_id: "current".into(),
            lease_epoch: 1,
            expires_at_ms: 2,
            sharing_active: true,
        };
        let visitor = Visitor {
            civic_did: PEER.into(),
            avatar: 1,
        };
        let permitted = can_dispatch_friendship(true, Some(&visit), 1);
        assert!(automatic_friendship_action(permitted, &[], &[visitor]).is_none());
    }

    #[test]
    fn social_preferences_are_private_to_the_saved_grid_and_civic_did() {
        let db = Connection::open_in_memory().unwrap();
        Brain::init_room_pilot(&db).unwrap();
        let grid = "https://grid.example";
        let preferences = SocialPreferences {
            share_avatar: true,
            friendship_automatic: false,
        };
        save_social_preferences(&db, grid, CIVIC, preferences).unwrap();
        assert_eq!(
            serde_json::to_value(read_social_preferences(&db, grid, CIVIC).unwrap().unwrap())
                .unwrap(),
            json!({"share_avatar": true, "friendship_automatic": false})
        );
        assert!(read_social_preferences(&db, "https://other.example", CIVIC)
            .unwrap()
            .is_none());
        assert!(read_social_preferences(&db, grid, PEER).unwrap().is_none());
    }

    #[tokio::test]
    async fn autonomous_recovery_uses_one_entry_and_one_independently_granted_acceptance() {
        let fixture = Arc::new(Mutex::new(Fixture {
            friendship_state: Some("offered"),
            ..Default::default()
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let routes = Router::new()
            .route(VISIT_PATH, post(grid))
            .route(WORK_PATH, post(grid))
            .route(FRIENDS_PATH, post(grid))
            .with_state(fixture.clone());
        let server = tokio::spawn(async move { axum::serve(listener, routes).await.unwrap() });
        let dir = tempfile::tempdir().unwrap();
        let brain = open(dir.path(), &url);
        let (_, state) = local(&brain, None, true).await;
        assert_eq!(
            state["data"]["social_preferences"],
            json!({"share_avatar":false,"friendship_automatic":true})
        );
        let settings = json!({"action":"social_preferences","grid":url,"civic_did":CIVIC,
            "share_avatar":true,"friendship_automatic":false});
        let (_, state) = local(&brain, Some(settings.clone()), true).await;
        assert_eq!(
            state["data"]["social_preferences"],
            json!({"share_avatar":true,"friendship_automatic":false})
        );
        assert!(state["data"]["config"].is_null());
        let mut enable = json!({"action":"enable","grid":url,"civic_did":CIVIC,
            "purpose":"verify_reference","share_avatar":true,"avatar":0,"work_role":"accept","peer":PEER});
        assert_eq!(
            local(&brain, Some(enable.clone()), false).await.0,
            StatusCode::UNAUTHORIZED
        );
        enable["civic_did"] = PEER.into();
        assert_eq!(
            local(&brain, Some(enable.clone()), true).await.1["status"],
            "rejected"
        );
        enable["civic_did"] = CIVIC.into();
        let (_, state) = local(&brain, Some(enable), true).await;
        assert_eq!(state["status"], "ready", "{state}");
        assert_eq!(state["data"]["config"]["work_role"], "accept");
        assert!(
            fixture.lock().unwrap().actions.is_empty(),
            "a Desktop request dispatched a Grid action"
        );
        brain.start_room_pilot().unwrap().await.unwrap();
        assert_eq!(fixture.lock().unwrap().actions, ["status", "enter"]);
        drop(brain);
        let restarted = open(dir.path(), &url);
        restarted.start_room_pilot().unwrap().await.unwrap();
        let (_, state) = local(&restarted, None, true).await;
        assert_eq!(state["data"]["visit"]["receipt_id"], "first-arrival");
        assert_eq!(state["data"]["visitors"][0]["civic_did"], PEER);
        assert_eq!(state["data"]["anonymous_peers"], 1);
        assert_eq!(state["data"]["work"]["works"][0]["state"], "accepted");
        assert_eq!(state["data"]["friendships"][0]["state"], "offered");
        assert!(state["data"]["friendships"][0].get("contact").is_none());
        assert_eq!(
            fixture.lock().unwrap().actions,
            ["status", "enter", "status", "sharing", "list", "accept"]
        );
        assert_eq!(fixture.lock().unwrap().friendship_actions, ["list", "list"]);

        assert_eq!(
            state["data"]["social_preferences"],
            json!({"share_avatar":true,"friendship_automatic":false})
        );
        let milestones = |brain: &Brain| {
            brain.with_memory(|db| {
                db.query_row(
                    "SELECT count(*) FROM memories WHERE source_did=?1 AND content=?2",
                    params![
                        DID,
                        "Genesis confirmed a friendship and an acknowledged room greeting."
                    ],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap()
            })
        };
        assert_eq!(milestones(&restarted), 0);
        let mut grant = settings;
        grant["friendship_automatic"] = true.into();
        let (_, state) = local(&restarted, Some(grant), true).await;
        assert_eq!(
            state["data"]["social_preferences"]["friendship_automatic"],
            true
        );
        assert!(state["data"]["friendships"][0].get("contact").is_none());
        restarted.start_room_pilot().unwrap().await.unwrap();
        let (_, state) = local(&restarted, None, true).await;
        assert_eq!(milestones(&restarted), 0);
        let card = json!({"civic_did":PEER,"grid":CONTACT_GRID});
        assert_eq!(state["data"]["friendships"][0]["contact"], card);
        assert_eq!(
            fixture.lock().unwrap().friendship_actions,
            ["list", "list", "list", "accept"]
        );

        local(
            &restarted,
            Some(
                json!({"action":"social_preferences","grid":url,"civic_did":CIVIC,
            "share_avatar":true,"friendship_automatic":true}),
            ),
            true,
        )
        .await;
        restarted.start_room_pilot().unwrap().await.unwrap();
        let (_, state) = local(&restarted, None, true).await;
        assert_eq!(
            state["data"]["friendships"][0]["greeting"],
            json!({"id":"room_greeting","direction":"received","state":"acknowledged"})
        );
        assert!(fixture.lock().unwrap().greeting_acknowledged);
        assert_eq!(milestones(&restarted), 1);
        drop(restarted);
        let restarted = open(dir.path(), &url);
        restarted.start_room_pilot().unwrap().await.unwrap();
        assert_eq!(milestones(&restarted), 1);

        let leave = json!({"action":"leave","grid":url,"civic_did":CIVIC});
        local(&restarted, Some(leave), true).await;
        restarted.start_room_pilot().unwrap().await.unwrap();
        let (_, state) = local(&restarted, None, true).await;
        assert!(state["data"]["visit"].is_null());
        assert_eq!(state["data"]["anonymous_peers"], 0);
        assert_eq!(
            state["data"]["social_preferences"],
            json!({"share_avatar":true,"friendship_automatic":true})
        );
        assert_eq!(state["data"]["friendships"][0]["contact"], card);
        let remove = json!({"action":"remove_friendship","grid":url,"civic_did":CIVIC,
            "id":"friendship","version":2});
        let (_, state) = local(&restarted, Some(remove), true).await;
        assert_eq!(state["data"]["friendships"][0]["state"], "removed");
        assert!(state["data"]["friendships"][0].get("contact").is_none());
        server.abort();
    }
}
