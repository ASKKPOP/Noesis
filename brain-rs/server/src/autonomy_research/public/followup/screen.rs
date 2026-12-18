use super::*;

const REVIEW_INTERVAL: i64 = 20;

// Record the reason to use saved evidence without changing the provider's deadline.
pub(in crate::autonomy_research::public) fn set_waiting(
    db: &Connection,
    did: &str,
    waiting: bool,
) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO genesis_screening_schedule (did, waiting, next_due) VALUES (?1, ?2, 0)
         ON CONFLICT(did) DO UPDATE SET waiting = excluded.waiting",
        params![did, waiting],
    )?;
    Ok(())
}

pub(in crate::autonomy_research::public) fn waiting(db: &Connection, did: &str) -> bool {
    db.query_row(
        "SELECT waiting FROM genesis_screening_schedule WHERE did=?1",
        [did],
        |row| row.get(0),
    )
    .unwrap_or(false)
}

fn screen_article(record: &Record) -> Option<(String, String)> {
    let source = record.job.sources.first()?;
    let finding = record.job.findings.as_ref()?.first()?;
    let doi = finding.url.strip_prefix("https://doi.org/")?;
    if doi_url(doi).as_ref() != Some(&finding.url) || source.excerpt.is_empty() {
        return None;
    }
    // Quote measured context where the abstract actually reports it. Leave comparison
    // candidates open when the abstract omits units, method or observational scale.
    let mut quantitative = None;
    let mut context = None;
    for sentence in source.excerpt.split(". ").map(str::trim) {
        let sentence_lower = sentence.to_ascii_lowercase();
        if quantitative.is_none()
            && sentence.bytes().any(|byte| byte.is_ascii_digit())
            && [
                "%", " cycle", " mah", " wh/", " life", " sample", " mm", " mpa", " year",
            ]
            .iter()
            .any(|term| sentence_lower.contains(term))
        {
            quantitative = Some(sentence.chars().take(400).collect::<String>());
        }
        if context.is_none()
            && [
                "method",
                "experiment",
                "simulation",
                "cell",
                "site",
                "survey",
                " case study",
            ]
            .iter()
            .any(|term| sentence_lower.contains(term))
        {
            context = Some(sentence.chars().take(400).collect::<String>());
        }
    }
    let has_measurement = quantitative.is_some();
    let context = context.filter(|text| Some(text) != quantitative.as_ref());
    let body = format!(
        "{}\n{}\nResearch question: {}\nRetrieved {} · response SHA-256 {}\n\n         Measurement evidence in the saved abstract\n{}\n\n         Method or study setting in the saved abstract\n{}\n\n         Next check\n{}",
        record.title,
        finding.url,
        record.job.topic,
        finding.fetched_at,
        finding.body_sha256,
        quantitative.as_deref().unwrap_or("No eligible quantitative passage found in this abstract."),
        context.as_deref().unwrap_or("Check the full paper for separate method and scale details."),
        if has_measurement {
            "Verify the units, conditions and study scale in the full paper before comparing this result."
        } else {
            "Use this as a background lead. A comparison needs a recorded metric and conditions."
        },
    );
    Some((format!("Source screening · {doi}"), body))
}

// P-CACHEDREAD-01. The wiki page and the source claim commit or roll back together.
// The turn already belongs to this Brain. Clock and permission are injected in tests.
pub(in crate::autonomy_research::public) fn run(
    db: &Connection,
    did: &str,
    now: i64,
    current: bool,
) -> rusqlite::Result<bool> {
    if !current {
        return Ok(false);
    }
    let tx = db.unchecked_transaction()?;
    let can_run = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM genesis_screening_schedule
         WHERE did=?1 AND waiting=1 AND next_due<=?2)",
        params![did, now],
        |row| row.get::<_, bool>(0),
    )?;
    if !can_run {
        return Ok(false);
    }
    let selected = {
        let mut query = tx.prepare(
            "SELECT source.job_id, source.record FROM autonomous_public_research source
             LEFT JOIN genesis_screened_sources reviewed ON reviewed.job_id=source.job_id
             WHERE source.did=?1 AND source.job_id GLOB 'crossref:*' AND reviewed.job_id IS NULL
             ORDER BY source.rowid LIMIT 32",
        )?;
        let rows = query.query_map([did], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut candidate = None;
        for row in rows {
            let (id, raw) = row?;
            let Ok(record) = serde_json::from_str::<Record>(&raw) else {
                continue;
            };
            let Some((title, body)) = screen_article(&record) else {
                continue;
            };
            let occupied = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM wiki_pages WHERE title=?1)",
                [&title],
                |row| row.get::<_, bool>(0),
            )?;
            if !occupied {
                candidate = Some((id, title, body));
                break;
            }
        }
        candidate
    };
    let Some((id, title, body)) = selected else {
        return Ok(false);
    };
    let timestamp = crate::brain::now_isoformat();
    tx.execute(
        "INSERT INTO wiki_pages(title,category,content,source,updated_at,created_at)
         VALUES (?1,'research',?2,'genesis-source-screening',?3,?3)",
        params![title, body, timestamp],
    )?;
    tx.execute(
        "INSERT INTO genesis_screened_sources (job_id) VALUES (?1)",
        [&id],
    )?;
    tx.execute(
        "UPDATE genesis_screening_schedule SET next_due=?2 WHERE did=?1",
        params![did, now.saturating_add(REVIEW_INTERVAL)],
    )?;
    tx.commit()?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngSeed, TestRunner};

    // Minimal counterexample from the missing waiting guard (seed 3171).
    // One saved source must stay queued on an authorized turn that is not waiting.
    // P-CACHEDREAD-01
    #[test]
    fn source_claim_and_provider_deadline_survive_repeated_turns() {
        let seed = std::env::var("PBT_SEED")
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(1);
        eprintln!("[P-CACHEDREAD-01] PBT_SEED={seed} PBT_CASES=1000");
        let mut runner = TestRunner::new(Config {
            cases: 1000,
            rng_seed: RngSeed::Fixed(seed),
            failure_persistence: None,
            ..Config::default()
        });
        runner.run(
            &(0..=4usize, prop::collection::vec((0..=30i64, any::<bool>(), any::<bool>()), 1..16)),
            |(source_count, turns)| {
                let did = "screen-test";
                let db = crate::store::memory_only().unwrap();
                db.execute_batch(SCHEMA).unwrap();
                let query = reserve(&db, did, 0).unwrap().unwrap();
                backoff(&db, did, 0, 900).unwrap();
                let items: Vec<_> = (0..source_count).map(|i| serde_json::json!({
                    "DOI": format!("10.9999/{i}"),
                    "title":["Solid state battery cycle life test"],
                    "abstract":format!("The tested battery cell retained {}% of baseline capacity after 300 cycles.", i + 80)
                })).collect();
                let bytes=serde_json::to_vec(&serde_json::json!({"status":"ok","message":{"items":items}})).unwrap();
                prop_assert_eq!(save(&db, did, query, &bytes).unwrap(), source_count);
                prop_assert_eq!(save(&db, did, query, &bytes).unwrap(), 0);
                let mut now = 0;
                let mut due = 0;
                let mut finished = 0;
                for (skip, waiting, current) in turns {
                    now += skip;
                    set_waiting(&db, did, waiting).unwrap();
                    let expected = current && waiting && now >= due && finished < source_count;
                    prop_assert_eq!(run(&db, did, now, current).unwrap(), expected);
                    if expected {
                        due = now + 20;
                        finished += 1;
                    }
                    let (pages, refs): (usize, usize) = db.query_row(
                        "SELECT count(*), sum(CASE WHEN content LIKE '%https://doi.org/10.9999/%after 300 cycles%' THEN 1 ELSE 0 END)
                         FROM wiki_pages WHERE category='research' AND source='genesis-source-screening'",
                        [], |r| Ok((r.get(0)?,r.get::<_, Option<usize>>(1)?.unwrap_or_default()))
                    ).unwrap();
                    prop_assert_eq!((pages, refs), (finished, finished));
                    prop_assert!(reserve(&db, did, now).unwrap().is_none());
                }
                Ok(())
            }
        ).unwrap();
    }
}
