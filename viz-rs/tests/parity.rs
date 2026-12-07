//! Replays fixtures/layout-parity.json and (mod crew) fixtures/crew-parity.json (recorded from the TypeScript by the dashboard's
//! test/orbital-layout-parity.test.ts) against the Rust layout.

use noesis_viz::layout::*;
use serde_json::Value;

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/layout-parity.json")).unwrap()
}

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() <= 1e-9 * (1.0 + a.abs().max(b.abs()))
}

fn parcels(f: &Value) -> Vec<Parcel> {
    serde_json::from_value(f["parcels"].clone()).unwrap()
}

#[test]
fn layout_matches_typescript() {
    let f = fixture();
    let ps = parcels(&f);
    let got = layout_parcels(&ps);
    let want = f["layout"].as_array().unwrap();
    assert_eq!(got.len(), want.len(), "module count");
    for ((k, place), w) in got.iter().zip(want) {
        let id = w["id"].as_str().unwrap();
        assert_eq!(ps[*k].id, id);
        assert_eq!(place.parent.as_str(), w["parent"].as_str().unwrap(), "{id} parent");
        assert!(close(place.ring, w["ring"].as_f64().unwrap()), "{id} ring");
        assert!(close(place.size, w["size"].as_f64().unwrap()), "{id} size");
        for i in 0..3 {
            assert!(close(place.pos[i], w["pos"][i].as_f64().unwrap()), "{id} pos[{i}]: {} vs {}", place.pos[i], w["pos"][i]);
        }
    }
}

#[test]
fn status_matches_typescript() {
    let f = fixture();
    let ps = parcels(&f);
    let custom: Vec<ZoneView> = serde_json::from_value(f["custom_zones"].clone()).unwrap();
    let tpl = template_zones();
    for (i, p) in ps.iter().enumerate() {
        assert_eq!(render_status(p, &tpl).as_str(), f["status_template"][i].as_str().unwrap(), "{} template", p.id);
        assert_eq!(render_status(p, &custom).as_str(), f["status_custom"][i].as_str().unwrap(), "{} custom", p.id);
    }
}

#[test]
fn colors_and_signs_match_typescript() {
    let f = fixture();
    for c in f["colors"].as_array().unwrap() {
        let id = c["id"].as_str().unwrap();
        assert_eq!(zone_color(id) as u64, c["color"].as_u64().unwrap(), "colour of {id:?}");
    }
    let tpl = template_zones();
    for (z, s) in tpl.iter().zip(f["signs_template"].as_array().unwrap()) {
        assert_eq!(zone_sign(z), s.as_str().unwrap());
    }
    let custom: Vec<ZoneView> = serde_json::from_value(f["custom_zones"].clone()).unwrap();
    for (z, s) in custom.iter().zip(f["signs_custom"].as_array().unwrap()) {
        assert_eq!(zone_sign(z), s.as_str().unwrap());
    }
}

#[test]
fn fit_distance_matches_typescript() {
    let f = fixture();
    for c in f["fit"].as_array().unwrap() {
        let d = fit_distance(c["radius"].as_f64().unwrap(), c["fov"].as_f64().unwrap(), c["aspect"].as_f64().unwrap());
        assert!(close(d, c["distance"].as_f64().unwrap()), "{c}");
    }
}

#[cfg(feature = "render")]
#[test]
fn district_matches_typescript() {
    use noesis_viz::district::{district_span, DistrictLot, FLOOR_RADIUS, LOT_PITCH, ROW_OFFSET};
    let f = fixture();
    let c = &f["district"]["constants"];
    assert_eq!(FLOOR_RADIUS as f64, c["floor_radius"].as_f64().unwrap());
    assert_eq!(LOT_PITCH as f64, c["lot_pitch"].as_f64().unwrap());
    assert_eq!(ROW_OFFSET as f64, c["row_offset"].as_f64().unwrap());
    for z in f["district"]["zones"].as_array().unwrap() {
        let lots: Vec<DistrictLot> = serde_json::from_value(z["lots"].clone()).unwrap();
        let want = z["span"].as_f64().unwrap();
        // The page computes angles in f64; the scene draws in f32.
        assert!((district_span(&lots) as f64 - want).abs() < 1e-5, "span of {}", z["zone"]);
    }
}

/// The crew-built Grid (D-V3-46): TypeScript = Rust layout, and picking — see crew-parity.json.
mod crew {
    // TypeScript = Rust (and picking, below): replays fixtures/crew-parity.json (recorded from the TypeScript by the
    // dashboard's test/crew-layout-parity.test.ts) against the Rust crew layout, within 1e-6: the
    // published Genesis and 150 generated models.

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
            let _ = n;
        assert!((sum - num(&w["shellSum"])).abs() <= TOL, "{name} {id} shell sum: {sum} vs {}", w["shellSum"]);
        }

        let ss = want["spokes"].as_array().unwrap();
        assert_eq!(l.spokes.len(), ss.len(), "{name}: spoke count");
        for (s, w) in l.spokes.iter().zip(ss) {
            assert_eq!(s.id, w["id"].as_str().unwrap());
            close3(&format!("{name} spoke {} p0", s.id), s.p0, &w["p0"]);
            close3(&format!("{name} spoke {} p1", s.id), s.p1, &w["p1"]);
            close(&format!("{name} spoke {} width", s.id), s.width, &w["width"]);
            close(&format!("{name} spoke {} collar", s.id), s.collar, &w["collar"]);
            assert_eq!((s.elevator, s.index as u64), (w["elevator"].as_bool().unwrap(), w["index"].as_u64().unwrap()), "{name} spoke {} elevator", s.id);
        }

        let ps = want["parcels"].as_array().unwrap();
        assert_eq!(l.parcels.len(), ps.len(), "{name}: parcel cell count");
        for (c, w) in l.parcels.iter().zip(ps) {
            let id = w["id"].as_str().unwrap();
            assert_eq!(c.id, id, "{name}: parcel order");
            assert_eq!(l.cell_wing_id(c), w["wing"].as_str().unwrap(), "{name} {id} wing");
            let module = match c.on {
                CellIn::Plant(k) => Some(k as u64),
                CellIn::Wing(_) => None,
            };
            assert_eq!(module, w["module"].as_u64(), "{name} {id} module");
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

        match (&l.plant, want["plant"].is_null()) {
            (None, true) => {}
            (Some(p), false) => {
                let wp = &want["plant"];
                for (k, g) in [("xc", p.xc), ("x0", p.x0), ("x1", p.x1), ("rIn", p.r_in), ("rOut", p.r_out), ("halfWidth", p.half_width)] {
                    close(&format!("{name} plant.{k}"), g, &wp[k]);
                }
                assert_eq!(p.decks as u64, wp["decks"].as_u64().unwrap(), "{name} plant decks");
                let ms = wp["modules"].as_array().unwrap();
                assert_eq!(p.modules.len(), ms.len(), "{name}: plant module count");
                for (m, w) in p.modules.iter().zip(ms) {
                    assert_eq!(m.section as u64, w["section"].as_u64().unwrap(), "{name}: plant module order");
                    close(&format!("{name} module {} angle", m.section), m.angle, &w["angle"]);
                    close3(&format!("{name} module {} center", m.section), m.center, &w["center"]);
                    close3(&format!("{name} module {} size", m.section), m.size, &w["size"]);
                    for k in 0..3 {
                        close3(&format!("{name} module {} basis {k}", m.section), m.basis[k], &w["basis"][k]);
                    }
                }
                let bs = wp["bands"].as_array().unwrap();
                assert_eq!(p.bands.len(), bs.len(), "{name}: plant band count");
                for (i, (b, w)) in p.bands.iter().zip(bs).enumerate() {
                    close(&format!("{name} band {i}"), *b, w);
                }
                let ls = wp["links"].as_array().unwrap();
                assert_eq!(p.links.len(), ls.len(), "{name}: plant link count");
                for (i, (k, w)) in p.links.iter().zip(ls).enumerate() {
                    assert_eq!(k.section as u64, w["section"].as_u64().unwrap(), "{name} link {i} module");
                    close3(&format!("{name} link {i} p0"), k.p0, &w["p0"]);
                    close3(&format!("{name} link {i} p1"), k.p1, &w["p1"]);
                    close(&format!("{name} link {i} width"), k.width, &w["width"]);
                }
            }
            (got, _) => panic!("{name}: plant {} in Rust, {} in TypeScript", got.is_some(), !want["plant"].is_null()),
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
        // the structure detail: counts, the order of (primitive, finish), every n-th instance whole, and sums
    let dw = &want["detail"];
    let dl = &l.details;
    assert_eq!((dl.built as u64, dl.skipped as u64, dl.instances.len() as u64), (dw["built"].as_u64().unwrap(), dw["skipped"].as_u64().unwrap(), dw["count"].as_u64().unwrap()), "{name}: detail counts");
    let key = |d: &noesis_viz::crew_detail::DetailInstance| {
        let p = noesis_viz::crew_detail::PRIMS.iter().position(|x| *x == d.prim).unwrap();
        let f = noesis_viz::crew_detail::FINS.iter().position(|x| *x == d.fin).unwrap();
        (p * noesis_viz::crew_detail::FINS.len() + f + 1) as f64
    };
    let kinds: f64 = dl.instances.iter().enumerate().map(|(i, d)| key(d) * (i + 1) as f64).sum();
    assert_eq!(kinds, num(&dw["kinds"]), "{name}: detail (primitive, finish) order");
    for w in dw["every"].as_array().unwrap() {
        let i = w["i"].as_u64().unwrap() as usize;
        for k in 0..16 {
            close(&format!("{name} detail {i} m[{k}]"), dl.instances[i].m[k], &w["m"][k]);
        }
        close3(&format!("{name} detail {i} colour"), dl.instances[i].color, &w["color"]);
    }
    let msum: f64 = dl.instances.iter().flat_map(|d| d.m.iter()).sum();
    let csum: f64 = dl.instances.iter().flat_map(|d| d.color.iter()).sum();
    // sums over every piece: the two programs do the same operations in the same order, so they agree to far
    // better than 1e-6 even over 47,659 pieces; a drift of 1e-6 in any one number shows (the fixture rounds to 1e-7)
    assert!((msum - num(&dw["mSum"])).abs() <= 1e-6, "{name}: detail matrix sum {msum} vs {}", dw["mSum"]);
    assert!((csum - num(&dw["colorSum"])).abs() <= 1e-6, "{name}: detail colour sum");
    let mw: f64 = dl.instances.iter().enumerate().map(|(i, d)| ((i % 7) + 1) as f64 * d.m.iter().enumerate().map(|(k, v)| ((k % 5) + 1) as f64 * v).sum::<f64>()).sum();
    assert!((mw - num(&dw["mWeighted"])).abs() <= 1e-5, "{name}: detail weighted matrix sum {mw} vs {}", dw["mWeighted"]);
    let sum: f64 = l.blocks.iter().map(|b| b.pos.iter().chain(b.basis.iter().flatten()).chain(b.size.iter()).chain(b.shade.iter()).sum::<f64>() + b.lit).sum();
        let n = (l.blocks.len() * 22).max(1) as f64;
        let _ = n;
    assert!((sum - num(&want["blockSum"])).abs() <= TOL, "{name}: block sum {sum} vs {}", want["blockSum"]);
    }

    #[test]
    fn genesis_matches_typescript() {
        let f = fixture();
        check("genesis", &f["genesis"]["model"], &f["genesis"]["layout"]);
        let l = layout_crew(&serde_json::from_value(f["genesis"]["model"].clone()).unwrap());
        assert_eq!((l.wings.len(), l.spokes.len(), l.parcels.len(), l.blocks.len()), (6, 12, 52, 2291));
    }

    /// The Genesis with its four plant modules (crew plan C): every room of wing P is a cell in its module.
    #[test]
    fn genesis_plant_matches_typescript() {
        let f = fixture();
        check("genesisPlant", &f["genesisPlant"]["model"], &f["genesisPlant"]["layout"]);
        let l = layout_crew(&serde_json::from_value(f["genesisPlant"]["model"].clone()).unwrap());
        let p = l.plant.as_ref().expect("the plant is laid out");
        assert_eq!((p.modules.len(), p.links.len()), (4, 8));
        assert_eq!(l.parcels.iter().filter(|c| matches!(c.on, CellIn::Plant(_))).count(), 12);
    }

    /// A model from before the plant (no `plant` key) still deserializes, with no plant.
    #[test]
    fn a_model_without_a_plant_still_reads() {
        let f = fixture();
        let mut raw = f["genesis"]["model"].clone();
        raw.as_object_mut().unwrap().remove("plant");
        let m: CrewModel = serde_json::from_value(raw).expect("no plant key deserializes");
        assert!(m.plant.is_none() && layout_crew(&m).plant.is_none());
    }

    /// Crew plan C: a room the Polis has not zoned comes as `"zone": null` (the TypeScript keeps it, crew-layout.ts
    /// P-CREWLAYOUT-04). Rust takes the same model: the room is drawn grey where it was, every other cell is unchanged.
    #[test]
    fn an_unzoned_room_is_drawn_grey_and_moves_nothing() {
        let f = fixture();
        let base_model: CrewModel = serde_json::from_value(f["genesis"]["model"].clone()).unwrap();
        let base = layout_crew(&base_model);
        let mut raw = f["genesis"]["model"].clone();
        let mut unzoned = std::collections::HashSet::new();
        for (i, p) in raw["parcels"].as_array_mut().unwrap().iter_mut().enumerate() {
            if i % 2 == 0 {
                unzoned.insert(p["id"].as_str().unwrap().to_string());
                p["zone"] = Value::Null;
            }
        }
        let m: CrewModel = serde_json::from_value(raw).expect("a null zone deserializes");
        let l = layout_crew(&m);
        assert_eq!(l.parcels.len(), base.parcels.len());
        assert!(unzoned.len() > 20);
        for (c, b) in l.parcels.iter().zip(&base.parcels) {
            assert_eq!(c.id, b.id);
            assert_eq!((c.on, c.section, c.deck, c.built), (b.on, b.section, b.deck, b.built), "{}", c.id);
            assert_eq!((c.u0, c.u1, c.r_lo, c.r_hi, c.center, c.corners), (b.u0, b.u1, b.r_lo, b.r_hi, b.center, b.corners), "{} geometry", c.id);
            if unzoned.contains(&c.id) {
                assert_eq!((c.zone.as_deref(), c.color), (None, 0x8a98ac), "{} unzoned", c.id);
            } else {
                assert_eq!((&c.zone, c.color), (&b.zone, b.color), "{} zoned", c.id);
            }
        }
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

    // ── picking ──
    // Picking on the crew-built Grid (src/crew_layout.rs `pick`), on the published Genesis: a
    // click on any point of a parcel cell's side picks that parcel; the nearest thing hit wins, so
    // a click whose ray meets the hull, the hub, the spine, a spoke or a block first picks nothing
    // (regression: the first version tested parcel cells only and opened a room behind the hub).
    // Generated points (proptest); PROPTEST_CASES changes the case count.

    use proptest::prelude::*;
    use std::sync::OnceLock;

    fn genesis() -> &'static (CrewLayout, PickScene) {
        static L: OnceLock<(CrewLayout, PickScene)> = OnceLock::new();
        L.get_or_init(|| {
            let f: serde_json::Value = serde_json::from_str(include_str!("../fixtures/crew-parity.json")).unwrap();
            let l = layout_crew(&serde_json::from_value(f["genesis"]["model"].clone()).unwrap());
            let p = pick_scene(&l);
            (l, p)
        })
    }
    fn genesis_plant() -> &'static (CrewLayout, PickScene) {
        static L: OnceLock<(CrewLayout, PickScene)> = OnceLock::new();
        L.get_or_init(|| {
            let f: serde_json::Value = serde_json::from_str(include_str!("../fixtures/crew-parity.json")).unwrap();
            let l = layout_crew(&serde_json::from_value(f["genesisPlant"]["model"].clone()).unwrap());
            let p = pick_scene(&l);
            (l, p)
        })
    }
    /// The k-th plant room of the plant Genesis, its module's angle, and the plant.
    fn plant_room(k: usize) -> (&'static ParcelCell, f64, &'static PlantLayout) {
        let (l, _) = genesis_plant();
        let c = l.parcels.iter().filter(|c| matches!(c.on, CellIn::Plant(_))).nth(k).unwrap();
        let CellIn::Plant(m) = c.on else { unreachable!() };
        let p = l.plant.as_ref().unwrap();
        (c, p.modules[m].angle, p)
    }
    fn unit(v: V3) -> V3 {
        let n = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
        [v[0] / n, v[1] / n, v[2] / n]
    }

    proptest! {
        #![proptest_config(ProptestConfig { cases: 1000, ..ProptestConfig::default() })]

        #[test]
        fn a_click_on_a_parcel_side_picks_it(k in 0usize..52, a in 0.05f64..0.95, b in 0.05f64..0.95, plus in any::<bool>()) {
            let (l, ps) = genesis();
            let c = &l.parcels[k];
            let w = l.cell_wing(c).unwrap();
            let s = if plus { 1.0 } else { -1.0 };
            let p = wing_point(w, c.u0 + (c.u1 - c.u0) * a, c.r_lo + (c.r_hi - c.r_lo) * b, s * w.w / 2.0);
            let o = [p[0] + s * 30.0, p[1], p[2]];
            prop_assert_eq!(pick(ps, o, [-s, 0.0, 0.0]).map(|i| l.parcels[i].id.as_str()), Some(c.id.as_str()));
        }

        /// From the far side of the station, through the hub, at a parcel of wing A's middle: the hub is hit first.
        #[test]
        fn a_click_through_the_hub_picks_nothing(k in 4usize..8, a in 0.1f64..0.9, b in 0.1f64..0.9, t in -0.4f64..0.4) {
            let (l, ps) = genesis();
            let c = &l.parcels[k]; // A-05 … A-08: around u = 0, angle near 0
            let w = l.cell_wing(c).unwrap();
            let target = wing_point(w, c.u0 + (c.u1 - c.u0) * a, c.r_lo + (c.r_hi - c.r_lo) * b, t * w.w);
            let o = [target[0], -3.0 * target[1], -3.0 * target[2]];
            prop_assert_eq!(pick(ps, o, unit([target[0] - o[0], target[1] - o[1], target[2] - o[2]])), None);
        }

        /// Straight down onto a wing's floor side: the outer hull is hit before the parcel inside it.
        #[test]
        fn a_click_on_the_hull_picks_nothing(k in 0usize..52, a in 0.1f64..0.9, t in -0.45f64..0.45) {
            let (l, ps) = genesis();
            let c = &l.parcels[k];
            let w = l.cell_wing(c).unwrap();
            let target = wing_point(w, c.u0 + (c.u1 - c.u0) * a, (c.r_lo + c.r_hi) / 2.0, t * w.w);
            let o = [target[0], target[1] * 2.0, target[2] * 2.0];
            prop_assert_eq!(pick(ps, o, unit([target[0] - o[0], target[1] - o[1], target[2] - o[2]])), None);
        }

        /// P-CREWLAYOUT-05: a click on either side of a plant module, at any point of a room's band, picks that room.
        #[test]
        fn a_click_on_a_plant_room_side_picks_it(k in 0usize..12, a in 0.02f64..0.98, b in 0.05f64..0.95, plus in any::<bool>()) {
            let ((l, ps), (c, ang, p)) = (genesis_plant(), plant_room(k));
            let s = if plus { 1.0 } else { -1.0 };
            let (x, r) = (c.u0 + (c.u1 - c.u0) * a, c.r_lo + (c.r_hi - c.r_lo) * b);
            let o = plant_point(ang, x, r, s * (p.half_width + 30.0));
            prop_assert_eq!(pick(ps, o, [0.0, s * ang.sin(), -s * ang.cos()]).map(|i| l.parcels[i].id.as_str()), Some(c.id.as_str()));
        }

        /// A click on a module's outer face picks its deck 1 room, on its face toward the spine its top deck's
        /// (scene.js `parcelOnPlant` clamps a hit on the hull to the nearest deck the same way).
        #[test]
        fn a_click_on_a_plant_module_face_picks_its_outer_or_inner_room(m in 0usize..4, a in 0.02f64..0.17, t in -0.95f64..0.95, outer in any::<bool>()) {
            let (l, ps) = genesis_plant();
            let p = l.plant.as_ref().unwrap();
            let ang = p.modules[m].angle;
            let x = p.x0 + (p.x1 - p.x0) * a; // clear of the links (xc ± 30)
            let deck = if outer { 1 } else { p.decks };
            let want = l.parcels.iter().find(|c| c.on == CellIn::Plant(m) && c.deck == deck).unwrap();
            let (o, d) = if outer {
                (plant_point(ang, x, p.r_out + 40.0, t * p.half_width), [0.0, -ang.cos(), -ang.sin()])
            } else {
                (plant_point(ang, x, p.r_in - 10.0, t * p.half_width), [0.0, ang.cos(), ang.sin()])
            };
            prop_assert_eq!(pick(ps, o, d).map(|i| l.parcels[i].id.as_str()), Some(want.id.as_str()));
        }

        #[test]
        fn a_ray_past_the_station_picks_nothing(y in -5000.0f64..5000.0, dz in -1.0f64..1.0) {
            let (l, ps) = genesis();
            let r = 300.0 + y.abs(); // outside every wing's outer hull (rOut = 226)
            prop_assert_eq!(pick(ps, [l.x0 - 100.0, r, 0.0], unit([1.0, 0.0, dz * 0.01])), None);
        }
    }

    #[test]
    fn the_click_ray_enters_the_turning_station() {
        // root turned by 0.7 rad about x; the station sits -xm in it. A world ray at a parcel's side.
        let (l, ps) = genesis();
        let (ang, xm) = (0.7f64, l.xm);
        let rot = |p: V3| [p[0], p[1] * ang.cos() - p[2] * ang.sin(), p[1] * ang.sin() + p[2] * ang.cos()];
        let c = &l.parcels[0];
        let w = l.cell_wing(c).unwrap();
        let local = wing_point(w, (c.u0 + c.u1) / 2.0, (c.r_lo + c.r_hi) / 2.0, w.w / 2.0);
        let world = rot([local[0] - xm, local[1], local[2]]);
        // inverse of (rotate about x by ang), column-major
        let (cs, sn) = (ang.cos(), ang.sin());
        let inv = [1.0, 0.0, 0.0, 0.0, 0.0, cs, -sn, 0.0, 0.0, sn, cs, 0.0, 0.0, 0.0, 0.0, 1.0];
        let (o, d) = station_ray(inv, xm, [world[0] + 40.0, world[1], world[2]], [-1.0, 0.0, 0.0]);
        assert_eq!(pick(ps, o, d).map(|i| l.parcels[i].id.as_str()), Some(c.id.as_str()));
    }
}
