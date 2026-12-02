//! Property tests for `noesis_brain::skills` (P-NOUSMD-01, P-NOUSMD-02, P-SKILLFILE-01, P-SKILLFILE-02),
//! generated inputs only. The same IDs mark verification/tla/SkillLoad.tla and
//! verification/lean/Verification/NousHome.lean; reading real folders is server/tests/home_properties.rs.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000).

use noesis_brain::skills::{self, Home, Skill, NOUS_MD_MAX};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(rand_seed);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000);
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases, failure_persistence: None, max_shrink_iters: 2000, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn rand_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(std::process::id() as u64);
    h.finish()
}

fn name() -> impl Strategy<Value = String> {
    prop_oneof![
        "[a-z0-9][a-z0-9-]{0,10}",
        prop::sample::select(vec!["Bad".to_string(), "-x".into(), "a b".into(), "".into(), "x".repeat(70)]),
    ]
}

fn skill_text() -> impl Strategy<Value = (String, String, String, String, u8)> {
    (name(), name(), prop_oneof!["[a-z .,]{1,40}", Just(String::new()), Just("d".repeat(501))],
     "[a-z \n#*-]{0,60}", 0u8..4)
}

fn render(name: &str, desc: &str, body: &str, broken: u8) -> String {
    match broken {
        1 => format!("name: {name}\ndescription: {desc}\n\n{body}"),
        2 => format!("---\nname: {name}\ndescription: {desc}\n{body}"),
        _ => format!("---\nname: {name}\ndescription: {desc}\n---\n{body}"),
    }
}

#[test]
fn p_skillfile_01_valid_whole_or_skipped() {
    runner("p_skillfile_01").run(&skill_text(), |(folder, name, desc, body, broken)| {
        let got = skills::parse_skill(&render(&name, &desc, &body, broken), &folder);
        let d = noesis_brain::pytext::strip(&desc);
        let want = broken != 1 && broken != 2 && name == folder && skills::valid_name(&name) && !d.is_empty()
            && d.chars().count() <= 500;
        prop_assert_eq!(got.is_some(), want);
        if let Some((n, de, b)) = got {
            prop_assert_eq!(n, folder);
            prop_assert_eq!(de, d.to_string());
            prop_assert_eq!(b, body);
        }
        Ok(())
    }).unwrap();
    runner("p_skillfile_01_any_text").run(&(".{0,80}", name()), |(text, folder)| {
        if let Some((n, d, _)) = skills::parse_skill(&text, &folder) {
            prop_assert!(n == folder && skills::valid_name(&n) && !d.is_empty() && !d.contains('\n'));
        }
        Ok(())
    }).unwrap();
}

fn home() -> impl Strategy<Value = Home> {
    let md = prop_oneof![Just(String::new()), Just("   \n".to_string()), "[a-zA-Z .\n]{1,50}",
                         Just("N".repeat(NOUS_MD_MAX + 5))];
    let sk = prop::collection::btree_map("[a-z][a-z0-9-]{0,6}", ("[a-z ]{1,20}", "BODY [a-z]{1,10}"), 0..4)
        .prop_map(|m| m.into_iter().map(|(n, (d, b))| Skill { name: n, description: d, body: b, files: vec![] }).collect());
    (md, sk).prop_map(|(nous_md, skills)| Home { nous_md, skills })
}

#[test]
fn p_nousmd_01_02_compose() {
    runner("p_nousmd").run(&(home(), "[A-Za-z .\n]{0,40}"), |(h, prompt)| {
        let out = skills::compose(&prompt, &h);
        if h.is_empty() {
            // P-NOUSMD-01: byte-identical
            prop_assert_eq!(out, prompt);
            return Ok(());
        }
        let layer = out.strip_prefix(&format!("{prompt}\n\n")).expect("frozen prompt first, untouched");
        let md = noesis_brain::pytext::strip(&h.nous_md);
        let mut rest = layer;
        if !md.is_empty() {
            prop_assert!(rest.starts_with(skills::NOUS_MD_HEADING));
            if md.chars().count() > NOUS_MD_MAX {
                prop_assert!(rest.contains("[… NOUS.md cut at 8,000 characters]"));
            } else {
                prop_assert!(rest.contains(md));
            }
            rest = rest.split(skills::SKILLS_HEADING).nth(1).unwrap_or("");
        } else {
            rest = rest.strip_prefix(skills::SKILLS_HEADING).unwrap();
        }
        if !h.skills.is_empty() {
            let lines: Vec<&str> = rest.lines().filter(|l| l.starts_with("- ")).collect();
            let want: Vec<String> = h.skills.iter().map(|s| format!("- {}: {}", s.name, s.description)).collect();
            prop_assert_eq!(lines, want.iter().map(|s| s.as_str()).collect::<Vec<_>>());
            for s in &h.skills {
                prop_assert!(!out.contains(&s.body), "a skill body is never in the prompt");
            }
        }
        Ok(())
    }).unwrap();
}

#[test]
fn p_skillfile_02_body_only_by_name() {
    runner("p_skillfile_02").run(&(home(), prop::option::of("[a-z./-]{0,8}")), |(h, ask)| {
        match skills::skill_result(&h, ask.as_deref()) {
            Ok(text) => {
                let s = h.skills.iter().find(|s| Some(s.name.as_str()) == ask.as_deref()).expect("only a named skill");
                prop_assert!(text.contains(&s.body));
                for other in h.skills.iter().filter(|o| o.name != s.name) {
                    prop_assert!(!text.contains(&other.body) || s.body.contains(&other.body));
                }
            }
            Err(msg) => {
                prop_assert!(h.skills.iter().all(|s| Some(s.name.as_str()) != ask.as_deref()));
                prop_assert!(!msg.contains("BODY"));
            }
        }
        Ok(())
    }).unwrap();
}
