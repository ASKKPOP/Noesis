//! The synopsis synthesizer (`synopsis/synthesizer.py`): a deterministic "seeing together" of a
//! Nous's recent memories. Each source is cut into sentences, repeated points are counted across
//! sources, and the most recurrent (then longest, then first seen) become the digest.

use crate::pytext::{split_words, strip};

/// A candidate point must be at least this many characters.
pub const MIN_POINT_LEN: usize = 12;
/// The digest keeps at most this many points.
pub const MAX_POINTS: usize = 7;

#[derive(Debug, Clone, PartialEq)]
pub struct Synopsis {
    pub topic: String,
    pub key_points: Vec<String>,
    pub source_titles: Vec<String>,
    pub outline: String,
    pub created_tick: i64,
}

/// `re.split(r"[.!?\n]+", content)`, each fragment stripped, kept when long enough, and ended
/// with a full stop.
fn points(content: &str) -> Vec<String> {
    content
        .split(['.', '!', '?', '\n'])
        .map(strip)
        .filter(|f| f.chars().count() >= MIN_POINT_LEN)
        .map(|f| if f.ends_with(['.', '!', '?']) { f.to_string() } else { format!("{f}.") })
        .collect()
}

/// `Synthesizer.synthesize(topic, sources, tick)`; `sources` are (title, content).
pub fn synthesize(topic: &str, sources: &[(String, String)], tick: i64) -> Synopsis {
    let mut order: Vec<String> = Vec::new();
    let mut display: Vec<String> = Vec::new();
    let mut counts: Vec<usize> = Vec::new();
    for (_, content) in sources {
        let mut seen_here: Vec<String> = Vec::new();
        for raw in points(content) {
            let key = split_words(&raw.to_lowercase()).collect::<Vec<_>>().join(" ");
            if seen_here.contains(&key) {
                continue;
            }
            seen_here.push(key.clone());
            match order.iter().position(|k| *k == key) {
                Some(i) => counts[i] += 1,
                None => {
                    order.push(key);
                    display.push(raw);
                    counts.push(1);
                }
            }
        }
    }
    let mut ranked: Vec<usize> = (0..order.len()).collect();
    ranked.sort_by_key(|&i| (std::cmp::Reverse(counts[i]), std::cmp::Reverse(display[i].chars().count()), i));
    let key_points: Vec<String> = ranked.iter().take(MAX_POINTS).map(|&i| display[i].clone()).collect();
    let mut outline = vec![format!("# {topic}"), String::new()];
    outline.extend(key_points.iter().enumerate().map(|(i, p)| format!("{}. {p}", i + 1)));
    Synopsis {
        topic: topic.to_string(),
        key_points,
        source_titles: sources.iter().map(|(t, _)| t.clone()).collect(),
        outline: outline.join("\n"),
        created_tick: tick,
    }
}
