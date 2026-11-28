//! Picking on the crew-built Grid (src/crew_layout.rs `pick_parcel`), on the published Genesis:
//! a click on any point of a parcel cell's side picks that parcel; a ray that passes the station
//! picks nothing. Generated points (proptest); PROPTEST_CASES changes the case count.

use noesis_viz::crew_layout::*;
use proptest::prelude::*;
use std::sync::OnceLock;

fn genesis() -> &'static CrewLayout {
    static L: OnceLock<CrewLayout> = OnceLock::new();
    L.get_or_init(|| {
        let f: serde_json::Value = serde_json::from_str(include_str!("../fixtures/crew-parity.json")).unwrap();
        layout_crew(&serde_json::from_value(f["genesis"]["model"].clone()).unwrap())
    })
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 1000, ..ProptestConfig::default() })]

    #[test]
    fn a_click_on_a_parcel_side_picks_it(k in 0usize..52, a in 0.05f64..0.95, b in 0.05f64..0.95, plus in any::<bool>()) {
        let l = genesis();
        let c = &l.parcels[k];
        let w = &l.wings[c.wing];
        let s = if plus { 1.0 } else { -1.0 };
        let p = wing_point(w, c.u0 + (c.u1 - c.u0) * a, c.r_lo + (c.r_hi - c.r_lo) * b, s * w.w / 2.0);
        let o = [p[0] + s * 30.0, p[1], p[2]];
        prop_assert_eq!(pick_parcel(l, o, [-s, 0.0, 0.0]).map(|i| l.parcels[i].id.as_str()), Some(c.id.as_str()));
    }

    #[test]
    fn a_ray_past_the_station_picks_nothing(y in -5000.0f64..5000.0, dz in -1.0f64..1.0) {
        let l = genesis();
        let r = 300.0 + y.abs(); // outside every wing's outer hull (rOut = 226)
        prop_assert_eq!(pick_parcel(l, [l.x0 - 100.0, r, 0.0], [1.0, 0.0, dz * 0.01]), None);
    }
}
