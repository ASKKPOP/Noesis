//! Compaction asking a model (P-COMPACT-01, P-COMPACT-04): a model that answers, fails, answers empty, is too slow,
//! or is missing — compaction never fails and never waits past its timeout.

use std::time::{Duration, Instant};

use noesis_brain::compact::{self, Turn};
use noesis_brain_server::compact::compact;
use noesis_brain_server::hooks::{BoxFuture, HookModel};

struct Model(&'static str, Duration);

impl HookModel for Model {
    fn ask(&self, _prompt: String) -> BoxFuture<Result<String, String>> {
        let (reply, wait) = (self.0, self.1);
        Box::pin(async move {
            tokio::time::sleep(wait).await;
            if reply == "ERR" { Err("model down".into()) } else { Ok(reply.to_string()) }
        })
    }
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
}

fn long() -> Vec<Turn> {
    (0..12).map(|i| Turn::text(if i % 2 == 0 { "user" } else { "assistant" }, &"w".repeat(300))).collect()
}

#[test]
fn p_compact_04_every_model_outcome() {
    let turns = long();
    let start = compact::cut(&turns, 1000).unwrap();
    let cases: [(Option<Model>, bool); 5] = [
        (Some(Model("we decided X", Duration::ZERO)), true),
        (Some(Model("ERR", Duration::ZERO)), false),
        (Some(Model("   ", Duration::ZERO)), false),
        (Some(Model("too late", Duration::from_secs(5))), false),
        (None, false),
    ];
    for (model, summarised) in cases {
        let t0 = Instant::now();
        let out = rt().block_on(compact(model.as_ref().map(|m| m as &dyn HookModel), turns.clone(), 1000, Duration::from_millis(300)));
        assert!(t0.elapsed() < Duration::from_secs(2), "never waits past the timeout");
        assert_eq!(&out[1..], &turns[start..]);
        if summarised {
            assert_eq!(out[0].text, format!("{}\nwe decided X", compact::SUMMARY_HEADING));
        } else {
            assert_eq!(out[0].text, format!("[Earlier conversation dropped: {start} turns]"));
        }
    }
}

#[test]
fn p_compact_01_small_conversations_are_left_alone() {
    let turns: Vec<Turn> = (0..4).map(|_| Turn::text("user", "short")).collect();
    let out = rt().block_on(compact(Some(&Model("never asked", Duration::ZERO)), turns.clone(), 100_000, Duration::from_secs(1)));
    assert_eq!(out, turns);
}
