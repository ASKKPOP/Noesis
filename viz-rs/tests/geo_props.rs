//! P-EARTH-01..03 on generated inputs (proptest; PROPTEST_RNG_SEED fixes the seed, PROPTEST_CASES the count).
use noesis_viz::geo::*;
use proptest::prelude::*;
use std::f64::consts::{FRAC_PI_2, PI};

fn cases() -> u32 {
    std::env::var("PROPTEST_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(10_000)
}
fn dist(a: [f64; 3], b: [f64; 3]) -> f64 {
    ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt()
}
/// How near, in degrees, the neighbouring place may come to the station before the "nothing else is
/// beneath it" half of P-EARTH-01 is skipped. That half needs a distance above 1e-6, which is 5.73e-5°
/// of longitude, so the guard has to be wider than that: 1e-6° let through places it cannot hold for.
const BESIDE_GUARD_DEG: f64 = 1e-4;
/// How far from straight beneath the station the place 1° east of `lon_deg` lies.
fn beside(lon_deg: f64) -> f64 {
    dist(rot_z(earth_turn(GEO_LON_DEG), geo_local(0.0, (lon_deg + 1.0).to_radians())), [0.0, 1.0, 0.0])
}
fn wrap(a: f64) -> f64 {
    let mut x = (a + PI).rem_euclid(2.0 * PI) - PI;
    if x <= -PI {
        x += 2.0 * PI;
    }
    x
}

/// Regression for P-EARTH-01 (tests run 47935443625 on main): this longitude is 5.18e-5° from the place
/// beneath the station. The old guard (1e-6°) let it through and the property failed at a distance of
/// 9.0e-7. The guard now skips it, and the nearest places it still lets through are clear of the bound.
#[test]
fn p_earth_01_a_hair_from_the_station_is_skipped() {
    let lon_deg = -98.99994819963347f64;
    assert!(beside(lon_deg) < 1e-6, "the input that failed: {}", beside(lon_deg));
    assert!((lon_deg + 1.0 - GEO_LON_DEG).abs() <= BESIDE_GUARD_DEG, "the guard lets the failing input through");
    for side in [-1.0, 1.0] {
        let edge = GEO_LON_DEG - 1.0 + side * BESIDE_GUARD_DEG;
        assert!(beside(edge) > 1e-6, "at the guard's edge ({edge}): {}", beside(edge));
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(cases()))]

    /// P-EARTH-01: for any longitude chosen for Genesis, the turn puts that place straight beneath it
    /// (+y); and for 98° W the place beneath is exactly 0° N, 98° W.
    #[test]
    fn p_earth_01_the_place_beneath(lon_deg in -180.0f64..180.0) {
        let below = rot_z(earth_turn(lon_deg), geo_local(0.0, lon_deg.to_radians()));
        prop_assert!(dist(below, [0.0, 1.0, 0.0]) < 1e-9, "{lon_deg}: {below:?}");
        // nothing else on the equator is beneath it
        prop_assume!((lon_deg + 1.0 - GEO_LON_DEG).abs() > BESIDE_GUARD_DEG);
        prop_assert!(beside(lon_deg) > 1e-6);
    }

    /// P-EARTH-02: a place's point converts back to the same (lat, lon); a texel's place lies on its point.
    #[test]
    fn p_earth_02_round_trip(lat in -1.5f64..1.5, lon in -PI..PI, u in 0.0f64..1.0, v in 0.001f64..0.999) {
        let (la, lo) = geo_of_local(geo_local(lat, lon));
        prop_assert!((la - lat).abs() < 1e-9 && wrap(lo - lon).abs() < 1e-9, "({lat},{lon}) -> ({la},{lo})");
        let q = sphere_point(u, v);
        let (la, lo) = geo_of_local(q);
        prop_assert!(dist(geo_local(la, lo), q) < 1e-9);
        // the map's left edge (180° W) is u = 0, Greenwich u = ½, latitude from v
        prop_assert!(wrap(lo - (2.0 * PI * u - PI)).abs() < 1e-9);
        prop_assert!((la - PI * (0.5 - v)).abs() < 1e-9);
    }

    /// P-EARTH-03: the sun stays within the tropics, is over 0° at 12:00 UTC, and moves 15° west an hour.
    #[test]
    fn p_earth_03_the_sun(t in 0.0f64..4.0e12, h in 0.0f64..24.0) {
        let (lat, lon) = subsolar(t);
        prop_assert!(lat.abs() <= OBLIQUITY_DEG.to_radians() + 1e-12);
        prop_assert!(lon > -PI && lon <= PI);
        let (_, lon2) = subsolar(t + h * 3_600_000.0);
        prop_assert!(wrap(lon2 - (lon - (15.0 * h).to_radians())).abs() < 1e-6, "{lon} +{h}h -> {lon2}");
        let noon = (t / 86_400_000.0).floor() * 86_400_000.0 + 43_200_000.0;
        prop_assert!(subsolar(noon).1.abs() < 1e-6);
        // the sun's direction is a unit vector, and the place beneath it is in full day
        let s = sun_local(t);
        prop_assert!((dist(s, [0.0, 0.0, 0.0]) - 1.0).abs() < 1e-9);
        prop_assert!(darkness(s, s) < 1e-12);
        prop_assert!((darkness([-s[0], -s[1], -s[2]], s) - 1.0).abs() < 1e-12);
    }

    /// The day map lands on the sphere at the right place: every texel of to_sphere is the map's pixel at
    /// the texel's place.
    #[test]
    fn the_map_lands_at_its_place(seed in any::<u64>(), x in 0u32..32, y in 0u32..16) {
        let (sw, sh, w, h) = (24u32, 12u32, 32u32, 16u32);
        let src: Vec<u8> = (0..sw * sh * 4).map(|i| (i as u64).wrapping_mul(seed | 1).to_le_bytes()[0]).collect();
        let out = to_sphere(&src, sw, sh, w, h);
        let (lat, lon) = geo_of_local(sphere_point((x as f64 + 0.5) / w as f64, (y as f64 + 0.5) / h as f64));
        let o = ((y * w + x) * 4) as usize;
        prop_assert_eq!(&out[o..o + 4], &sample_equirect(&src, sw, sh, lat, lon)[..]);
        prop_assert!(lat.abs() < FRAC_PI_2);
    }
}
