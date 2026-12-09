//! The world map's mouse controls (operator 2026-12-01: "zoom in and out very fast, make slow; scroll
//! left right up down by mouse"). Pure maths, no Bevy (tested without the renderer).
//!
//! P-MAPCTL-01  zooming is gentle and reversible: one wheel notch changes the distance by at most 8 %,
//!              a trackpad pixel by at most 0.2 %, and zooming in then out by the same amount comes back.
//! P-MAPCTL-02  panning moves the view sideways only: the target moves across the screen, never toward
//!              or away from the camera, in proportion to the drag and to how far away the camera is.

/// Distance factor per wheel notch.
pub const ZOOM_PER_LINE: f32 = 1.08;
/// Distance change per trackpad pixel (exponential), and the cap on one event's pixels.
pub const ZOOM_PER_PIXEL: f32 = 0.002;
const MAX_PIXELS: f32 = 40.0;
/// How near and how far the wheel takes the camera, in station extents. Nearest was 0.15 (a wing filled the
/// view but its modules stayed small); 0.03 puts a single module across the view (operator 2026-12-09:
/// "allow closer zoom"). A station is at least 40 across, so the nearest is 1.2, outside the near plane (0.5).
pub const NEAREST: f32 = 0.03;
pub const FARTHEST: f32 = 10.0;
/// Target movement per dragged pixel, as a share of the camera's distance.
pub const PAN_PER_PIXEL: f32 = 0.0015;

/// The factor the camera's distance is multiplied by for one wheel event (`y` as the browser reports
/// it: positive = away from the user = zoom in). Lines are notches, otherwise pixels.
pub fn zoom_factor(lines: bool, y: f32) -> f32 {
    if !y.is_finite() {
        return 1.0;
    }
    if lines {
        ZOOM_PER_LINE.powf(-y.clamp(-1.0, 1.0))
    } else {
        (-y.clamp(-MAX_PIXELS, MAX_PIXELS) * ZOOM_PER_PIXEL).exp()
    }
}

/// The camera's screen-right and screen-up directions for azimuth `az` and elevation `el` (the camera
/// sits at target + d·(cos el sin az, sin el, cos el cos az) looking at the target).
pub fn screen_axes(az: f32, el: f32) -> ([f32; 3], [f32; 3], [f32; 3]) {
    let dir = [el.cos() * az.sin(), el.sin(), el.cos() * az.cos()];
    let right = [az.cos(), 0.0, -az.sin()];
    // up = dir × right
    let up = [dir[1] * right[2] - dir[2] * right[1], dir[2] * right[0] - dir[0] * right[2], dir[0] * right[1] - dir[1] * right[0]];
    (dir, right, up)
}

/// How far the target moves when the pointer is dragged by (dx, dy) screen pixels (y down) at camera
/// distance `dist`: the world follows the pointer.
pub fn pan_offset(az: f32, el: f32, dx: f32, dy: f32, dist: f32) -> [f32; 3] {
    if !(dx.is_finite() && dy.is_finite() && dist.is_finite()) {
        return [0.0; 3];
    }
    let (_, r, u) = screen_axes(az, el);
    let s = dist.max(0.0) * PAN_PER_PIXEL;
    [(-r[0] * dx + u[0] * dy) * s, (-r[1] * dx + u[1] * dy) * s, (-r[2] * dx + u[2] * dy) * s]
}
