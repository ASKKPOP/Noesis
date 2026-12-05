//! Replays `brain/parity/fixtures/work_logic.json` — what the Python Brain decides about a Work —
//! against `noesis_brain::work_logic` (P-NOUSWORK-01, 02).

use noesis_brain::json::{self, Object, Value};
use noesis_brain::work_logic::{self as work, Detail, Step};
use serde_json::Value as J;

fn fixture() -> J {
    let path = format!("{}/../brain/parity/fixtures/work_logic.json", env!("CARGO_MANIFEST_DIR"));
    let doc: J = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(doc["fixture"], "work_logic");
    assert_eq!(doc["version"], 1);
    doc
}

/// A fixture value as the Brain's own JSON reader holds it (integers of any size kept).
fn value(v: &J) -> Value {
    json::parse(&serde_json::to_string(v).unwrap()).unwrap()
}

fn detail(d: &Detail, number: &str, text: &str) -> Value {
    Value::Object(vec![(number.into(), Value::Int(d.number)), (text.into(), Value::Str(d.text.clone()))])
}

fn body(b: Option<Object>) -> Value {
    b.map_or(Value::Null, Value::Object)
}

#[test]
fn what_a_work_card_means_matches_python() {
    let doc = fixture();
    assert_eq!(doc["abilities"], work::ABILITIES);
    let routes: Vec<&str> = doc["routes"].as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(routes, Step::ALL.map(Step::as_str).to_vec());
    for (step, route) in doc["routes"].as_object().unwrap() {
        assert_eq!(route, step);
    }

    let (mut steps, mut plans, mut checks, mut prompts) = (0, 0, 0, 0);
    for (i, case) in doc["cards"].as_array().unwrap().iter().enumerate() {
        let card = json::parse(case["card"].as_str().unwrap()).unwrap();
        let me = case["me"].as_str().unwrap();
        let step = work::my_step(&card, me);
        assert_eq!(step.map(Step::as_str), case["step"].as_str(), "step {i}");
        steps += usize::from(step.is_some());

        let version = work::card_version(&card).map(|v| match v {
            Value::Int(n) => n.to_string(),
            Value::BigInt(n) => n,
            other => panic!("version {other:?}"),
        });
        assert_eq!(version.as_deref(), case["version"].as_str(), "version {i}");

        let plan = work::next_plan_step(&card);
        assert_eq!(plan.as_ref().map_or(Value::Null, |d| detail(d, "step", "do")), value(&case["plan"]), "plan {i}");
        plans += usize::from(plan.is_some());
        let check = work::next_check(&card);
        assert_eq!(check.as_ref().map_or(Value::Null, |d| detail(d, "check", "text")), value(&case["check"]), "check {i}");
        checks += usize::from(check.is_some());

        if let Value::Object(fields) = &card {
            assert_eq!(work::card_brief(fields), case["brief"].as_str().unwrap(), "brief {i}");
            let asked = Step::ALL.into_iter().find(|s| case["asked"] == s.as_str()).unwrap();
            let about = match asked {
                Step::Build => plan.as_ref(),
                Step::Test => check.as_ref(),
                _ => None,
            };
            assert_eq!(work::prompt_for(asked, fields, about), case["prompt"].as_str().unwrap(), "prompt {i}");
            prompts += 1;
        } else {
            assert!(case.get("brief").is_none(), "brief {i}");
        }
    }
    assert!(steps >= 80 && plans >= 80 && checks >= 80 && prompts >= 400, "{steps} {plans} {checks} {prompts}");
}

#[test]
fn what_is_sent_for_a_model_answer_matches_python() {
    let doc = fixture();
    let mut sent = [0usize; 6];
    for (i, case) in doc["answers"].as_array().unwrap().iter().enumerate() {
        let said = value(&case["said"]);
        let step = case["step"].as_i64().unwrap();
        let got = [
            ("answer", work::parse_answer(&said)),
            ("test", work::parse_test(&said, step)),
            ("verify", work::parse_verify(&said)),
            ("deploy", work::parse_deploy(&said)),
            ("notice", work::parse_notice(&said)),
            ("build", work::build_body(step, &value(&case["outcome"]))),
        ];
        for (n, (name, b)) in got.into_iter().enumerate() {
            sent[n] += usize::from(b.is_some());
            assert_eq!(body(b), value(&case[name]), "{name} {i}: {said:?}");
        }
    }
    assert!(sent.iter().all(|n| *n >= 150), "{sent:?}");
}
