//! P-DASH-02: boards made by `board::Board` (only entries its rules accept, as `board.jsonl` holds them), with
//! each subtask's state as this Board records it. The Nous app's Dashboard (`apps/nous-mac` `Dashboard.subtasks`)
//! is tested against the same file, so the app shows every subtask exactly where the Brain's board has it.
//!
//! `RECORD_BOARD_SUBTASKS=1 cargo test --test board_subtasks` writes the file again (seed 20261203, 1,000 boards).

use noesis_brain::board::{Board, Kind, Member};
use serde_json::{json, Value};

const PATH: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/board-subtasks.json");
const SEED: u64 = 20261203;
const HELPERS: [&str; 3] = ["researcher", "writer", "checker"];

struct Gen(u64);
impl Gen {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E3779B97F4A7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
        z ^ (z >> 31)
    }
    fn int(&mut self, n: u64) -> u64 {
        self.next() % n.max(1)
    }
}

/// One line of `board.jsonl`, as `server/src/board.rs` writes it.
fn line(seq: u64, by: &Member, kind: &Kind, text: &str) -> String {
    let mut o = serde_json::Map::new();
    o.insert("seq".into(), json!(seq));
    o.insert("by".into(), json!(by.label()));
    o.insert("text".into(), json!(text));
    let k = match kind {
        Kind::Announce => "announce",
        Kind::Assign { helper } => { o.insert("helper".into(), json!(helper)); "assign" }
        Kind::Note => "note",
        Kind::Subtask => "subtask",
        Kind::Take { subtask } => { o.insert("subtask".into(), json!(subtask)); "take" }
        Kind::Finish { subtask } => { o.insert("subtask".into(), json!(subtask)); "finish" }
        Kind::Land { subtask, passed } => {
            o.insert("subtask".into(), json!(subtask));
            o.insert("passed".into(), json!(passed));
            "land"
        }
    };
    o.insert("kind".into(), json!(k));
    Value::Object(o).to_string()
}

fn generate(g: &mut Gen) -> Vec<String> {
    let mut board = Board::new(HELPERS.iter().map(|h| h.to_string()).collect());
    let mut lines = Vec::new();
    for _ in 0..g.int(40) {
        let mut by = if g.int(4) == 0 { Member::Lead } else { Member::Helper(HELPERS[g.int(3) as usize].into()) };
        // Mostly a real subtask (and, to finish or land it, mostly its owner); now and then any number.
        let subs: Vec<u64> = board.entries().iter().filter(|e| e.kind == Kind::Subtask).map(|e| e.seq).collect();
        let near = board.entries().last().map_or(1, |e| e.seq + 1);
        let id = if !subs.is_empty() && g.int(5) != 0 { subs[g.int(subs.len() as u64) as usize] } else { g.int(near + 1) };
        let owner = board.owner(id).map(|h| h.to_string());
        let kind = match g.int(11) {
            0 => Kind::Announce,
            1 => Kind::Note,
            2 | 3 => Kind::Subtask,
            4 | 5 => Kind::Take { subtask: id },
            6 | 7 => Kind::Finish { subtask: id },
            8 | 9 => Kind::Land { subtask: id, passed: g.int(2) == 0 },
            _ => Kind::Assign { helper: HELPERS[g.int(3) as usize].into() },
        };
        if matches!(kind, Kind::Finish { .. } | Kind::Land { .. }) && g.int(5) != 0 {
            if let Some(o) = owner { by = Member::Helper(o) }
        }
        let text = if matches!(kind, Kind::Take { .. }) && g.int(2) == 0 { String::new() } else { format!("work {}", g.int(1000)) };
        if let Ok(e) = board.write(by, kind, &text) {
            lines.push(line(e.seq, &e.by, &e.kind, &e.text));
        }
    }
    lines
}

/// Each subtask and where it stands, from the board's own entries.
fn expected(lines: &[String]) -> Value {
    let entries: Vec<Value> = lines.iter().map(|l| serde_json::from_str(l).unwrap()).collect();
    let mut out = Vec::new();
    for e in entries.iter().filter(|e| e["kind"] == "subtask") {
        let id = e["seq"].as_u64().unwrap();
        let about = |k: &str| entries.iter().find(|x| x["kind"] == k && x["subtask"].as_u64() == Some(id));
        let state = match (about("take"), about("finish"), about("land")) {
            (None, _, _) => json!({"state": "open"}),
            (Some(t), None, _) => json!({"state": "taken", "by": t["by"].as_str().unwrap().trim_start_matches("helper:")}),
            (Some(t), Some(_), None) => json!({"state": "finished", "by": t["by"].as_str().unwrap().trim_start_matches("helper:")}),
            (Some(t), Some(_), Some(l)) => json!({"state": "landed", "by": t["by"].as_str().unwrap().trim_start_matches("helper:"), "passed": l["passed"]}),
        };
        out.push(json!({"id": id, "text": e["text"], "expect": state}));
    }
    Value::Array(out)
}

#[test]
fn board_subtasks_fixture() {
    if std::env::var("RECORD_BOARD_SUBTASKS").is_ok() {
        let mut g = Gen(SEED);
        let boards: Vec<Value> = (0..1000)
            .map(|_| {
                let lines = generate(&mut g);
                json!({"lines": lines, "subtasks": expected(&lines)})
            })
            .collect();
        let doc = json!({"seed": SEED, "boards": boards});
        std::fs::write(PATH, serde_json::to_string_pretty(&doc).unwrap() + "\n").unwrap();
    }
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(PATH).unwrap()).unwrap();
    let boards = doc["boards"].as_array().unwrap();
    assert!(boards.len() >= 1000);
    let (mut subtasks, mut landed) = (0, 0);
    for b in boards {
        let lines: Vec<String> = b["lines"].as_array().unwrap().iter().map(|l| l.as_str().unwrap().to_string()).collect();
        // Every board in the file is one this Board accepts entry by entry, and the recorded states follow from it.
        let mut board = Board::new(HELPERS.iter().map(|h| h.to_string()).collect());
        for l in &lines {
            let v: Value = serde_json::from_str(l).unwrap();
            let by = Member::parse(v["by"].as_str().unwrap()).unwrap();
            let id = v["subtask"].as_u64().unwrap_or(0);
            let kind = match v["kind"].as_str().unwrap() {
                "announce" => Kind::Announce,
                "note" => Kind::Note,
                "subtask" => Kind::Subtask,
                "take" => Kind::Take { subtask: id },
                "finish" => Kind::Finish { subtask: id },
                "land" => Kind::Land { subtask: id, passed: v["passed"] == true },
                _ => Kind::Assign { helper: v["helper"].as_str().unwrap().into() },
            };
            assert!(board.write(by, kind, v["text"].as_str().unwrap()).is_ok(), "{l}");
        }
        assert_eq!(b["subtasks"], expected(&lines));
        for s in b["subtasks"].as_array().unwrap() {
            subtasks += 1;
            if s["expect"]["state"] == "landed" {
                landed += 1;
            }
            if let Some(by) = s["expect"]["by"].as_str() {
                assert_eq!(board.owner(s["id"].as_u64().unwrap()), Some(by));
            }
        }
    }
    eprintln!("[P-DASH-02] boards={} subtasks={subtasks} landed={landed} seed={SEED}", boards.len());
    assert!(landed > 50, "the generator must reach landed subtasks");
}
