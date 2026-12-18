//! Crossref metadata is untrusted local reading material. No model, task, Grid
//! identity or search response can choose a request URL.
use super::*;
use crate::autonomy_research::Locator;

const TOPICS: [(&str, bool); 6] = [
    ("solid state battery cycle life", true),
    ("library study space design", false),
    ("silicon anode battery capacity retention", true),
    ("lithium ion battery recycling", true),
    ("battery chemistry cost lithium ion comparison", true),
    ("battery separator machine learning materials", true),
];
pub(super) mod screen;

const INTERVAL: i64 = 25;
const ROWS: usize = 4;
const LIMIT: usize = 128 * 1024;

#[derive(Clone, Copy)]
pub(super) struct Query {
    topic: &'static str,
    battery: bool,
    offset: usize,
}

impl Query {
    fn url(self) -> String {
        format!("https://api.crossref.org/works?query.title={}&filter=has-abstract:true,type:journal-article&select=DOI,title,abstract&rows={ROWS}&offset={}",
            self.topic.replace(' ', "+"), self.offset)
    }
}

// Claim the interval before leaving SQLite. A crash or a failed request costs one slot.
pub(super) fn reserve(db: &Connection, did: &str, now: i64) -> rusqlite::Result<Option<Query>> {
    db.query_row(
        "INSERT INTO genesis_followup_cadence (did, turn, next_due)
         VALUES (?1, COALESCE((SELECT turn + 1 FROM genesis_reading_schedule WHERE did = ?1), 0), ?2)
         ON CONFLICT(did) DO UPDATE SET turn = turn + 1, next_due = excluded.next_due
         WHERE next_due <= ?3 RETURNING turn",
        params![did, now.saturating_add(INTERVAL), now],
        |row| {
            let turn: usize = row.get(0)?;
            let (topic, battery) = TOPICS[turn % TOPICS.len()];
            // Revisit the most relevant pages as the index changes. DOIs remain unique.
            let offset = (turn / TOPICS.len() % 2000) * ROWS;
            Ok(Query {
                topic,
                battery,
                offset,
            })
        },
    )
    .optional()
}

#[derive(Debug)]
pub(super) enum Unavailable {
    RateLimited(i64),
    Other,
}

pub(super) fn backoff(db: &Connection, did: &str, now: i64, seconds: i64) -> rusqlite::Result<()> {
    db.execute(
        "UPDATE genesis_followup_cadence SET next_due = max(next_due, ?2) WHERE did = ?1",
        params![did, now.saturating_add(seconds.max(120))],
    )?;
    Ok(())
}

pub(super) async fn read(query: Query) -> Result<Vec<u8>, Unavailable> {
    let client = crate::tls::client_builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|_| Unavailable::Other)?;
    let mut response = client
        .get(query.url())
        .send()
        .await
        .map_err(|_| Unavailable::Other)?;
    if response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS
        || response.status() == reqwest::StatusCode::SERVICE_UNAVAILABLE
    {
        let seconds = response
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse().ok())
            .unwrap_or(120);
        return Err(Unavailable::RateLimited(seconds));
    }
    if response.status() != reqwest::StatusCode::OK {
        return Err(Unavailable::Other);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| Unavailable::Other)? {
        if chunk.len() > LIMIT - bytes.len() {
            return Err(Unavailable::Other);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[derive(Deserialize)]
struct Paper {
    #[serde(rename = "DOI")]
    doi: String,
    title: Vec<String>,
    #[serde(rename = "abstract")]
    text: String,
}

#[derive(Serialize, Deserialize)]
struct Record {
    title: String,
    battery: bool,
    #[serde(flatten)]
    job: Job,
}

/// Drop JATS markup and preserve Unicode offsets in the normalized excerpt.
fn plain(raw: &str) -> String {
    let mut markup = false;
    let mut text = String::new();
    for c in raw.chars() {
        match c {
            '<' => markup = true,
            '>' => {
                markup = false;
                text.push(' ');
            }
            _ if !markup => text.push(c),
            _ => {}
        }
    }
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn doi_url(doi: &str) -> Option<String> {
    let (prefix, suffix) = doi.strip_prefix("10.")?.split_once('/')?;
    ((4..=9).contains(&prefix.len())
        && prefix.bytes().all(|c| c.is_ascii_digit())
        && (1..=200).contains(&suffix.len())
        && suffix
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-._()/".contains(&c))
        && suffix
            .split('/')
            .all(|part| !matches!(part, "" | "." | "..")))
    .then(|| format!("https://doi.org/{}", doi.to_ascii_lowercase()))
}

impl Query {
    fn record(self, paper: Paper, digest: &str) -> Option<Record> {
        let url = doi_url(&paper.doi)?;
        let title = plain(paper.title.first()?);
        let normalized = title.to_lowercase();
        if !(8..=300).contains(&title.chars().count())
            || !normalized.contains(if self.battery { "batter" } else { "librar" })
            || words(self.topic)
                .filter(|word| normalized.contains(word))
                .count()
                < 2
        {
            return None;
        }
        let text = plain(&paper.text);
        let excerpt: String = text.chars().take(8000).collect();
        let source = PublicEvidence {
            status: "retrieved".into(),
            requested_url: self.url(),
            fetched_at: crate::brain::now_isoformat(),
            content_type: "application/json".into(),
            source_kind: "crossref-abstract".into(),
            body_sha256: digest.into(),
            locator: Locator {
                basis: "extracted_text".into(),
                start: 0,
                end: excerpt.chars().count(),
            },
            excerpt_truncated: excerpt.len() < text.len(),
            excerpt,
        };
        let mut finding = findings(self.topic, std::slice::from_ref(&source)).pop()?;
        // Cite the paper. The receipt separately records the actual metadata request.
        finding.url = url;
        Some(Record {
            title,
            battery: self.battery,
            job: Job {
                topic: self.topic.into(),
                candidates: Some(vec![source.requested_url.clone()]),
                next: 1,
                sources: vec![source],
                findings: Some(vec![finding]),
                blocked: None,
            },
        })
    }
}

pub(super) fn save(
    db: &Connection,
    did: &str,
    query: Query,
    bytes: &[u8],
) -> rusqlite::Result<usize> {
    let Ok(reply) = serde_json::from_slice::<serde_json::Value>(bytes) else {
        return Ok(0);
    };
    let Some(items) = reply["message"]["items"]
        .as_array()
        .filter(|_| reply["status"] == "ok")
    else {
        return Ok(0);
    };
    let digest = format!("{:x}", Sha256::digest(bytes));
    let tx = db.unchecked_transaction()?;
    let mut added_sources = 0;
    for item in items.iter().take(ROWS) {
        let Some(record) = serde_json::from_value(item.clone())
            .ok()
            .and_then(|paper| query.record(paper, &digest))
        else {
            continue;
        };
        let source = &record.job.sources[0];
        let url = &record.job.findings.as_ref().unwrap()[0].url;
        let url_hash = format!("{:x}", Sha256::digest(url));
        let content_hash = format!("{:x}", Sha256::digest(&source.excerpt));
        let id = format!("crossref:{did}:{url_hash}");
        let json = serde_json::to_string(&record)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let added = tx.execute(
            "INSERT INTO autonomous_public_research VALUES (?1, ?2, ?3) ON CONFLICT(job_id) DO NOTHING",
            params![id, did, json],
        )?;
        if added == 1 {
            added_sources += 1;
            tx.execute(
                "INSERT INTO learned_sources (url_hash, url, content_hash, source_kind, fetched_at)
                 VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(url_hash) DO NOTHING",
                params![
                    &url_hash[..16],
                    url,
                    &content_hash[..16],
                    source.source_kind,
                    source.fetched_at
                ],
            )?;
        }
    }
    tx.commit()?;
    Ok(added_sources)
}

pub(crate) struct ResearchNote {
    pub(crate) topic: String,
    pub(crate) title: String,
    pub(crate) battery: bool,
    pub(crate) quote: String,
    pub(crate) url: String,
    pub(crate) body_sha256: String,
    pub(crate) fetched_at: String,
}

impl Brain {
    /// Public source excerpts for an outstanding Work check. No Work or identity text
    /// is sent to the research provider; the topics are fixed above.
    pub(crate) fn genesis_check_sources(&self, separator: bool) -> Vec<(String, String)> {
        let topic = TOPICS[if separator { 5 } else { 4 }].0;
        self.with_memory(|db| {
            let mut query=db.prepare("SELECT record FROM autonomous_public_research WHERE did=?1 AND job_id GLOB 'crossref:*' AND json_extract(record,'$.topic')=?2 ORDER BY rowid DESC LIMIT 6")?;
            let records=query.query_map(params![self.did,topic],|r|r.get::<_,String>(0))?;
            Ok::<_,rusqlite::Error>(records.filter_map(|row|{
                let record:Record=serde_json::from_str(&row.ok()?).ok()?;
                let findings = record.job.findings?;
                let finding = findings.first()?;
                let source = record.job.sources.first()?;
                let url = doi_url(finding.url.strip_prefix("https://doi.org/")?)?;
                if url != finding.url || source.status != "retrieved"
                    || source.source_kind != "crossref-abstract"
                    || source.body_sha256 != finding.body_sha256
                    || source.fetched_at != finding.fetched_at
                    || finding.quote.is_empty() || !source.excerpt.contains(&finding.quote)
                {
                    return None;
                }
                Some((url, source.excerpt.clone()))
            }).collect())
        }).unwrap_or_default()
    }

    /// Ten newest distinct Crossref abstracts, for private display only.
    pub(crate) fn genesis_readings(&self) -> Vec<ResearchNote> {
        self.with_memory(|db| {
            let mut query = db.prepare(
                "SELECT record FROM autonomous_public_research WHERE did = ? AND job_id GLOB 'crossref:*'
                 ORDER BY rowid DESC LIMIT 10",
            )?;
            let rows = query.query_map([&self.did], |row| row.get::<_, String>(0))?;
            let notes = rows.filter_map(|row| {
                let record: Record = serde_json::from_str(&row.ok()?).ok()?;
                let finding = record.job.findings?.pop()?;
                Some(ResearchNote {
                    topic: record.job.topic, title: record.title, battery: record.battery,
                    quote: finding.quote, url: finding.url, body_sha256: finding.body_sha256,
                    fetched_at: finding.fetched_at,
                })
            }).collect();
            Ok::<_, rusqlite::Error>(notes)
        }).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::autonomy::{Mode, ResearchAccess};
    use crate::autonomy_research::public::tests::{brain, join, mode};
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngSeed, TestRunner};
    use std::sync::Mutex;

    #[tokio::test]
    #[ignore = "live Crossref metadata"]
    async fn live_followup() {
        let b = brain(
            "identity: {name: Researcher}",
            Arc::new(Mutex::new(Vec::new())),
        );
        mode(&b, Mode::Automatic);
        join(&b);
        let query = b.with_memory(|db| {
            db.execute_batch(SCHEMA).unwrap();
            reserve(db, &b.did, 100).unwrap().unwrap()
        });
        let bytes = read(query).await.unwrap();
        for _ in 0..2 {
            b.with_memory(|db| save(db, &b.did, query, &bytes)).unwrap();
            b.index_readings(b.autonomy.started().unwrap(), 3);
        }
        let notes = b.genesis_readings();
        assert!(!notes.is_empty());
        b.with_memory(|db| {
            assert_eq!(
                db.query_row("SELECT count(*) FROM learned_sources", [], |r| r
                    .get::<_, usize>(0))
                    .unwrap(),
                notes.len()
            );
            assert_eq!(
                db.query_row(
                    "SELECT version FROM wiki_pages WHERE source='genesis-evidence'",
                    [],
                    |r| r.get::<_, usize>(0)
                )
                .unwrap(),
                1
            );
        });
    }

    #[tokio::test]
    async fn provider_wait_turns_into_cached_evidence_work() {
        let b = brain(
            "identity: {name: Researcher}",
            Arc::new(Mutex::new(Vec::new())),
        );
        mode(&b, Mode::Automatic);
        join(&b);
        let revision = b.autonomy.started().unwrap();
        b.with_memory(|db| {
            db.execute_batch(SCHEMA).unwrap();
            let first = reserve(db, &b.did, 10).unwrap().unwrap();
            let items: Vec<_> = (10..14).map(|i| serde_json::json!({
                "DOI": format!("10.9999/{i}"),
                "title":["Solid state battery cycle life measurements"],
                "abstract":format!("The battery cell retained {i}% capacity after 10 cycles. We used a laboratory cell.")
            })).collect();
            let payload=serde_json::json!({"status":"ok","message":{"items":items}});
            save(db, &b.did, first, &serde_json::to_vec(&payload).unwrap()).unwrap();
            // Seed 3171 found that the waiting guard is required even with saved sources.
            screen::set_waiting(db, &b.did, false).unwrap();
            assert!(!screen::run(db, &b.did, 10, true).unwrap());
        });
        let seed = Declaration::new(
            format!("{PREFIX} {RESOURCE_TOPIC}"),
            Origin::Genesis,
            revision,
        );
        b.store_job(
            &seed,
            &Job {
                findings: Some(vec![]),
                ..Job::default()
            },
            revision,
            0,
        );
        assert!(
            b.genesis_research_at(10, revision, 35, Reading::Followup, async |_| Err(
                Unavailable::RateLimited(120)
            ))
            .await
        );
        let count = || {
            b.with_memory(|db| {
                db.query_row(
                    "SELECT count(*) FROM wiki_pages WHERE source='genesis-source-screening'",
                    [],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap()
            })
        };
        assert_eq!(count(), 1);
        assert!(
            b.genesis_research_at(10, revision, 55, Reading::Followup, async |_| panic!(
                "provider was contacted during backoff"
            ))
            .await
        );
        assert_eq!(count(), 2);
        assert!(
            !b.genesis_research_at(10, revision + 1, 75, Reading::Followup, async |_| panic!(
                "stale revision made a request"
            ))
            .await
        );
        assert_eq!(count(), 2);
        assert!(b.genesis_followup_waiting(revision));
        assert!(
            b.genesis_research_at(10, revision, 155, Reading::Followup, async |_| Ok(
                br#"{"status":"ok","message":{"items":[]}}"#.to_vec()
            ))
            .await
        );
        assert_eq!(count(), 3);
        assert!(
            b.genesis_research_at(10, revision, 175, Reading::Followup, async |_| panic!(
                "empty result caused a premature provider call"
            ))
            .await
        );
        assert_eq!(count(), 4);
        assert!(
            !b.genesis_research_at(10, revision, 176, Reading::Followup, async |_| panic!(
                "exhausted cache must not force an early request"
            ))
            .await
        );
        assert_eq!(count(), 4);
    }

    // P-READPACE-01. Legacy turn 1 was still waiting on the 15-minute interval.
    #[test]
    fn upgrade_preserves_topic_position_and_removes_old_wait() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(SCHEMA).unwrap();
        db.execute(
            "INSERT INTO genesis_reading_schedule VALUES ('test', 1, 900)",
            [],
        )
        .unwrap();
        let query = reserve(&db, "test", 25).unwrap().unwrap();
        assert_eq!(query.topic, TOPICS[2].0);
        assert!(reserve(&db, "test", 49).unwrap().is_none());
        assert_eq!(
            reserve(&db, "test", 50).unwrap().unwrap().topic,
            TOPICS[3].0
        );
    }

    // P-NEWREAD-01, P-READPACE-01, P-READPACE-02
    #[test]
    fn terminal_seed_reserves_one_due_read_even_when_the_network_fails() {
        let seed = std::env::var("PBT_SEED")
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(1);
        eprintln!("[P-NEWREAD-01] PBT_SEED={seed} PBT_CASES=1000");
        let mut runner = TestRunner::new(Config {
            cases: 1000,
            rng_seed: RngSeed::Fixed(seed),
            failure_persistence: None,
            ..Config::default()
        });
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let clock = prop_oneof![Just(0i64), Just(24), Just(25), Just(30), -1..61i64];
        let events = prop::collection::vec((clock, -1i64..10, 0u8..6), 1..17);
        runner
            .run(&(any::<bool>(), events), |(blocked, events)| {
                let calls = Arc::new(Mutex::new(Vec::new()));
                let brain = brain("identity: {name: Researcher}", calls.clone());
                mode(&brain, Mode::Automatic);
                join(&brain);
                brain.with_memory(|db| db.execute_batch(SCHEMA)).unwrap();
                let seed =
                    Declaration::new(format!("{PREFIX} {RESOURCE_TOPIC}"), Origin::Genesis, 2);
                brain.store_job(
                    &seed,
                    &Job {
                        topic: RESOURCE_TOPIC.into(),
                        blocked: blocked.then(|| "unavailable".into()),
                        findings: (!blocked).then(Vec::new),
                        ..Job::default()
                    },
                    2,
                    0,
                );
                let (mut now, mut tick, mut due, mut revision, mut enabled) =
                    (10000, 10, 0, 2, true);
                brain.lock_mind().last_tool_tick = 0;
                for (seconds, ticks, action) in events {
                    now += seconds;
                    tick += ticks;
                    if action == 0 {
                        enabled = !enabled;
                        let changed = brain.autonomy.change_research_access(ResearchAccess {
                            did: brain.did.clone(),
                            revision,
                            enabled,
                        });
                        prop_assert!(changed);
                        revision += 1;
                    }
                    let stale = action == 1;
                    let busy = (action == 2).then(|| brain.foreground.try_read().unwrap());
                    let expected = enabled && !stale && busy.is_none() && now >= due;
                    let mut reads = 0;
                    let actual = runtime.block_on(brain.genesis_research_at(
                        tick,
                        revision + u64::from(stale),
                        now,
                        Reading::Followup,
                        async |_| {
                            reads += 1;
                            if action == 3 {
                                Err(Unavailable::RateLimited(180))
                            } else {
                                Err(Unavailable::Other)
                            }
                        },
                    ));
                    prop_assert_eq!(actual, expected);
                    prop_assert_eq!(reads, i32::from(expected));
                    prop_assert!(calls.lock().unwrap().is_empty());
                    if expected {
                        due = now + if action == 3 { 180 } else { 25 };
                    }
                }
                Ok(())
            })
            .unwrap();
    }
}
