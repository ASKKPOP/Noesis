//! The Grid as the Grid Builder Crew built it (D-V3-46), drawn by Bevy (D-V3-45): the outside of
//! the station — spine and its sections, the hub with its gravity generator, spokes, the twisted
//! wings with one cell per parcel, the exterior city blocks. A port of the outside of the crew's
//! three.js viewer (`/grids/`, scene.js); rooms (interiors) stay in that viewer.
//!
//! Laid out by [`crate::crew_layout`] (the same code as the dashboard's crew-layout.ts). It lives in
//! the same app as the ring station and the district (winit allows one event loop per page): its
//! own camera on render layer 2, its own lights, its world far from the others. A click on a
//! parcel cell tells the page its id ([`crate::scene::Host::crew_pick`]).

use crate::crew_detail;
use crate::crew_layout::{self, cell_triangles, layout_crew, pick, pick_scene, station_ray, wing_point, CrewLayout, CrewModel, PickScene, V3};
use crate::scene::{basic, hex, lin, points, Blend, Cmd, HostRes, Kit, MainCam};
use bevy::asset::RenderAssetUsages;
use bevy::camera::visibility::RenderLayers;
use bevy::camera::Exposure;
use bevy::core_pipeline::tonemapping::Tonemapping;
use bevy::light::AmbientLight;
use bevy::mesh::{Indices, PrimitiveTopology, TorusMeshBuilder};
use bevy::prelude::*;
use bevy::image::{ImageAddressMode, ImageSampler, ImageSamplerDescriptor};
use bevy::render::render_resource::{Extent3d, TextureDimension, TextureFormat};
use bevy::window::PrimaryWindow;
use std::f32::consts::PI;

/// Where the crew station's world sits, far from the ring station's and the district's.
const ORIGIN: Vec3 = Vec3::new(0.0, 60000.0, 0.0);
const LAYER: usize = 2;
const FOV_DEG: f32 = 42.0;
/// The crew viewer plays the station's turn this many times faster than real time.
const SPEED: f32 = 60.0;
/// Frames the crew view draws before it tells the page it is ready.
const READY_FRAMES: u32 = 2;

// ── state ─────────────────────────────────────────────────────────────────────

/// Crew commands handed over by the station's command drain.
#[derive(Resource, Default)]
pub(crate) struct CrewInbox(pub(crate) Vec<Cmd>);

struct Cell {
    mat: Handle<StandardMaterial>,
    glow: LinearRgba,
}

#[derive(Resource)]
struct Crew {
    open: bool,
    layout: Option<CrewLayout>,
    picks: Option<PickScene>,
    /// Frames left before `crew_ready(true)`; 0 once told.
    ready_in: u32,
    root: Option<Entity>,
    cells: Vec<Cell>,
    selected: Option<usize>,
    /// Merged meshes of the structure detail (one per primitive and finish).
    detail_meshes: usize,
    /// Seconds since the view opened (beacons blink).
    clock: f32,
    rx: f32,
    ry: f32,
    dist: f32,
    dist_goal: f32,
    turn: f32,
    drag: bool,
    last: Vec2,
    down: Vec2,
}

impl Default for Crew {
    fn default() -> Self {
        Crew { open: false, layout: None, picks: None, ready_in: 0, root: None, cells: Vec::new(), selected: None, detail_meshes: 0, clock: 0.0, rx: 0.42, ry: 0.85, dist: 900.0, dist_goal: 900.0, turn: 0.0, drag: false, last: Vec2::ZERO, down: Vec2::ZERO }
    }
}

#[derive(Component)]
struct CrewTag;
/// The station's root: it turns about the spine.
#[derive(Component)]
struct CrewRoot;
#[derive(Component)]
struct CrewCam;
/// The ring station's directional light. WebGL2 draws only one directional light in all, so while
/// the crew view is open this one is hidden and the crew view's sun is the one.
#[derive(Component)]
pub(crate) struct StationSun;
/// The detail's blinking lamps (beacons, mast tips).
#[derive(Component)]
struct Blink;
/// Earth's material, shared with the ring station's planet (the page sends its texture once).
#[derive(Resource)]
pub(crate) struct EarthMat(pub(crate) Handle<StandardMaterial>);

thread_local! {
    /// Counts the page can read (`crew_stats()`): open?, wings, parcel cells, spokes, blocks.
    pub static CSTATS: std::cell::RefCell<(bool, usize, usize, usize, usize)> = const { std::cell::RefCell::new((false, 0, 0, 0, 0)) };
}

/// Is the crew view's camera the one drawing? (for tests)
pub fn camera_active(world: &mut World) -> bool {
    let mut q = world.query_filtered::<&Camera, With<CrewCam>>();
    q.iter(world).any(|c| c.is_active)
}

/// The parcel picked last, if any (for tests).
pub fn selected(world: &mut World) -> Option<String> {
    let c = world.resource::<Crew>();
    c.selected.and_then(|k| c.layout.as_ref().map(|l| l.parcels[k].id.clone()))
}

/// Pick as a click straight at the centre of parcel `id`'s +x side would, in station coordinates (for tests).
pub fn pick_through(world: &mut World, id: &str) -> Option<String> {
    let c = world.resource::<Crew>();
    let (l, ps) = (c.layout.as_ref()?, c.picks.as_ref()?);
    let cell = l.parcels.iter().find(|p| p.id == id)?;
    let a = &l.wings[cell.wing];
    let side = wing_point(a, (cell.u0 + cell.u1) / 2.0, (cell.r_lo + cell.r_hi) / 2.0, a.w / 2.0);
    let o = [side[0] + 50.0, side[1], side[2]];
    pick(ps, o, [-1.0, 0.0, 0.0]).map(|k| l.parcels[k].id.clone())
}

/// Where a point of the station (its own coordinates) is in the world now (for tests).
pub fn station_to_world(world: &mut World, p: V3) -> Option<Vec3> {
    let xm = world.resource::<Crew>().layout.as_ref()?.xm as f32;
    let mut q = world.query_filtered::<&GlobalTransform, With<CrewRoot>>();
    let gt = q.iter(world).next()?;
    Some(gt.transform_point(v(p) - Vec3::new(xm, 0.0, 0.0)))
}

/// Pick with a world-space ray, the way a click does it (for tests).
pub fn pick_world_ray(world: &mut World, origin: Vec3, dir: Vec3) -> Option<String> {
    let mut q = world.query_filtered::<&GlobalTransform, With<CrewRoot>>();
    let inv = q.iter(world).next()?.to_matrix().inverse();
    let c = world.resource::<Crew>();
    pick_ray(c, inv, origin, dir).map(|k| c.layout.as_ref().map(|l| l.parcels[k].id.clone()).unwrap_or_default())
}

/// Set how far the station has turned about its spine (for tests).
pub fn set_turn(world: &mut World, angle: f32) {
    world.resource_mut::<Crew>().turn = angle;
}

/// The click path: world ray → the station's own frame (root turn inverse, +xm) → nearest hit.
fn pick_ray(c: &Crew, root_inv: Mat4, origin: Vec3, dir: Vec3) -> Option<usize> {
    let (l, ps) = (c.layout.as_ref()?, c.picks.as_ref()?);
    let m = root_inv.to_cols_array().map(|x| x as f64);
    let (o, d) = station_ray(m, l.xm, [origin.x as f64, origin.y as f64, origin.z as f64], [dir.x as f64, dir.y as f64, dir.z as f64]);
    pick(ps, o, d)
}

pub(crate) fn install(app: &mut App) {
    app.init_resource::<CrewInbox>().init_resource::<Crew>().add_systems(Startup, spawn_camera);
}

/// The crew systems, to run after the station's command drain.
pub(crate) fn systems() -> impl IntoScheduleConfigs<bevy::ecs::system::ScheduleSystem, ()> {
    (commands, frame).chain()
}

fn spawn_camera(mut cmd: Commands) {
    cmd.spawn((
        Camera3d::default(),
        Camera { is_active: false, order: 2, clear_color: ClearColorConfig::Custom(hex(0x000000)), ..default() },
        Projection::Perspective(PerspectiveProjection { fov: FOV_DEG.to_radians(), near: 0.5, far: 40000.0, ..default() }),
        // three's ACES filmic, exposure 1.05: Bevy scales light by 1 / (1.2 · 2^ev100)
        Tonemapping::AcesFitted,
        Exposure { ev100: -(1.2f32 * 1.05).log2() },
        // three's AmbientLight 0x202530 · 0.25 plus its HemisphereLight (sky 0x0a0c14, Earthshine 0x2d5c96, · 0.55), averaged
        AmbientLight { color: hex(0x3a5a86), brightness: 0.5 / PI, affects_lightmapped_meshes: true },
        Transform::from_translation(ORIGIN + Vec3::new(0.0, 300.0, 900.0)).looking_at(ORIGIN, Vec3::Y),
        CrewCam,
        RenderLayers::layer(LAYER),
    ));
}

// ── geometry ──────────────────────────────────────────────────────────────────

fn v(p: V3) -> Vec3 {
    Vec3::new(p[0] as f32, p[1] as f32, p[2] as f32)
}

fn mat(color: u32, metal: f32, rough: f32) -> StandardMaterial {
    StandardMaterial { base_color: hex(color), metallic: metal, perceptual_roughness: rough, cull_mode: None, double_sided: true, ..default() }
}
fn glow(color: u32, k: f32) -> StandardMaterial {
    StandardMaterial { base_color: hex(color), emissive: lin(color, k), perceptual_roughness: 0.4, ..default() }
}

/// A cylinder along x from x0 to x1 (three's cylX).
fn cyl_x(k: &mut Kit, parent: Entity, x0: f64, x1: f64, r: f64, m: StandardMaterial, res: u32) {
    let len = (x1 - x0).max(0.1) as f32;
    let tf = Transform::from_xyz(((x0 + x1) / 2.0) as f32, 0.0, 0.0).with_rotation(Quat::from_rotation_z(PI / 2.0));
    k.mesh(Some(parent), Cylinder::new(r as f32, len).mesh().resolution(res).build(), m, tf);
}

/// A ring around the spine axis at x (three's ringX: a torus in the YZ plane).
fn ring_x(k: &mut Kit, parent: Entity, x: f64, r: f64, tube: f64, m: StandardMaterial) {
    let (r, tube) = (r as f32, (tube as f32).min(r as f32 * 0.9));
    let mesh = TorusMeshBuilder { torus: Torus::new(r - tube, r + tube), minor_resolution: 12, major_resolution: 64, angle_range: 0.0..=(2.0 * PI) }.build();
    // Bevy's torus lies in XZ (around Y); turn its axis onto X.
    k.mesh(Some(parent), mesh, m, Transform::from_xyz(x as f32, 0.0, 0.0).with_rotation(Quat::from_rotation_z(PI / 2.0)));
}

/// A rod between two points.
fn rod(k: &mut Kit, parent: Entity, a: Vec3, b: Vec3, r: f32, m: StandardMaterial, res: u32) {
    let d = b - a;
    if d.length_squared() < 1e-6 {
        return;
    }
    let tf = Transform::from_translation(a + d * 0.5).with_rotation(Quat::from_rotation_arc(Vec3::Y, d.normalize()));
    k.mesh(Some(parent), Cylinder::new(r, d.length()).mesh().resolution(res).build(), m, tf);
}

/// A strip between two polylines (three's strip in scene.js), smooth normals.
fn strip(a: &[Vec3], b: &[Vec3]) -> Mesh {
    let mut pos = Vec::with_capacity(a.len() * 2);
    let mut idx: Vec<u32> = Vec::new();
    for i in 0..a.len() {
        pos.push(a[i].to_array());
        pos.push(b[i].to_array());
        if i + 1 < a.len() {
            let k = (i * 2) as u32;
            idx.extend_from_slice(&[k, k + 1, k + 2, k + 1, k + 3, k + 2]);
        }
    }
    let mut m = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default()).with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, pos).with_inserted_indices(Indices::U32(idx));
    m.compute_smooth_normals();
    m
}

/// Triangles as a flat-shaded mesh.
fn tri_mesh(tris: &[[V3; 3]], colors: Option<&[[f32; 4]]>) -> Mesh {
    let pos: Vec<[f32; 3]> = tris.iter().flat_map(|t| t.iter().map(|p| v(*p).to_array())).collect();
    let mut m = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default()).with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, pos);
    if let Some(c) = colors {
        m.insert_attribute(Mesh::ATTRIBUTE_COLOR, c.to_vec());
    }
    m.compute_flat_normals();
    m
}

/// The 12 triangles of a box at `pos` with axes `basis` (columns) and full extents `size`.
fn box_tris(pos: V3, basis: [V3; 3], size: V3, out: &mut Vec<[V3; 3]>) {
    let corner = |sx: f64, sy: f64, sz: f64| -> V3 {
        let mut p = pos;
        for i in 0..3 {
            p[i] += basis[0][i] * sx * size[0] / 2.0 + basis[1][i] * sy * size[1] / 2.0 + basis[2][i] * sz * size[2] / 2.0;
        }
        p
    };
    let c: Vec<V3> = (0..8).map(|k| corner(if k & 1 != 0 { 1.0 } else { -1.0 }, if k & 2 != 0 { 1.0 } else { -1.0 }, if k & 4 != 0 { 1.0 } else { -1.0 })).collect();
    for q in [[0, 2, 6, 4], [1, 5, 7, 3], [0, 4, 5, 1], [2, 3, 7, 6], [0, 1, 3, 2], [4, 6, 7, 5]] {
        out.push([c[q[0]], c[q[1]], c[q[2]]]);
        out.push([c[q[0]], c[q[2]], c[q[3]]]);
    }
}

// ── textures (the crew viewer's procedural canvases) ──────────────────────────

fn rgba_image(w: u32, h: u32, data: Vec<u8>, repeat: bool) -> Image {
    let mut img = Image::new(Extent3d { width: w, height: h, depth_or_array_layers: 1 }, TextureDimension::D2, data, TextureFormat::Rgba8UnormSrgb, RenderAssetUsages::default());
    if repeat {
        img.sampler = ImageSampler::Descriptor(ImageSamplerDescriptor { address_mode_u: ImageAddressMode::Repeat, address_mode_v: ImageAddressMode::Repeat, ..ImageSamplerDescriptor::linear() });
    }
    img
}
fn hashi(x: i64, y: i64, z: i64, s: i64) -> f64 {
    crew_layout::hash(x, y, z, s)
}
fn over(px: &mut [u8], rgb: [f64; 3], a: f64) {
    for k in 0..3 {
        px[k] = (px[k] as f64 * (1.0 - a) + rgb[k] * a).round().clamp(0.0, 255.0) as u8;
    }
}
/// Hull plates: subtle tone variation and seams (scene.js panelTexture).
fn panel_texture(base: u32, seed: i64) -> Image {
    let n = 256u32;
    let b = [((base >> 16) & 255) as f64, ((base >> 8) & 255) as f64, (base & 255) as f64];
    let mut d = vec![0u8; (n * n * 4) as usize];
    for y in 0..n {
        for x in 0..n {
            let o = ((y * n + x) * 4) as usize;
            d[o..o + 4].copy_from_slice(&[b[0] as u8, b[1] as u8, b[2] as u8, 255]);
            let (i, j) = ((y / 4) as i64, (x / 16) as i64); // 64 × 16 tiles
            let v = hashi(i, j, seed, 2);
            let white = v > 0.5;
            over(&mut d[o..o + 4], if white { [255.0; 3] } else { [0.0; 3] }, 0.03 + 0.06 * (v - 0.5).abs());
            if x % 16 == 0 || y % 32 == 0 {
                over(&mut d[o..o + 4], [0.0; 3], 0.35);
            }
        }
    }
    rgba_image(n, n, d, true)
}
/// The window band along a wing's side: a row per deck, a column per section; a built parcel is lit
/// (scene.js windowTexture). Row 0 is the floor side (deck 1), as the side strips' UVs expect.
fn window_texture(a: &crew_layout::WingLayout, lit: &std::collections::HashSet<(u32, u32)>, infra: bool) -> Image {
    let (w, h) = (1024u32, 32 * a.decks);
    let row_h = h as f64 / a.decks as f64;
    let mut d = vec![0u8; (w * h * 4) as usize];
    for y in 0..h {
        for x in 0..w {
            let o = ((y * w + x) * 4) as usize;
            d[o..o + 4].copy_from_slice(&[0x5d, 0x65, 0x72, 255]);
            let col = (x / 8) as i64;
            over(&mut d[o..o + 4], [0.0; 3], 0.05 + 0.08 * hashi(col * 16, 1, 2, 3));
        }
    }
    let per = w as f64 / a.n as f64;
    let rect = |d: &mut Vec<u8>, x0: f64, y0: f64, rw: f64, rh: f64, rgb: [f64; 3], al: f64| {
        for y in (y0.floor().max(0.0) as u32)..((y0 + rh).ceil().min(h as f64) as u32) {
            for x in (x0.floor().max(0.0) as u32)..((x0 + rw).ceil().min(w as f64) as u32) {
                let o = ((y * w + x) * 4) as usize;
                over(&mut d[o..o + 4], rgb, al);
            }
        }
    };
    for p in 0..a.n {
        for dk in 0..a.decks {
            let y = dk as f64 * row_h + row_h * 0.3;
            let on = lit.contains(&(p + 1, dk + 1));
            let mut x = p as f64 * per + 3.0;
            while x < (p + 1) as f64 * per - 3.0 {
                let xi = x as i64;
                let (rgb, al) = if on {
                    if infra { ([235.0, 242.0, 255.0], 0.75 + 0.25 * hashi(xi, dk as i64, p as i64, 4)) } else { ([255.0, 196.0 + 30.0 * hashi(xi, dk as i64, 1, 5), 120.0], 0.7 + 0.3 * hashi(xi, dk as i64, p as i64, 6)) }
                } else if dk == 0 && hashi(xi, dk as i64, p as i64, 7) < 0.12 {
                    ([120.0, 150.0, 190.0], 0.55)
                } else {
                    ([20.0, 26.0, 36.0], 1.0)
                };
                rect(&mut d, x, y, 2.0, row_h * 0.4, rgb, al);
                x += 3.5;
            }
        }
        rect(&mut d, p as f64 * per, 0.0, 1.0, h as f64, [0.0; 3], 0.6); // parcel wall
    }
    rgba_image(w, h, d, false)
}

fn vnoise(x: f64, y: f64, z: f64, s: i64) -> f64 {
    let (xi, yi, zi) = (x.floor(), y.floor(), z.floor());
    let (xf, yf, zf) = (x - xi, y - yi, z - zi);
    let (u, v, w) = (xf * xf * (3.0 - 2.0 * xf), yf * yf * (3.0 - 2.0 * yf), zf * zf * (3.0 - 2.0 * zf));
    let lerp = |a: f64, b: f64, t: f64| a + (b - a) * t;
    let c = |i: i64, j: i64, k: i64| hashi(xi as i64 + i, yi as i64 + j, zi as i64 + k, s);
    lerp(lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v), lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v), w)
}
fn fbm(x: f64, y: f64, z: f64, s: i64, oct: i64) -> f64 {
    let (mut a, mut f, mut amp) = (0.0, 1.0, 0.5);
    for i in 0..oct {
        a += amp * vnoise(x * f, y * f, z * f, s + i);
        f *= 2.03;
        amp *= 0.5;
    }
    a
}
/// Earth's day colours (scene.js earthColor): ice caps, green and dry land, shallow and deep sea.
fn earth_texture() -> Image {
    let (w, h) = (1024u32, 512u32);
    let mut d = vec![0u8; (w * h * 4) as usize];
    for yy in 0..h {
        let lat = std::f64::consts::PI * (0.5 - (yy as f64 + 0.5) / h as f64);
        let (cl, sl) = (lat.cos(), lat.sin());
        for xx in 0..w {
            let lon = 2.0 * std::f64::consts::PI * (xx as f64 + 0.5) / w as f64;
            let (x, y, z) = (cl * lon.cos(), sl, cl * lon.sin());
            let n = fbm(x * 2.1 + 5.0, y * 2.1, z * 2.1, 7, 5);
            let ice = lat.abs() > 1.22 - 0.08 * fbm(x * 6.0, y * 6.0, z * 6.0, 3, 2);
            let col = if ice {
                [232.0, 238.0, 244.0]
            } else if n > 0.53 {
                let m = fbm(x * 9.0, y * 9.0, z * 9.0, 11, 3);
                if lat.abs() < 0.5 && m > 0.5 { [168.0 + 30.0 * m, 140.0 + 20.0 * m, 96.0] } else { [52.0 + 50.0 * m, 88.0 + 40.0 * m, 46.0 + 20.0 * m] }
            } else {
                let deep = ((0.53 - n) * 5.0).min(1.0);
                [10.0 + 20.0 * (1.0 - deep), 42.0 + 40.0 * (1.0 - deep), 92.0 + 50.0 * (1.0 - deep)]
            };
            let o = ((yy * w + xx) * 4) as usize;
            d[o..o + 4].copy_from_slice(&[col[0] as u8, col[1] as u8, col[2] as u8, 255]);
        }
    }
    rgba_image(w, h, d, false)
}

/// A strip between two polylines with UVs (three's strip in scene.js), smooth normals.
fn strip_uv(a: &[Vec3], b: &[Vec3], uv_a: impl Fn(usize) -> [f32; 2], uv_b: impl Fn(usize) -> [f32; 2]) -> Mesh {
    let mut m = strip(a, b);
    let uv: Vec<[f32; 2]> = (0..a.len()).flat_map(|i| [uv_a(i), uv_b(i)]).collect();
    m.insert_attribute(Mesh::ATTRIBUTE_UV_0, uv);
    m
}

/// The crew viewer's finishes of the structure detail (scene.js DM).
fn finish_mat(f: crew_detail::Finish) -> StandardMaterial {
    use crew_detail::Finish as F;
    let lit = |metal: f32, rough: f32| StandardMaterial { base_color: Color::WHITE, metallic: metal, perceptual_roughness: rough, ..default() };
    match f {
        F::Plate => lit(0.55, 0.45),
        F::Dark => lit(0.6, 0.5),
        F::Frame => lit(0.7, 0.38),
        F::White => StandardMaterial { cull_mode: None, double_sided: true, ..lit(0.05, 0.75) },
        F::Foil => StandardMaterial { base_color: hex(0xd9b46a), ..lit(1.0, 0.32) },
        F::Nozzle => StandardMaterial { cull_mode: None, double_sided: true, ..lit(0.8, 0.3) },
        F::Glow | F::Blink => StandardMaterial { base_color: Color::WHITE, unlit: true, ..default() },
    }
}

/// A unit primitive of the detail (scene.js PRIM), as triangles with normals.
fn prim_mesh(p: crew_detail::Prim) -> Mesh {
    use crew_detail::Prim as P;
    match p {
        P::Box => Cuboid::new(1.0, 1.0, 1.0).mesh().build(),
        P::Cyl => Cylinder::new(0.5, 1.0).mesh().resolution(10).build(),
        P::Tube => Cylinder::new(0.5, 1.0).mesh().resolution(20).build(),
        P::Cone => ConicalFrustum { radius_top: 0.18, radius_bottom: 0.5, height: 1.0 }.mesh().resolution(10).build(),
        P::Sphere => Sphere::new(0.5).mesh().uv(10, 6),
        P::Disc => Circle::new(0.5).mesh().resolution(20).build(),
        P::Dish => {
            // lathe of (0.5·i/8, 0.25·(i/8)²) about y, 20 segments, both faces
            let (n, rings) = (20usize, 9usize);
            let mut pos = Vec::new();
            let mut idx: Vec<u32> = Vec::new();
            for j in 0..=n {
                let a = j as f32 / n as f32 * 2.0 * PI;
                for i in 0..rings {
                    let t = i as f32 / 8.0;
                    pos.push([0.5 * t * a.sin(), 0.25 * t * t, 0.5 * t * a.cos()]);
                }
            }
            for j in 0..n {
                for i in 0..rings - 1 {
                    let (a0, a1) = ((j * rings + i) as u32, ((j + 1) * rings + i) as u32);
                    idx.extend_from_slice(&[a0, a1, a0 + 1, a1, a1 + 1, a0 + 1]);
                }
            }
            let mut m = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default()).with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, pos).with_inserted_indices(Indices::U32(idx));
            m.compute_smooth_normals();
            m
        }
    }
}

/// Every instance of one (primitive, finish) merged into one mesh with per-vertex colours: a few
/// draw calls for tens of thousands of parts (the crew viewer's instanced meshes).
fn merged(prim: &Mesh, list: &[&crew_detail::DetailInstance]) -> Mesh {
    let pos: Vec<[f32; 3]> = prim.attribute(Mesh::ATTRIBUTE_POSITION).and_then(|a| a.as_float3()).map(|p| p.to_vec()).unwrap_or_default();
    let nor: Vec<[f32; 3]> = match prim.attribute(Mesh::ATTRIBUTE_NORMAL) {
        Some(bevy::mesh::VertexAttributeValues::Float32x3(n)) => n.clone(),
        _ => vec![[0.0, 1.0, 0.0]; pos.len()],
    };
    let idx: Vec<u32> = match prim.indices() {
        Some(Indices::U16(i)) => i.iter().map(|&x| x as u32).collect(),
        Some(Indices::U32(i)) => i.clone(),
        None => (0..pos.len() as u32).collect(),
    };
    let (nv, ni) = (pos.len() * list.len(), idx.len() * list.len());
    let (mut p_out, mut n_out, mut c_out, mut i_out) = (Vec::with_capacity(nv), Vec::with_capacity(nv), Vec::with_capacity(nv), Vec::<u32>::with_capacity(ni));
    for inst in list {
        let m = Mat4::from_cols_array(&inst.m.map(|x| x as f32));
        let m3 = Mat3::from_mat4(m);
        let det = m3.determinant();
        // normals: inverse transpose (the cofactor matrix over det), so a thin or flipped part still lights right
        let nm = if det.abs() > 1e-12 { m3.inverse().transpose() } else { m3 };
        let base = p_out.len() as u32;
        let col = Color::LinearRgba(LinearRgba::rgb(inst.color[0] as f32, inst.color[1] as f32, inst.color[2] as f32)).to_linear();
        for (k, q) in pos.iter().enumerate() {
            p_out.push(m.transform_point3(Vec3::from(*q)).to_array());
            n_out.push((nm * Vec3::from(nor[k])).normalize_or(Vec3::Y).to_array());
            c_out.push([col.red, col.green, col.blue, 1.0]);
        }
        if det < 0.0 {
            for t in idx.chunks(3) {
                i_out.extend_from_slice(&[base + t[0], base + t[2], base + t[1]]);
            }
        } else {
            i_out.extend(idx.iter().map(|i| base + i));
        }
    }
    Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
        .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, p_out)
        .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, n_out)
        .with_inserted_attribute(Mesh::ATTRIBUTE_COLOR, c_out)
        .with_inserted_indices(Indices::U32(i_out))
}

// ── building the station ───────────────────────────────────────────────────────

/// Earth's radius and the station's height above it (the crew viewer's real scale).
const RE: f32 = 6_371_000.0;
const ALT: f32 = 420_000.0;

fn build(k: &mut Kit, c: &mut Crew, l: &CrewLayout, earth: Option<Handle<StandardMaterial>>) {
    let root = k.cmd.spawn((Transform::from_translation(ORIGIN), Visibility::default(), RenderLayers::layer(LAYER), CrewTag, CrewRoot)).id();
    c.root = Some(root);
    let station = k.group(Some(root), Transform::from_xyz(-l.xm as f32, 0.0, 0.0));
    let rs = l.rs;
    let hull_tex = k.images.add(panel_texture(0xc4c8cf, 1));
    let dark_tex = k.images.add(panel_texture(0x80868f, 2));
    let hull_mat = k.mats.add(StandardMaterial { base_color: hex(0xc9cdd4), base_color_texture: Some(hull_tex.clone()), metallic: 0.55, perceptual_roughness: 0.42, cull_mode: None, double_sided: true, ..default() });
    let dark_mat = k.mats.add(StandardMaterial { base_color: hex(0x8a919c), base_color_texture: Some(dark_tex), metallic: 0.6, perceptual_roughness: 0.5, cull_mode: None, double_sided: true, ..default() });
    let hull = || mat(0xc4c8cf, 0.55, 0.42);
    let hull_dark = || mat(0x80868f, 0.6, 0.5);
    let truss = || mat(0x9aa1ab, 0.7, 0.38);
    let foil = || mat(0xd9b46a, 1.0, 0.32);
    let put = |k: &mut Kit, mesh: Mesh, m: &Handle<StandardMaterial>| {
        let mh = k.meshes.add(mesh);
        let e = k.cmd.spawn((Mesh3d(mh), MeshMaterial3d(m.clone()), Transform::default(), RenderLayers::layer(LAYER))).id();
        k.cmd.entity(station).add_child(e);
        e
    };

    // the sky: stars, the sun's light, Earthshine from below, Earth itself (none of it turns with the station)
    let mut rng = crate::layout::Rng::new(0x9e3779b9);
    let mut stars = Vec::with_capacity(2500);
    let far = (l.ext * 30.0) as f32;
    for _ in 0..2500 {
        let z = 2.0 * rng.next_f64() - 1.0;
        let t = rng.next_f64() * std::f64::consts::TAU;
        let r = (1.0 - z * z).sqrt();
        stars.push([(far as f64 * r * t.cos()) as f32, (far as f64 * r * t.sin()) as f32, (far as f64 * z) as f32]);
    }
    let sky = k.mesh(None, points(stars), basic(0xcfd6e4, 1.0, Blend::Normal, None), Transform::from_translation(ORIGIN));
    k.cmd.entity(sky).insert(CrewTag);
    let sun = Vec3::new(-0.55, 0.62, 0.56).normalize();
    k.cmd.spawn((DirectionalLight { color: hex(0xfff4e6), illuminance: 3.4, shadow_maps_enabled: false, ..default() }, Transform::from_translation(ORIGIN + sun).looking_at(ORIGIN, Vec3::Y), RenderLayers::layer(LAYER), CrewTag));
    // (three's HemisphereLight — blue Earthshine — is folded into the camera's ambient: WebGL2 allows one directional light)
    let sun_disc = k.mesh(None, Sphere::new(far * 0.02).mesh().uv(16, 10), basic(0xfffaeb, 1.0, Blend::Normal, None), Transform::from_translation(ORIGIN + sun * far * 0.9));
    k.cmd.entity(sun_disc).insert(CrewTag);
    let earth_at = ORIGIN - Vec3::Y * (RE + ALT);
    // the crew viewer's procedural Earth (land, sea, ice), not the ring station's photo
    let _ = earth;
    let et = k.images.add(earth_texture());
    let earth_mat = k.mats.add(StandardMaterial { base_color: Color::WHITE, base_color_texture: Some(et), perceptual_roughness: 0.92, ..default() });
    let em = k.meshes.add(Sphere::new(RE).mesh().uv(128, 64));
    let e = k.cmd.spawn((Mesh3d(em), MeshMaterial3d(earth_mat), Transform::from_translation(earth_at).with_rotation(Quat::from_rotation_z(PI / 2.0 - 0.6)), RenderLayers::layer(LAYER), CrewTag)).id();
    let _ = e;
    let atmo = k.mesh(None, Sphere::new(RE * 1.006).mesh().uv(128, 64), StandardMaterial { base_color: Color::srgba(0.35, 0.62, 1.0, 0.22), unlit: true, alpha_mode: AlphaMode::Add, cull_mode: Some(bevy::render::render_resource::Face::Front), ..default() }, Transform::from_translation(earth_at));
    k.cmd.entity(atmo).insert(CrewTag);

    // spine: the core tube end to end, then each named section
    cyl_x(k, station, l.spine.0, l.spine.1, l.spine.2, hull_dark(), 24);
    for s in &l.sections {
        let (x0, x1) = (s.x0, s.x1);
        let (xm, len) = ((x0 + x1) / 2.0, x1 - x0);
        match s.name.as_str() {
            "hub" => {}
            "radiators" => {
                for q in 0..4 {
                    let a = q as f32 * PI / 2.0 + PI / 4.0;
                    let rot = Quat::from_rotation_x(a);
                    let at = rot * Vec3::new(xm as f32, 0.0, (34.0 * rs) as f32);
                    k.mesh(Some(station), Cuboid::new((len * 0.6).max(0.1) as f32, 0.6, (46.0 * rs) as f32).mesh().build(), mat(0xeceae4, 0.05, 0.75), Transform::from_translation(at).with_rotation(rot));
                    rod(k, station, rot * Vec3::new(xm as f32, 0.0, 0.0), rot * Vec3::new(xm as f32, 0.0, (12.0 * rs) as f32), 1.2, truss(), 8);
                }
            }
            "power_plant" => {
                k.mesh(Some(station), Sphere::new((26.0 * rs) as f32).mesh().uv(48, 32), hull_dark(), Transform::from_xyz(x0 as f32, 0.0, 0.0));
                ring_x(k, station, x0, 32.0 * rs, 2.2 * rs, glow(0x6fd8ff, 2.2));
                let r = (7.0 * rs) as f32;
                let legs: Vec<f32> = (0..4).map(|q| q as f32 * PI / 2.0 + PI / 4.0).collect();
                let at = |a: f32, x: f64| Vec3::new(x as f32, r * a.cos(), r * a.sin());
                for &a in &legs {
                    rod(k, station, at(a, x0 + 24.0 * rs), at(a, x1), 0.9, truss(), 8);
                }
                let st = (len / 12.0).max(6.0);
                let mut x = x0 + 24.0 * rs;
                while x < x1 - st {
                    for q in 0..4 {
                        rod(k, station, at(legs[q], x), at(legs[(q + 1) % 4], x + st), 0.5, truss(), 6);
                    }
                    x += st;
                }
            }
            "operations_ring" => {
                ring_x(k, station, xm, 48.0 * rs, 4.5 * rs, hull());
                for q in 0..4 {
                    let a = q as f32 * PI / 2.0;
                    let dir = Vec3::new(0.0, a.cos(), a.sin());
                    let base = Vec3::new(xm as f32, 0.0, 0.0);
                    rod(k, station, base + dir * (6.0 * rs) as f32, base + dir * (44.0 * rs) as f32, 1.5, truss(), 8);
                }
            }
            "government_core" => {
                cyl_x(k, station, x0 + len * 0.35, x0 + len * 0.55, 15.0 * rs, foil(), 48);
                k.mesh(Some(station), Sphere::new((23.0 * rs) as f32).mesh().uv(48, 32), hull(), Transform::from_xyz((x0 + len * 0.65) as f32, 0.0, 0.0));
                k.mesh(Some(station), Sphere::new((23.4 * rs) as f32).mesh().uv(48, 32), mat(0x223044, 0.9, 0.08), Transform::from_xyz((x0 + len * 0.65) as f32 + 0.2, 0.0, 0.0).with_scale(Vec3::new(1.0, 0.98, 0.98)));
                ring_x(k, station, x0 + len * 0.81, 36.0 * rs, 6.0 * rs, hull_dark());
            }
            _ => cyl_x(k, station, x0, x1, 12.0 * rs, hull(), 48),
        }
    }

    // hub, the gravity generator ring, the hub's stiffening rings, nav lights at the ends
    cyl_x(k, station, l.hub.x0, l.hub.x1, l.hub.r, hull(), 64);
    ring_x(k, station, l.hub.gen_x, l.hub.gen_r, 2.4 * rs, glow(0xb48cff, 1.4));
    for q in 0..=3 {
        ring_x(k, station, l.hub.x0 + (l.hub.x1 - l.hub.x0) * (0.03 + 0.94 * q as f64 / 3.0), l.hub.r * 1.05, 1.6 * rs, hull_dark());
    }
    for (x, col) in [(l.x0 - 4.0, 0xff3030), (l.x1 + 4.0, 0x30ff60)] {
        k.mesh(Some(station), Sphere::new(1.8).mesh().uv(12, 8), basic(col, 1.0, Blend::Normal, None), Transform::from_xyz(x as f32, 0.0, 0.0));
    }

    // wings: panelled inner and outer hull faces, the window bands on both sides, foil end caps, ribs at the parcel walls
    let built: std::collections::HashSet<(usize, u32, u32)> = l.parcels.iter().filter(|p| p.built).map(|p| (p.wing, p.section, p.deck)).collect();
    for (wi, a) in l.wings.iter().enumerate() {
        let n = crew_layout::SHELL_SEG;
        let ring = |c: usize| -> Vec<Vec3> { a.shell.iter().map(|r| v(r[c])).collect() };
        let along8 = |i: usize| i as f32 / n as f32 * 8.0;
        put(k, strip_uv(&ring(0), &ring(1), move |i| [along8(i), 0.0], move |i| [along8(i), 1.0]), &hull_mat);
        put(k, strip_uv(&ring(3), &ring(2), move |i| [along8(i), 0.0], move |i| [along8(i), 1.0]), &dark_mat);
        let lit: std::collections::HashSet<(u32, u32)> = built.iter().filter(|b| b.0 == wi).map(|b| (b.1, b.2)).collect();
        let wt = k.images.add(window_texture(a, &lit, a.zone == "infrastructure"));
        let side_mat = k.mats.add(StandardMaterial { base_color: Color::WHITE, base_color_texture: Some(wt.clone()), emissive: LinearRgba::rgb(1.25, 1.25, 1.25), emissive_texture: Some(wt), metallic: 0.4, perceptual_roughness: 0.5, cull_mode: None, double_sided: true, ..default() });
        let along1 = |i: usize| i as f32 / n as f32;
        // v: 1 on the inner edge, 0 on the outer (floor) edge — image row 0 is deck 1, the floor side
        put(k, strip_uv(&ring(0), &ring(3), move |i| [along1(i), 1.0], move |i| [along1(i), 0.0]), &side_mat);
        put(k, strip_uv(&ring(1), &ring(2), move |i| [along1(i), 1.0], move |i| [along1(i), 0.0]), &side_mat);
        for i in [0, n] {
            let r = a.shell[i];
            k.mesh(Some(station), tri_mesh(&[[r[0], r[1], r[2]], [r[0], r[2], r[3]]], None), foil(), Transform::default());
        }
        for pw in 0..=a.n {
            let i = ((pw as f64 / a.n as f64) * n as f64).round() as usize;
            let r = a.shell[i];
            for q in 0..4 {
                rod(k, station, v(r[q]), v(r[(q + 1) % 4]), 0.7, truss(), 6);
            }
        }
    }

    // parcels: one cell each, drawn only while picked (the hull and its window band show the parcels)
    c.cells.clear();
    for p in &l.parcels {
        let a = &l.wings[p.wing];
        let m = StandardMaterial { base_color: Color::srgba(0.56, 0.9, 0.95, 0.0), emissive: LinearRgba::BLACK, unlit: true, alpha_mode: AlphaMode::Blend, cull_mode: None, double_sided: true, ..default() };
        let mh = k.mats.add(m);
        let mesh = k.meshes.add(tri_mesh(&cell_triangles(a, p), None));
        let e = k.cmd.spawn((Mesh3d(mesh), MeshMaterial3d(mh.clone()), Transform::default(), RenderLayers::layer(LAYER))).id();
        k.cmd.entity(station).add_child(e);
        c.cells.push(Cell { mat: mh, glow: LinearRgba::BLACK });
    }

    // spokes: shafts with stiffening rings, docking collars at both ends and two utility rails
    let spoke_mat = k.mats.add(StandardMaterial { base_color: hex(0xc9cdd4), base_color_texture: Some(hull_tex), metallic: 0.55, perceptual_roughness: 0.42, ..default() });
    for s in &l.spokes {
        let (p0, p1) = (v(s.p0), v(s.p1));
        let (d, len) = ((p1 - p0).normalize(), (p1 - p0).length());
        let r = (s.width / 2.0) as f32;
        let shaft = k.meshes.add(Cylinder::new(r, len).mesh().resolution(32).build());
        let e = k.cmd.spawn((Mesh3d(shaft), MeshMaterial3d(spoke_mat.clone()), Transform::from_translation(p0 + (p1 - p0) * 0.5).with_rotation(Quat::from_rotation_arc(Vec3::Y, d)), RenderLayers::layer(LAYER))).id();
        k.cmd.entity(station).add_child(e);
        let cl = s.collar as f32;
        let step = (len / 40.0).max(24.0);
        let mut t = cl;
        while t < len - cl * 0.6 {
            rod(k, station, p0 + d * (t - 1.1), p0 + d * (t + 1.1), r + 0.9, hull_dark(), 24);
            t += step;
        }
        if cl > 0.0 {
            rod(k, station, p0, p0 + d * (cl / 2.0), (s.width * 0.8) as f32, foil(), 24);
            rod(k, station, p1 - d * (cl / 2.0), p1, (s.width * 0.8) as f32, foil(), 24);
        }
        let mut side = d.cross(Vec3::X);
        if side.length_squared() < 1e-6 {
            side = Vec3::Y;
        }
        let side = side.normalize();
        for sg in [-1.0f32, 1.0] {
            let off = side * sg * (r + 2.5);
            rod(k, station, p0 + off, p1 + off, 0.7, truss(), 6);
        }
    }

    // the wings' city crust: one mesh of blocks (shaded per block), one of roof lights
    let mut tris = Vec::with_capacity(l.blocks.len() * 12);
    let mut cols = Vec::with_capacity(l.blocks.len() * 36);
    let mut lit_tris = Vec::new();
    let mut lit_cols = Vec::new();
    for b in &l.blocks {
        box_tris(b.pos, b.basis, b.size, &mut tris);
        let c = Color::srgb(b.shade[0] as f32, b.shade[1] as f32, b.shade[2] as f32).to_linear();
        cols.extend(std::iter::repeat_n([c.red, c.green, c.blue, 1.0], 36));
        if b.lit > 0.0 {
            let n = b.basis[1];
            let top = [b.pos[0] + n[0] * (b.size[1] / 2.0 + 0.05), b.pos[1] + n[1] * (b.size[1] / 2.0 + 0.05), b.pos[2] + n[2] * (b.size[1] / 2.0 + 0.05)];
            box_tris(top, b.basis, [(b.size[0] * 0.6).min(2.5), 0.08, (b.size[2] * 0.6).min(2.5)], &mut lit_tris);
            let k2 = b.lit as f32;
            let lc = Color::srgb(k2, 0.82 * k2, 0.5 * k2).to_linear();
            lit_cols.extend(std::iter::repeat_n([lc.red, lc.green, lc.blue, 1.0], 36));
        }
    }
    if !tris.is_empty() {
        k.mesh(Some(station), tri_mesh(&tris, Some(&cols)), StandardMaterial { base_color: Color::WHITE, metallic: 0.55, perceptual_roughness: 0.5, ..default() }, Transform::default());
    }
    if !lit_tris.is_empty() {
        k.mesh(Some(station), tri_mesh(&lit_tris, Some(&lit_cols)), StandardMaterial { base_color: Color::WHITE, unlit: true, ..default() }, Transform::default());
    }

    // the structure detail: one merged mesh per (primitive, finish)
    let mut bins: Vec<((crew_detail::Prim, crew_detail::Finish), Vec<&crew_detail::DetailInstance>)> = Vec::new();
    for d in &l.details.instances {
        match bins.iter_mut().find(|(key, _)| *key == (d.prim, d.fin)) {
            Some((_, list)) => list.push(d),
            None => bins.push(((d.prim, d.fin), vec![d])),
        }
    }
    c.detail_meshes = 0;
    for ((prim, fin), list) in bins {
        let mesh = merged(&prim_mesh(prim), &list);
        let e = k.mesh(Some(station), mesh, finish_mat(fin), Transform::default());
        if fin == crew_detail::Finish::Blink {
            k.cmd.entity(e).insert(Blink);
        }
        c.detail_meshes += 1;
    }
}

fn select(c: &mut Crew, mats: &mut Assets<StandardMaterial>, k: Option<usize>) {
    // a cell is drawn only while it is the picked one
    if let Some(old) = c.selected.take() {
        if let Some(cell) = c.cells.get(old) {
            if let Some(mut m) = mats.get_mut(&cell.mat) {
                m.base_color.set_alpha(0.0);
                m.emissive = cell.glow;
            }
        }
    }
    if let Some(k) = k {
        if let Some(cell) = c.cells.get(k) {
            if let Some(mut m) = mats.get_mut(&cell.mat) {
                m.base_color.set_alpha(0.45);
            }
            c.selected = Some(k);
        }
    }
}

/// Merged detail meshes built, for checks.
pub fn detail_meshes(world: &mut World) -> usize {
    world.resource::<Crew>().detail_meshes
}

// ── systems ───────────────────────────────────────────────────────────────────

#[allow(clippy::too_many_arguments, clippy::type_complexity)]
fn commands(
    mut inbox: ResMut<CrewInbox>,
    mut c: ResMut<Crew>,
    mut cmd: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    mut mats: ResMut<Assets<StandardMaterial>>,
    mut images: ResMut<Assets<Image>>,
    tagged: Query<Entity, With<CrewTag>>,
    window: Query<&Window, With<PrimaryWindow>>,
    host: NonSend<HostRes>,
    earth: Option<Res<EarthMat>>,
    mut station_sun: Query<&mut Visibility, With<StationSun>>,
    mut cams: ParamSet<(Query<&mut Camera, With<MainCam>>, Query<(&mut Camera, &mut Projection), With<CrewCam>>)>,
) {
    if inbox.0.is_empty() {
        return;
    }
    let queued = std::mem::take(&mut inbox.0);
    let mut show: Option<bool> = None;
    for q in queued {
        match q {
            Cmd::CrewModel(json) => {
                let Ok(model) = serde_json::from_str::<CrewModel>(&json) else {
                    host.0.crew_ready(false); // the page falls back to the crew viewer
                    continue;
                };
                for e in tagged.iter() {
                    cmd.entity(e).despawn();
                }
                let l = layout_crew(&model);
                *c = Crew { open: true, ..Crew::default() };
                let aspect = window.single().map(|w| w.width() / w.height().max(1.0)).unwrap_or(16.0 / 9.0);
                let fit = crate::layout::fit_distance(l.ext, FOV_DEG as f64, aspect as f64) as f32;
                c.dist = fit * 0.9;
                c.dist_goal = c.dist;
                let mut k = Kit { cmd: &mut cmd, meshes: &mut meshes, mats: &mut mats, images: &mut images, layers: RenderLayers::layer(LAYER) };
                build(&mut k, &mut c, &l, earth.as_ref().map(|e| e.0.clone()));
                CSTATS.with(|s| *s.borrow_mut() = (true, l.wings.len(), l.parcels.len(), l.spokes.len(), l.blocks.len()));
                c.picks = Some(pick_scene(&l));
                c.ready_in = READY_FRAMES;
                // Earth lies 6,800 km below: the far plane (frustum culling only; depth is reverse-Z) reaches past it
                let far = 2.0e7f32.max((l.ext * 40.0) as f32);
                for (_, mut proj) in cams.p1().iter_mut() {
                    if let Projection::Perspective(p) = proj.as_mut() {
                        p.far = far;
                    }
                }
                c.layout = Some(l);
                show = Some(true);
            }
            Cmd::CrewSelect(id) => {
                let k = id.and_then(|id| c.layout.as_ref().and_then(|l| l.parcels.iter().position(|p| p.id == id)));
                select(&mut c, &mut mats, k);
            }
            Cmd::CrewClose => {
                for e in tagged.iter() {
                    cmd.entity(e).despawn();
                }
                *c = Crew::default();
                CSTATS.with(|s| *s.borrow_mut() = (false, 0, 0, 0, 0));
                show = Some(false);
            }
            _ => {}
        }
    }
    if let Some(crew) = show {
        for mut vis in station_sun.iter_mut() {
            *vis = if crew { Visibility::Hidden } else { Visibility::Inherited };
        }
        for mut cam in cams.p0().iter_mut() {
            cam.is_active = !crew;
        }
        for (mut cam, _) in cams.p1().iter_mut() {
            cam.is_active = crew;
        }
    }
}

#[allow(clippy::too_many_arguments, clippy::type_complexity)]
fn frame(
    time: Res<Time>,
    mut c: ResMut<Crew>,
    buttons: Res<ButtonInput<MouseButton>>,
    touches: Option<Res<Touches>>,
    mut wheel: MessageReader<bevy::input::mouse::MouseWheel>,
    window: Query<&Window, With<PrimaryWindow>>,
    mut q: ParamSet<(Query<(&Camera, &GlobalTransform, &mut Transform), With<CrewCam>>, Query<(&GlobalTransform, &mut Transform), (With<CrewRoot>, Without<CrewCam>)>)>,
    mut mats: ResMut<Assets<StandardMaterial>>,
    host: NonSend<HostRes>,
    mut blinks: Query<&mut Visibility, With<Blink>>,
) {
    if !c.open {
        wheel.clear();
        return;
    }
    // beacons and mast tips blink: on 0.3 s of every 1.4 s
    c.clock += time.delta_secs();
    let on = (c.clock % 1.4) < 0.3;
    for mut vis in blinks.iter_mut() {
        *vis = if on { Visibility::Inherited } else { Visibility::Hidden };
    }
    if c.ready_in > 0 {
        c.ready_in -= 1;
        if c.ready_in == 0 {
            host.0.crew_ready(true);
        }
    }
    let k = (time.delta_secs() * 60.0).min(6.0);
    // the station turns about its spine (the crew viewer's rate × SPEED)
    let period = c.layout.as_ref().map(|l| l.rotation_minutes as f32).unwrap_or(60.0).max(0.1);
    c.turn = (c.turn + time.delta_secs() * SPEED * 2.0 * PI / (period * 60.0)) % (2.0 * PI);
    let turn = c.turn;
    let mut root_inv: Option<Mat4> = None;
    for (gt, mut tf) in q.p1().iter_mut() {
        tf.rotation = Quat::from_rotation_x(turn);
        root_inv = Some(gt.to_matrix().inverse());
    }

    // input: drag turns the camera, the wheel moves closer or further, a click picks
    let touches = touches.as_deref();
    let win = window.single().ok();
    let pointer = touches.and_then(|t| t.iter().next()).map(|t| t.position()).or_else(|| win.and_then(|w| w.cursor_position()));
    let up_pos = touches.and_then(|t| t.iter_just_released().next()).map(|t| t.position()).or(pointer);
    if buttons.just_pressed(MouseButton::Left) || touches.is_some_and(|t| t.any_just_pressed()) {
        if let Some(p) = pointer {
            c.drag = true;
            c.last = p;
            c.down = p;
        }
    }
    let mut click = None;
    if (buttons.just_released(MouseButton::Left) || touches.is_some_and(|t| t.any_just_released())) && c.drag {
        c.drag = false;
        if let Some(p) = up_pos {
            if p.distance(c.down) <= 5.0 {
                click = Some(p);
            }
        }
    }
    if c.drag {
        if let Some(p) = pointer {
            let d = p - c.last;
            c.ry -= d.x * 0.006;
            c.rx = (c.rx + d.y * 0.006).clamp(-1.45, 1.45);
            c.last = p;
        }
    }
    let ext = c.layout.as_ref().map(|l| l.ext as f32).unwrap_or(300.0);
    for ev in wheel.read() {
        let dy = match ev.unit {
            bevy::input::mouse::MouseScrollUnit::Line => -ev.y * 40.0,
            bevy::input::mouse::MouseScrollUnit::Pixel => -ev.y,
        };
        c.dist_goal = (c.dist_goal * (1.0 + dy * 0.0015)).clamp(ext * 0.3, ext * 8.0);
    }
    let a = 1.0 - (1.0 - 0.12f32).powf(k);
    c.dist += (c.dist_goal - c.dist) * a;

    let (rx, ry, dist) = (c.rx, c.ry, c.dist);
    let mut cams = q.p0();
    let Ok((camera, cam_gt, mut tf)) = cams.single_mut() else { return };
    tf.translation = ORIGIN + Vec3::new(ry.sin() * rx.cos() * dist, rx.sin() * dist, ry.cos() * rx.cos() * dist);
    tf.look_at(ORIGIN, Vec3::Y);

    let Some(at) = click else { return };
    let (Ok(ray), Some(inv)) = (camera.viewport_to_world(cam_gt, at), root_inv) else { return };
    let hit = pick_ray(&c, inv, ray.origin, ray.direction.as_vec3());
    let id = hit.and_then(|k| c.layout.as_ref().map(|l| l.parcels[k].id.clone()));
    select(&mut c, &mut mats, hit);
    host.0.crew_pick(id.as_deref());
}
