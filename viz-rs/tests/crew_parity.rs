//! P-CREWLAYOUT-03: replays fixtures/crew-parity.json (recorded from the TypeScript by the
//! dashboard's test/crew-layout-parity.test.ts) against the Rust crew layout, within 1e-6: the
//! published Genesis and 150 generated models.

use noesis_viz::crew_layout::*;
use serde_json::Value;

const TOL: f64 = 1e-6;

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/crew-parity.json")).unwrap()
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or_else(|| panic!("not a number: {v}"))
}
fn close(what: &str, got: f64, want: &Value) {
    let w = num(want);
    assert!((got - w).abs() <= TOL, "{what}: rust {got} vs ts {w}");
}
fn close3(what: &str, got: V3, want: &Value) {
    for i in 0..3 {
        close(&format!("{what}[{i}]"), got[i], &want[i]);
    }
}

fn check(name: &str, model: &Value, want: &Value) {
    let m: CrewModel = serde_json::from_value(model.clone()).unwrap_or_else(|e| panic!("{name}: model does not deserialize: {e}"));
    let l = layout_crew(&m);
    for (k, g) in [("rs", l.rs), ("x0", l.x0), ("x1", l.x1), ("xm", l.xm), ("ext", l.ext)] {
        close(&format!("{name} {k}"), g, &want[k]);
    }
    close(&format!("{name} spine.x0"), l.spine.0, &want["spine"]["x0"]);
    close(&format!("{name} spine.x1"), l.spine.1, &want["spine"]["x1"]);
    close(&format!("{name} spine.r"), l.spine.2, &want["spine"]["r"]);
    for (k, g) in [("x0", l.hub.x0), ("x1", l.hub.x1), ("r", l.hub.r), ("genX", l.hub.gen_x), ("genR", l.hub.gen_r)] {
        close(&format!("{name} hub.{k}"), g, &want["hub"][k]);
    }

    let ws = want["wings"].as_array().unwrap();
    assert_eq!(l.wings.len(), ws.len(), "{name}: wing count");
    for (a, w) in l.wings.iter().zip(ws) {
        let id = w["id"].as_str().unwrap();
        assert_eq!(a.id, id, "{name}: wing order");
        assert_eq!(a.color as u64, w["color"].as_u64().unwrap(), "{name} {id} colour");
        assert_eq!(a.n as u64, w["n"].as_u64().unwrap(), "{name} {id} sections");
        assert_eq!(a.decks as u64, w["decks"].as_u64().unwrap(), "{name} {id} decks");
        close(&format!("{name} {id} rIn"), a.r_in, &w["rIn"]);
        close(&format!("{name} {id} rOut"), a.r_out, &w["rOut"]);
        assert_eq!(a.shell.len(), SHELL_SEG + 1, "{name} {id} shell rings");
        for ring in w["rings"].as_array().unwrap() {
            let i = ring[0].as_u64().unwrap() as usize;
            for c in 0..4 {
                close3(&format!("{name} {id} shell[{i}][{c}]"), a.shell[i][c], &ring[1][c]);
            }
        }
        let sum: f64 = a.shell.iter().flatten().flatten().sum();
        let n = (a.shell.len() * 12) as f64;
        assert!((sum - num(&w["shellSum"])).abs() <= TOL * n, "{name} {id} shell sum: {sum} vs {}", w["shellSum"]);
    }

    let ss = want["spokes"].as_array().unwrap();
    assert_eq!(l.spokes.len(), ss.len(), "{name}: spoke count");
    for (s, w) in l.spokes.iter().zip(ss) {
        assert_eq!(s.id, w["id"].as_str().unwrap());
        close3(&format!("{name} spoke {} p0", s.id), s.p0, &w["p0"]);
        close3(&format!("{name} spoke {} p1", s.id), s.p1, &w["p1"]);
        close(&format!("{name} spoke {} width", s.id), s.width, &w["width"]);
    }

    let ps = want["parcels"].as_array().unwrap();
    assert_eq!(l.parcels.len(), ps.len(), "{name}: parcel cell count");
    for (c, w) in l.parcels.iter().zip(ps) {
        let id = w["id"].as_str().unwrap();
        assert_eq!(c.id, id, "{name}: parcel order");
        assert_eq!(l.wings[c.wing].id, w["wing"].as_str().unwrap(), "{name} {id} wing");
        assert_eq!(c.color as u64, w["color"].as_u64().unwrap(), "{name} {id} colour");
        assert_eq!(c.built, w["built"].as_bool().unwrap(), "{name} {id} built");
        for (k, g) in [("u0", c.u0), ("u1", c.u1), ("rLo", c.r_lo), ("rHi", c.r_hi)] {
            close(&format!("{name} {id} {k}"), g, &w[k]);
        }
        close3(&format!("{name} {id} center"), c.center, &w["center"]);
        for k in 0..8 {
            close3(&format!("{name} {id} corner {k}"), c.corners[k], &w["corners"][k]);
        }
    }

    assert_eq!(l.blocks.len() as u64, want["blockCount"].as_u64().unwrap(), "{name}: block count");
    for w in want["blocks"].as_array().unwrap() {
        let i = w["i"].as_u64().unwrap() as usize;
        let b = &l.blocks[i];
        assert_eq!(l.wings[b.wing].id, w["wing"].as_str().unwrap(), "{name} block {i} wing");
        close3(&format!("{name} block {i} pos"), b.pos, &w["pos"]);
        for k in 0..3 {
            close3(&format!("{name} block {i} basis {k}"), b.basis[k], &w["basis"][k]);
        }
        close3(&format!("{name} block {i} size"), b.size, &w["size"]);
        close3(&format!("{name} block {i} shade"), b.shade, &w["shade"]);
        close(&format!("{name} block {i} lit"), b.lit, &w["lit"]);
    }
    let sum: f64 = l.blocks.iter().map(|b| b.pos.iter().chain(b.basis.iter().flatten()).chain(b.size.iter()).chain(b.shade.iter()).sum::<f64>() + b.lit).sum();
    let n = (l.blocks.len() * 22).max(1) as f64;
    assert!((sum - num(&want["blockSum"])).abs() <= TOL * n, "{name}: block sum {sum} vs {}", want["blockSum"]);
}

#[test]
fn genesis_matches_typescript() {
    let f = fixture();
    check("genesis", &f["genesis"]["model"], &f["genesis"]["layout"]);
    let l = layout_crew(&serde_json::from_value(f["genesis"]["model"].clone()).unwrap());
    assert_eq!((l.wings.len(), l.spokes.len(), l.parcels.len(), l.blocks.len()), (6, 12, 52, 2291));
}

#[test]
fn generated_models_match_typescript() {
    let f = fixture();
    let gen = f["generated"].as_array().unwrap();
    assert_eq!(gen.len(), 150);
    for (i, g) in gen.iter().enumerate() {
        check(&format!("generated[{i}]"), &g["model"], &g["layout"]);
    }
}
