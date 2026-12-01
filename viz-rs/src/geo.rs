//! Genesis on the real Earth (operator 2026-11-30): Genesis sits in geostationary orbit, 35,786 km above
//! the equator at 98° W (over the United States), so the same face of Earth is always beneath it. Earth
//! wears NASA's Blue Marble by day and its city lights by night; the sun stands where it really is at
//! the viewer's UTC time.
//!
//! Pure maths, no Bevy (tested without the renderer). Frames: Earth's own frame is the frame of Bevy's
//! UV sphere — pole on +z, texture (u, v) at latitude π(½ − v) and angle 2πu from +x. A place at
//! geographic (lat, lon) sits at angle lon + π, so the map's left edge (180° W) is at u = 0.
//!
//! P-EARTH-01  the point of Earth straight beneath Genesis is 0° N, 98° W, at every moment.
//! P-EARTH-02  a place's position and its (lat, lon) convert back and forth unchanged.
//! P-EARTH-03  the sun stands over the equator's band (|lat| ≤ 23.44°), over 0° at 12:00 UTC, and moves
//!             15° west an hour.

use std::f64::consts::{FRAC_PI_2, PI, TAU};

/// Genesis's longitude in geostationary orbit, degrees (negative = west).
pub const GEO_LON_DEG: f64 = -98.0;
/// Geostationary altitude above the equator, metres.
pub const GEO_ALT_M: f64 = 35_786_000.0;
/// Earth's mean radius, metres.
pub const EARTH_R_M: f64 = 6_371_000.0;
/// Earth's axial tilt, degrees: the sun's latitude swings between ±this over a year.
pub const OBLIQUITY_DEG: f64 = 23.44;
const DAY_MS: f64 = 86_400_000.0;
const YEAR_DAYS: f64 = 365.2422;
/// Days from 1970-01-01T00:00Z to 2000-01-01T12:00Z (J2000).
const J2000_DAYS: f64 = 10_957.5;

/// The point of Bevy's UV sphere at texture (u, v), in Earth's own frame (unit length).
pub fn sphere_point(u: f64, v: f64) -> [f64; 3] {
    let (lat, a) = (PI * (0.5 - v), TAU * u);
    [lat.cos() * a.cos(), lat.cos() * a.sin(), lat.sin()]
}

/// A place (latitude, longitude, radians) as a point of Earth's own frame (unit length).
pub fn geo_local(lat: f64, lon: f64) -> [f64; 3] {
    [-lat.cos() * lon.cos(), -lat.cos() * lon.sin(), lat.sin()]
}

/// The place (latitude, longitude, radians; longitude in (−π, π]) at a point of Earth's own frame.
pub fn geo_of_local(q: [f64; 3]) -> (f64, f64) {
    let n = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2]).sqrt();
    let lat = (q[2] / n).clamp(-1.0, 1.0).asin();
    let mut lon = (-q[1]).atan2(-q[0]);
    if lon <= -PI {
        lon += TAU;
    }
    (lat, lon)
}

/// The turn about Earth's axis (radians, about +z) that puts longitude `lon_deg` on the equator
/// straight up (+y), where the station is.
pub fn earth_turn(lon_deg: f64) -> f64 {
    -FRAC_PI_2 - lon_deg.to_radians()
}

/// `v` turned by `a` radians about +z.
pub fn rot_z(a: f64, v: [f64; 3]) -> [f64; 3] {
    let (s, c) = a.sin_cos();
    [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]]
}

/// The sub-solar point at a UTC time (ms since 1970): (latitude, longitude) in radians. Declination
/// from the day of the year, longitude from the hour; the equation of time (≤ 16 min, ≤ 4.1°) is left out.
pub fn subsolar(utc_ms: f64) -> (f64, f64) {
    let days = utc_ms / DAY_MS;
    let frac = days.rem_euclid(1.0);
    let mut lon = (0.5 - frac) * TAU;
    if lon <= -PI {
        lon += TAU;
    }
    // days since 1 January 00:00 of the solar year (J2000 is 1 January 12:00)
    let doy = (days - J2000_DAYS).rem_euclid(YEAR_DAYS) + 0.5;
    let lat = -OBLIQUITY_DEG.to_radians() * (TAU * (doy + 10.0) / YEAR_DAYS).cos();
    (lat, lon)
}

/// The sun's direction in Earth's own frame at a UTC time.
pub fn sun_local(utc_ms: f64) -> [f64; 3] {
    let (lat, lon) = subsolar(utc_ms);
    geo_local(lat, lon)
}

/// The pixel of an equirectangular map (180° W at the left edge, 90° N at the top; RGBA8) at a place.
pub fn sample_equirect(src: &[u8], sw: u32, sh: u32, lat: f64, lon: f64) -> [u8; 4] {
    let x = ((((lon + PI) / TAU) * sw as f64).floor() as i64).rem_euclid(sw as i64) as u32;
    let y = ((((FRAC_PI_2 - lat) / PI) * sh as f64).floor() as i64).clamp(0, sh as i64 - 1) as u32;
    let o = ((y * sw + x) * 4) as usize;
    [src[o], src[o + 1], src[o + 2], src[o + 3]]
}

/// An equirectangular map laid onto Bevy's UV sphere as a w × h texture (RGBA8): every texel shows the
/// map at the place of the sphere it lands on.
pub fn to_sphere(src: &[u8], sw: u32, sh: u32, w: u32, h: u32) -> Vec<u8> {
    let mut out = vec![0u8; (w * h * 4) as usize];
    for y in 0..h {
        for x in 0..w {
            let q = sphere_point((x as f64 + 0.5) / w as f64, (y as f64 + 0.5) / h as f64);
            let (lat, lon) = geo_of_local(q);
            let o = ((y * w + x) * 4) as usize;
            out[o..o + 4].copy_from_slice(&sample_equirect(src, sw, sh, lat, lon));
        }
    }
    out
}

/// The city lights of NASA's night map: its dark blue ground is dropped, only the lit towns stay (warm
/// white, by their red channel: the ground's red is under LIGHT_FLOOR).
pub const LIGHT_FLOOR: u8 = 60;
pub fn city_lights(night: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; night.len()];
    for (o, px) in out.chunks_exact_mut(4).zip(night.chunks_exact(4)) {
        let l = (px[0].saturating_sub(LIGHT_FLOOR)) as f64 / (255 - LIGHT_FLOOR) as f64;
        o.copy_from_slice(&[(255.0 * l) as u8, (200.0 * l) as u8, (115.0 * l) as u8, 255]);
    }
    out
}

fn smoothstep(e0: f64, e1: f64, x: f64) -> f64 {
    let t = ((x - e0) / (e1 - e0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// How dark a place is (0 day … 1 night) when the sun is at `sun` (Earth's frame): city lights show
/// only where this is above 0. Dusk spans from 0.04 above to 0.18 below the horizon (as the viewer).
pub fn darkness(q: [f64; 3], sun: [f64; 3]) -> f64 {
    1.0 - smoothstep(-0.18, 0.04, q[0] * sun[0] + q[1] * sun[1] + q[2] * sun[2])
}

/// The night texture: the city lights (a sphere texture, RGBA8) shown only on the dark side.
pub fn bake_night(lights: &[u8], w: u32, h: u32, sun: [f64; 3]) -> Vec<u8> {
    let cols: Vec<(f64, f64)> = (0..w).map(|x| (TAU * (x as f64 + 0.5) / w as f64).sin_cos()).collect();
    let mut out = vec![0u8; (w * h * 4) as usize];
    for y in 0..h {
        let lat = PI * (0.5 - (y as f64 + 0.5) / h as f64);
        let (sl, cl) = lat.sin_cos();
        for (x, &(sa, ca)) in cols.iter().enumerate() {
            let d = darkness([cl * ca, cl * sa, sl], sun);
            let o = ((y * w + x as u32) * 4) as usize;
            out[o] = (lights[o] as f64 * d) as u8;
            out[o + 1] = (lights[o + 1] as f64 * d) as u8;
            out[o + 2] = (lights[o + 2] as f64 * d) as u8;
            out[o + 3] = 255;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: [f64; 3], b: [f64; 3], eps: f64) -> bool {
        (0..3).all(|i| (a[i] - b[i]).abs() < eps)
    }

    #[test]
    fn genesis_looks_down_on_98_west() {
        let below = rot_z(earth_turn(GEO_LON_DEG), geo_local(0.0, GEO_LON_DEG.to_radians()));
        assert!(close(below, [0.0, 1.0, 0.0], 1e-12), "{below:?}");
    }

    #[test]
    fn noon_utc_sun_over_greenwich() {
        // 2026-06-21T12:00Z: near the June solstice
        let (lat, lon) = subsolar(1_782_043_200_000.0);
        assert!(lon.abs() < 1e-9, "lon {lon}");
        assert!((lat.to_degrees() - OBLIQUITY_DEG).abs() < 0.2, "lat {}", lat.to_degrees());
        // 2026-12-21T18:00Z: the sun over 90° W, far south
        let (lat, lon) = subsolar(1_797_876_000_000.0);
        assert!((lon.to_degrees() + 90.0).abs() < 1e-6, "lon {}", lon.to_degrees());
        assert!((lat.to_degrees() + OBLIQUITY_DEG).abs() < 0.2, "lat {}", lat.to_degrees());
    }

    #[test]
    fn only_the_towns_light_up() {
        let l = city_lights(&[30, 50, 90, 255, 255, 230, 160, 255, 60, 60, 60, 255]);
        assert_eq!(&l[0..4], &[0, 0, 0, 255], "the dark blue ground gives no light");
        assert_eq!(&l[4..8], &[255, 200, 115, 255], "a bright town is full warm light");
        assert_eq!(&l[8..12], &[0, 0, 0, 255], "the floor itself is dark");
    }

    #[test]
    fn the_map_lands_where_it_should() {
        // a 4 × 2 map: each quarter of longitude, north and south, a different colour
        let mut src = vec![0u8; 4 * 2 * 4];
        for y in 0..2u8 {
            for x in 0..4u8 {
                let o = ((y as usize) * 4 + x as usize) * 4;
                src[o..o + 4].copy_from_slice(&[x * 60, y * 200, 7, 255]);
            }
        }
        // 98° W, 30° N: the second quarter (−90°..0°)? no — 98° W is in −180°..−90°: the first quarter
        assert_eq!(sample_equirect(&src, 4, 2, 30f64.to_radians(), (-98f64).to_radians()), [0, 0, 7, 255]);
        assert_eq!(sample_equirect(&src, 4, 2, (-30f64).to_radians(), 10f64.to_radians()), [120, 200, 7, 255]);
    }
}
