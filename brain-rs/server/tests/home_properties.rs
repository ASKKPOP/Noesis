//! A Nous's home read from real folders (P-SKILLFILE-01, P-SKILLFILE-03, P-NOUSMD-01): generated skill folders
//! on disk, symlinks pointing out of the home, and Sophia's shipped home.
//!
//! Seed: `PBT_SEED` repeats a run (it is printed either way). Cases: `PBT_CASES` (default 1000; 1/5 here,
//! each case writes folders).

use std::path::Path;

use noesis_brain::json::Value;
use noesis_brain::skills;
use noesis_brain_server::home::{call_skill, load_home, skill_tool};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

fn runner(name: &str) -> TestRunner {
    let seed: u64 = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or_else(rand_seed);
    let cases: u32 = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(1000) / 5;
    eprintln!("[{name}] PBT_SEED={seed} PBT_CASES={cases}");
    let mut bytes = [0u8; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    let config = Config { cases: cases.max(20), failure_persistence: None, max_shrink_iters: 200, ..Config::default() };
    TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes))
}

fn rand_seed() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(std::process::id() as u64);
    h.finish()
}

#[test]
fn p_skillfile_01_folders_on_disk() {
    let entry = ("[a-z][a-z0-9-]{0,6}|Bad|x y", "[a-z][a-z0-9-]{0,6}", prop::bool::weighted(0.8), "[a-z ]{0,12}");
    runner("p_skillfile_01_disk").run(&prop::collection::vec(entry, 0..6), |entries| {
        let dir = tempfile::tempdir().unwrap();
        let mut want = std::collections::BTreeMap::new();
        for (folder, name, good, body) in &entries {
            let d = dir.path().join("skills").join(folder);
            std::fs::create_dir_all(&d).unwrap();
            let desc = if *good { "about it" } else { "" };
            std::fs::write(d.join("SKILL.md"), format!("---\nname: {name}\ndescription: {desc}\n---\n{body}")).unwrap();
            want.remove(folder);
            if *good && name == folder && skills::valid_name(name) {
                want.insert(folder.clone(), body.clone());
            }
        }
        let home = load_home(Some(dir.path()));
        let got: Vec<&str> = home.skills.iter().map(|s| s.name.as_str()).collect();
        prop_assert_eq!(got, want.keys().map(|k| k.as_str()).collect::<Vec<_>>());
        for s in &home.skills {
            prop_assert_eq!(&s.body, &want[&s.name]);
        }
        Ok(())
    }).unwrap();
}

#[test]
fn p_skillfile_03_nothing_outside_the_home() {
    let dir = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let secret = outside.path().join("SKILL.md");
    std::fs::write(&secret, "---\nname: leak\ndescription: x\n---\nSECRET").unwrap();
    std::fs::write(outside.path().join("notes.txt"), "SECRET NOTES").unwrap();
    let skills_dir = dir.path().join("skills");
    std::fs::create_dir_all(skills_dir.join("ok")).unwrap();
    std::os::unix::fs::symlink(outside.path(), skills_dir.join("leak")).unwrap();
    std::os::unix::fs::symlink(&secret, skills_dir.join("ok").join("SKILL.md")).unwrap();
    std::fs::create_dir_all(skills_dir.join("fine")).unwrap();
    std::fs::write(skills_dir.join("fine").join("SKILL.md"), "---\nname: fine\ndescription: ok\n---\nBODY").unwrap();
    std::os::unix::fs::symlink(outside.path().join("notes.txt"), skills_dir.join("fine").join("notes.txt")).unwrap();
    std::os::unix::fs::symlink(&secret, dir.path().join("NOUS.md")).unwrap();
    let home = load_home(Some(dir.path()));
    assert_eq!(home.skills.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), vec!["fine"]);
    assert!(home.skills[0].files.is_empty(), "a symlink out of the home is not listed");
    assert_eq!(home.nous_md, "");
    for ask in ["leak", "../leak", "/etc/passwd", "fine/../leak"] {
        let input = Value::Object(vec![("name".into(), Value::Str(ask.into()))]);
        assert!(call_skill(&home, &input).is_err(), "{ask}");
    }
}

#[test]
fn p_nousmd_01_no_home_is_identical() {
    assert!(load_home(None).is_empty());
    let dir = tempfile::tempdir().unwrap();
    assert!(load_home(Some(dir.path())).is_empty());
    assert!(load_home(Some(&dir.path().join("missing"))).is_empty());
    std::fs::write(dir.path().join("NOUS.md"), "  \n").unwrap();
    assert_eq!(skills::compose("FROZEN", &load_home(Some(dir.path()))), "FROZEN");
}

#[test]
fn sophia_home_loads_whole() {
    let home = load_home(Some(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../brain/data/nous/sophia")));
    assert!(home.nous_md.starts_with("# Sophia"));
    assert_eq!(home.skills.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), vec!["research-notes", "weekly-review"]);
    let input = Value::Object(vec![("name".into(), Value::Str("weekly-review".into()))]);
    assert!(call_skill(&home, &input).unwrap().starts_with("# Skill: weekly-review\n\n# Weekly review"));
    let prompt = skills::compose("FROZEN", &home);
    assert!(prompt.contains("- research-notes: Research one question"));
    assert!(!prompt.contains("# Weekly review"));
    assert_eq!(skill_tool().name, "Skill");
}
