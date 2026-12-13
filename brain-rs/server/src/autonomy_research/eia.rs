use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tokio::task::JoinHandle;

use crate::brain::Brain;
use crate::grid::GridLink;

const RESEARCH_EIA: &str = "/api/v1/research/eia";
const SOURCE_FILE: &str =
    "https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_";
const BOARDS: &str = "/api/v1/project-boards";
const INTERVAL: Duration = Duration::from_secs(60);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(12);
const PER_POLL: usize = 8;

#[derive(Default)]
pub(crate) struct Poll {
    next_poll: Option<Instant>,
    cursor: String,
}

impl Poll {
    fn start(&mut self, now: Instant) -> bool {
        if self.next_poll.is_some_and(|next| now < next) {
            return false;
        }
        self.next_poll = Some(now + INTERVAL);
        true
    }
}

#[derive(Deserialize)]
struct BoardList {
    boards: Vec<Board>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Board {
    id: String,
    revision_id: String,
    schedule: Option<Schedule>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Schedule {
    mode: String,
    next_run: Option<String>,
    end_date: Option<String>,
    grant_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Evidence {
    start_utc: String,
    source_url: String,
    values: Vec<Option<f64>>,
    is_simulation: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Save<'a> {
    parent_id: &'a str,
    next_run: &'a str,
    grant_id: &'a str,
    start_utc: &'a str,
    source_url: &'a str,
    values: &'a [Option<f64>],
}

fn uuid(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(i, byte)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit()
            }
        })
}

fn canonical_deadline(value: &str) -> bool {
    value.len() == 24
        && value.as_bytes()[10] == b'T'
        && value.as_bytes()[19] == b'.'
        && value.ends_with('Z')
        && noesis_brain::isotime::read_back(value).is_some()
}

fn current_stamp() -> Option<String> {
    let system = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?;
    let millis = system.subsec_millis();
    let stamp = noesis_brain::isotime::utc_isoformat(system.as_secs() as i64, 0);
    Some(format!("{}.{millis:03}Z", stamp.strip_suffix("+00:00")?))
}

fn due(board: &Board, now: &str) -> bool {
    uuid(&board.id)
        && uuid(&board.revision_id)
        && board.schedule.as_ref().is_some_and(|schedule| {
            schedule.mode == "nous_eia"
                && schedule.grant_id.as_deref().is_some_and(uuid)
                && schedule.end_date.as_deref().is_none_or(|end| {
                    canonical_deadline(&format!("{end}T00:00:00.000Z")) && &now[..10] <= end
                })
                && schedule
                    .next_run
                    .as_deref()
                    .is_some_and(|next| canonical_deadline(next) && next <= now)
        })
}

impl Evidence {
    fn valid(&self) -> bool {
        let Some(file) = self.source_url.strip_prefix(SOURCE_FILE) else {
            return false;
        };
        let Some((year, half)) = file.split_once('_') else {
            return false;
        };
        !self.is_simulation
            && year.len() == 4
            && year.bytes().all(|b| b.is_ascii_digit())
            && matches!(half, "Jan_Jun.csv" | "Jul_Dec.csv")
            && self.start_utc.len() == 20
            && self.start_utc.ends_with("T00:00:00Z")
            && noesis_brain::isotime::read_back(&self.start_utc).is_some()
            && self.values.len() == 336
            && self.values.iter().any(Option::is_some)
            && self
                .values
                .iter()
                .flatten()
                .all(|value| (0.0..=1e9).contains(value))
    }
}

async fn bounded_json<T: DeserializeOwned>(response: reqwest::Response, limit: usize) -> Option<T> {
    let mut response = response.error_for_status().ok()?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if chunk.len() > limit.saturating_sub(bytes.len()) {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).ok()
}

fn evidence_request(client: &reqwest::Client, base_url: &str) -> Option<reqwest::RequestBuilder> {
    let origin = reqwest::Url::parse(base_url).ok()?.origin();
    Some(
        client
            .get(format!("{}{RESEARCH_EIA}", origin.ascii_serialization()))
            .timeout(Duration::from_secs(30)),
    )
}

impl Brain {
    pub(crate) fn start_eia_research(self: &Arc<Self>) -> Option<JoinHandle<()>> {
        let revision = self.autonomy.scheduled_research_revision()?;
        if self.grid_name != "genesis" {
            return None;
        }
        let link = self.grid.get()?.clone();
        let mut poll = self.eia_poll.clone().try_lock_owned().ok()?;
        if !poll.start(Instant::now()) {
            return None;
        }
        let brain = self.clone();
        Some(tokio::spawn(async move {
            if let Some(cursor) = brain
                .run_eia_research(&link, revision, &poll.cursor)
                .await
            {
                poll.cursor = cursor;
            }
        }))
    }

    async fn run_eia_research(
        &self,
        link: &GridLink,
        revision: u64,
        cursor: &str,
    ) -> Option<String> {
        let current = || self.autonomy.scheduled_research_revision() == Some(revision);
        if !current() {
            return None;
        }
        let client = crate::tls::client_builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(REQUEST_TIMEOUT)
            .build()
            .ok()?;
        let list = client
            .get(format!("{}{BOARDS}", link.base_url))
            .bearer_auth(link.tokens.token())
            .send()
            .await
            .ok()?;
        let list: BoardList = bounded_json(list, 512 * 1024).await?;
        let now = current_stamp()?;
        let mut boards: Vec<_> = list
            .boards
            .into_iter()
            .filter(|board| due(board, &now))
            .collect();
        if boards.is_empty() || !current() {
            return None;
        }
        boards.sort_unstable_by(|a, b| a.id.cmp(&b.id));
        let start = boards.partition_point(|board| board.id.as_str() <= cursor);
        let len = boards.len();
        boards.rotate_left(start % len);

        let public = evidence_request(&client, &link.base_url)?.send().await.ok()?;
        if !public.status().is_success() {
            return None;
        }
        let evidence: Evidence = bounded_json(public, 32 * 1024).await?;
        if !evidence.valid() {
            return None;
        }
        let mut cursor = None;
        for board in boards.iter().take(PER_POLL) {
            if !current() {
                break;
            }
            let schedule = board.schedule.as_ref()?;
            let next_run = schedule.next_run.as_deref()?;
            let grant_id = schedule.grant_id.as_deref()?;
            let save = Save {
                parent_id: &board.revision_id,
                next_run,
                grant_id,
                start_utc: &evidence.start_utc,
                source_url: &evidence.source_url,
                values: &evidence.values,
            };
            let body = serde_json::to_vec(&save).ok()?;
            let request = client
                .post(format!("{}{BOARDS}/{}/eia", link.base_url, board.id))
                .bearer_auth(link.tokens.token())
                .header("content-type", "application/json")
                .body(body);
            if !current() {
                break;
            }
            if !due(board, &current_stamp()?) {
                continue;
            }
            let _ = request.send().await;
            cursor = Some(board.id.clone());
        }
        cursor
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::autonomy::{Change, Mode, ResearchAccess};
    use crate::brain::{LlmSettings, Provider, Settings};
    use crate::grid::TokenManager;
    use axum::extract::{Request, State};
    use axum::http::{HeaderMap, StatusCode};
    use axum::response::IntoResponse;
    use axum::routing::{get, post};
    use axum::Router;
    use proptest::prelude::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const DID: &str = "did:noesis:nous:eia";
    const ID: &str = "00000000-0000-0000-0000-000000000001";
    const REVISION: &str = "00000000-0000-0000-0000-000000000002";
    const GRANT: &str = "00000000-0000-0000-0000-000000000003";
    const DUE: &str = "2026-11-12T00:00:00.000Z";

    fn change(revision: u64, mode: Mode, paused: bool) -> Change {
        Change {
            did: DID.into(),
            revision,
            mode: Some(mode),
            paused: Some(paused),
            approve: None,
            decline: None,
        }
    }

    fn create_brain() -> Arc<Brain> {
        Arc::new(
            Brain::open(&Settings {
                yaml: "identity: {name: EIA}".into(),
                did: DID.into(),
                grid_name: "genesis".into(),
                location: "Commons Archive".into(),
                data_dir: None,
                llm: LlmSettings {
                    provider: Provider::Ollama {
                        host: "http://127.0.0.1:11434".into(),
                    },
                    model: "local".into(),
                },
            })
            .unwrap(),
        )
    }

    #[derive(Copy, Clone, PartialEq)]
    enum Fault {
        None,
        NoAccess,
        Expired,
        InvalidReadings,
        PausedDuringFetch,
        Redirected,
    }

    struct Fixture {
        brain: Arc<Brain>,
        revision: u64,
        fault: Fault,
        downloads: AtomicUsize,
        saves: AtomicUsize,
        redirects: AtomicUsize,
    }

    #[tokio::test]
    async fn eia_research_posts_only_authorized_data_to_grid() {
        for fault in [
            Fault::None,
            Fault::NoAccess,
            Fault::Expired,
            Fault::InvalidReadings,
            Fault::PausedDuringFetch,
            Fault::Redirected,
        ] {
            let brain = create_brain();
            assert!(brain.autonomy.change(change(0, Mode::Automatic, false), 1));
            assert!(brain.autonomy.change_research_access(ResearchAccess {
                did: DID.into(),
                revision: 1,
                enabled: true,
            }));
            let revision = brain.autonomy.scheduled_research_revision().unwrap();
            let state = Arc::new(Fixture {
                brain: brain.clone(),
                revision,
                fault,
                downloads: AtomicUsize::new(0),
                saves: AtomicUsize::new(0),
                redirects: AtomicUsize::new(0),
            });
            let app = Router::new().route(BOARDS, get(
                |State(state): State<Arc<Fixture>>, headers: HeaderMap| async move {
                    assert!(headers["authorization"].to_str().unwrap().starts_with("Bearer "));
                    let body = json!({"boards":[{"id":ID,"revisionId":REVISION,"schedule":{
                        "mode":"nous_eia","nextRun":DUE,"grantId":GRANT,
                        "endDate": if state.fault == Fault::Expired { Some("2026-11-12") } else { None }
                    }}]});
                    let code = if state.fault == Fault::NoAccess { StatusCode::FORBIDDEN } else { StatusCode::OK };
                    (code, body.to_string())
                },
            )).route("/api/v1/research/eia", get(
                |State(state): State<Arc<Fixture>>, request: Request| async move {
                    let headers = request.headers();
                    assert!(!headers.contains_key("authorization") && !headers.contains_key("cookie"));
                    assert!(request.uri().query().is_none());
                    state.downloads.fetch_add(1, Ordering::Relaxed);
                    if state.fault == Fault::PausedDuringFetch {
                        assert!(state.brain.autonomy.change(change(state.revision, Mode::Automatic, true), 1));
                    }
                    let count = if state.fault == Fault::InvalidReadings { 335 } else { 336 };
                    let body = json!({"startUtc":"2026-11-28T00:00:00Z","sourceUrl":
                        "https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_2026_Jul_Dec.csv",
                        "values":vec![42;count],"isSimulation":false}).to_string();
                    if state.fault == Fault::Redirected {
                        (StatusCode::FOUND, [("location", "/redirect-target")], body).into_response()
                    } else {
                        body.into_response()
                    }
                },
            )).route("/redirect-target", get(
                |State(state): State<Arc<Fixture>>| async move {
                    state.redirects.fetch_add(1, Ordering::Relaxed);
                    StatusCode::OK
                },
            )).route("/api/v1/project-boards/{id}/eia", post(
                |State(state): State<Arc<Fixture>>, headers: HeaderMap, body: String| async move {
                    assert!(headers["authorization"].to_str().unwrap().starts_with("Bearer "));
                    let body: serde_json::Value = serde_json::from_str(&body).unwrap();
                    assert_eq!(body.as_object().unwrap().len(), 6);
                    assert_eq!(body["parentId"], REVISION);
                    assert_eq!(body["nextRun"], DUE);
                    assert_eq!(body["grantId"], GRANT);
                    assert_eq!(body["values"].as_array().unwrap().len(), 336);
                    state.saves.fetch_add(1, Ordering::Relaxed);
                    StatusCode::OK
                },
            )).with_state(state.clone());
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            let key = noesis_brain::enroll::key_from_seed(&[7; 32]);
            let link = GridLink::new(
                &url,
                Arc::new(TokenManager::new(DID, "did:civic:genesis:1", key)),
            );
            brain.run_eia_research(&link, revision, "").await;
            assert_eq!(
                state.saves.load(Ordering::Relaxed),
                usize::from(fault == Fault::None)
            );
            assert_eq!(
                state.downloads.load(Ordering::Relaxed),
                usize::from(!matches!(fault, Fault::NoAccess | Fault::Expired))
            );
            assert_eq!(state.redirects.load(Ordering::Relaxed), 0);
            server.abort();
        }
    }

    proptest! {
        // P-DIRECT-01: the evidence request carries only a GET to the Grid service's
        // origin and the fixed public route, even if the base URL has extra components.
        #[test]
        fn evidence_request_uses_the_grid_service_origin_without_project_context(
            host in "[a-z][a-z0-9]{0,10}",
            port in 1024..=65535u16,
            extra in "[a-z0-9]{1,12}",
        ) {
            let client = reqwest::Client::new();
            let base_url = format!("https://{extra}:{extra}@{host}.example:{port}/{extra}?{extra}#{extra}");
            let request = evidence_request(&client, &base_url).unwrap().build().unwrap();
            let expected = format!("https://{host}.example:{port}/api/v1/research/eia");
            prop_assert_eq!(request.url().as_str(), &expected);
            prop_assert_eq!(request.method(), reqwest::Method::GET);
            prop_assert!(!request.headers().contains_key("authorization"));
            prop_assert!(!request.headers().contains_key("cookie"));
            prop_assert!(request.body().is_none());
        }

        // P-NEIA-02: monotonic backoff applies before I/O, including when the
        // last run failed, and disabled authority never produces a revision.
        #[test]
        fn poll_and_authority_respect_generated_transitions(
            mode in 0..3u8, paused: bool, enabled: bool,
            elapsed in proptest::collection::vec(0..=120u64, 1..=16),
        ) {
            let brain = create_brain();
            let mode = [Mode::Automatic, Mode::Confirm, Mode::Orders][usize::from(mode)];
            assert!(brain.autonomy.change(change(0, mode, paused), 1));
            let revision = brain.autonomy.planning().unwrap_or(1);
            assert!(brain.autonomy.change_research_access(ResearchAccess {
                did: DID.into(),
                revision,
                enabled,
            }));
            prop_assert_eq!(
                brain.autonomy.scheduled_research_revision().is_some(),
                enabled && !paused && mode == Mode::Automatic,
            );

            let mut poll = Poll::default();
            let start = Instant::now();
            let mut time = 0;
            let mut accepted = None;
            for delay in elapsed {
                time += delay;
                let expect = accepted.is_none_or(|last| time >= last + 60);
                prop_assert_eq!(poll.start(start + Duration::from_secs(time)), expect);
                if expect {
                    accepted = Some(time);
                }
            }
        }
    }
}
