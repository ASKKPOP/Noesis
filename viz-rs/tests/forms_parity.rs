//! Replays fixtures/forms-parity.json (recorded from the crew viewer's `blockForm` by the builder's
//! scripts/record-forms-parity.mjs) against the Rust module forms: the same parts, in the same order.

use noesis_viz::crew_forms::{block_form, hull_cells, FormPrim};
use serde_json::Value;

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() <= 1e-9 * (1.0 + a.abs().max(b.abs()))
}

#[test]
fn forms_match_the_crew_viewer() {
    let f: Value = serde_json::from_str(include_str!("../fixtures/forms-parity.json")).unwrap();
    let cases = f["cases"].as_array().unwrap();
    assert!(cases.len() >= 400, "the fixture holds {} cases", cases.len());
    let (mut parts, mut kinds) = (0usize, std::collections::HashSet::new());
    for (n, c) in cases.iter().enumerate() {
        let wing = c["wing"].as_str().unwrap();
        let num = |k: &str| c[k].as_f64().unwrap();
        let hs: Vec<f64> = c["hs"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        let hh = |k: i64| hs[(k as usize) % hs.len()];
        let got = block_form(wing, num("L"), num("W"), num("H"), &hh);
        let want = c["parts"].as_array().unwrap();
        assert_eq!(got.len(), want.len(), "case {n} (wing {wing}): part count");
        for (i, (g, w)) in got.iter().zip(want).enumerate() {
            let prim = match w["p"].as_str().unwrap() {
                "box" => FormPrim::Box,
                other => panic!("case {n}: primitive {other} (operator 2026-12-09: boxes only)"),
            };
            assert_eq!(g.prim, prim, "case {n} (wing {wing}) part {i}: primitive");
            assert_eq!(g.glow, w["glow"].as_bool().unwrap(), "case {n} (wing {wing}) part {i}: glow");
            for (name, have) in [("c", g.c), ("s", g.s), ("col", g.col)] {
                for (d, have) in have.iter().enumerate() {
                    let want = w[name][d].as_f64().unwrap();
                    assert!(close(*have, want), "case {n} (wing {wing}) part {i}: {name}[{d}] = {have}, the viewer has {want}");
                }
            }
            parts += 1;
        }
        kinds.insert((wing.to_string(), ((hh(90) * 3.0).floor() as usize).min(2)));
    }
    // every form of every wing was replayed (6 wings x 3 forms, and the wing with none)
    assert_eq!(kinds.iter().filter(|(w, _)| w != "P").count(), 18, "forms covered: {kinds:?}");
    assert!(parts > 4000, "only {parts} parts replayed");
}

#[test]
fn hull_blocks_match_the_crew_viewer() {
    let f: Value = serde_json::from_str(include_str!("../fixtures/forms-parity.json")).unwrap();
    let cases = f["hull"].as_array().unwrap();
    assert!(cases.len() >= 12, "the fixture holds {} hull surfaces", cases.len());
    let mut cells = 0usize;
    for (n, c) in cases.iter().enumerate() {
        let num = |k: &str| c[k].as_f64().unwrap();
        let hs: Vec<f64> = c["hs"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        let hh = |k: i64| hs[(k as usize) % hs.len()];
        let got = hull_cells(num("S"), num("D"), &hh, num("tall"));
        let want = c["cells"].as_array().unwrap();
        assert_eq!(got.len(), want.len(), "surface {n}: cell count");
        for (i, (g, w)) in got.iter().zip(want).enumerate() {
            for (d, have) in [g.s0, g.s1, g.d0, g.d1, g.h, g.tone as f64].into_iter().enumerate() {
                let want = w[d].as_f64().unwrap();
                assert!(close(have, want), "surface {n} cell {i}: field {d} = {have}, the viewer has {want}");
            }
            cells += 1;
        }
    }
    assert!(cells > 2000, "only {cells} cells replayed");
}
