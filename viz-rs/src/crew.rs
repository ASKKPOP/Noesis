//! The Grid as the Grid Builder Crew built it (D-V3-46), drawn by Bevy (D-V3-45): the outside of
//! the station — spine and its sections, the hub with its gravity generator, spokes, the twisted
//! wings with one cell per parcel, each wing's hull modules (crew_forms). A port of the outside of the crew's
//! three.js viewer (`/grids/`, scene.js); rooms (interiors) stay in that viewer.
//!
//! Laid out by [`crate::crew_layout`] (the same code as the dashboard's crew-layout.ts). It lives in
//! the same app as the ring station and the district (winit allows one event loop per page): its
//! own camera on render layer 2, its own lights, its world far from the others. A click on a
//! parcel cell tells the page its id ([`crate::scene::Host::crew_pick`]).

use crate::crew_detail;
use crate::crew_forms;
use crate::geo;
use crate::crew_grids::{aim_after, grid_target, ray_sphere, resolve_click, Click, GridTarget};
use crate::crew_labels::{self, LabelBox};
use crate::crew_layout::{self, cell_surface, layout_crew, pick, pick_scene, plant_point, station_ray, wing_point, CellIn, CrewLayout, CrewModel, PickScene, V3};
use crate::scene::{basic, hex, lin, lines, points, Blend, Cmd, HostRes, Kit, MainCam, Spin};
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
pub const ORIGIN: Vec3 = Vec3::new(0.0, 60000.0, 0.0);
const LAYER: usize = 2;
const FOV_DEG: f32 = 42.0;
/// In Earth's shadow the sun's light on the station falls to this share, not to nothing: the station
/// must read clearly on the night side too (operator, 2026-11-28).
const NIGHT_FILL: f32 = 0.6;
/// The sun's light on the station, lux-like (Bevy's illuminance at this view's exposure).
const SUN_LIGHT: f32 = 3.4;
/// The fill light on the station's shadowed faces: about a third of the sun. Neutral since D-V3-58: it carries
/// no tint of its own, so plating shows its own colour on every face the sun does not reach.
const FILL_LIGHT: f32 = 0.5;
const FILL_COLOR: u32 = 0xd6d2ce;
/// The sun's glare: its width as a share of its distance, and its strength (the viewer's sprite was 0.2
/// and 1.0: too strong, operator 2026-11-28).
const GLARE_SIZE: f32 = 0.08;
const GLARE_STRENGTH: f32 = 0.4;
/// A name label's height on screen, px: the viewer's 12 px text (crew labels are drawn 26 px + 12).
const LABEL_PX: f32 = 17.5;
/// Earth's atmosphere for the limb glow (the viewer's 1.012 × Earth's radius).
const ATMO: f32 = 1.012;
/// Rings and segments of the limb glow.
const RIM_SEG: usize = 160;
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
    /// Name labels drawn.
    labels: usize,
    /// Seconds since the view opened (beacons blink).
    clock: f32,
    /// The camera (scene.js CAM): azimuth, elevation, distance, target (world).
    az: f32,
    el: f32,
    dist: f32,
    target: Vec3,
    /// A preset the camera is easing toward, and whether it follows a wing (`follow_wing`, its place in the model).
    goal: Option<(f32, f32, f32, Vec3)>,
    follow: bool,
    follow_wing: usize,
    preset: String,
    /// Seconds the view has run: time is real time (operator, 2026-11-28; the viewer's simT at 1×).
    sim: f32,
    /// Name labels shown at all (the page's Labels button).
    labels_on: bool,
    /// The sun's direction (world), for the limb glow's day side.
    sun: Vec3,
    turn: f32,
    drag: bool,
    /// Panning (right or middle button, or Shift with the left): the target follows the pointer.
    pan: bool,
    last: Vec2,
    down: Vec2,
    /// The Grid the camera went to last (P-CREWGRIDS-01): Genesis, or a forming Grid.
    aim: GridTarget,
    /// The forming Grids drawn (Moon, Mars), where a click finds them.
    forming: Vec<Forming>,
    /// Earth's material, its city lights (a sphere texture, unmasked) and when the night side was last baked (UTC ms).
    earth: Option<Handle<StandardMaterial>>,
    lights: Option<(u32, u32, Vec<u8>)>,
    baked_at: f64,
}

/// NASA's maps of Earth as the page sent them, laid onto the sphere: the day map, and the city lights.
/// Kept across rebuilds of the crew view (the page sends them once).
#[derive(Resource, Default)]
pub(crate) struct EarthPhotos {
    day: Option<(u32, u32, Vec<u8>)>,
    lights: Option<(u32, u32, Vec<u8>)>,
}

impl Default for Crew {
    fn default() -> Self {
        Crew { open: false, layout: None, picks: None, ready_in: 0, root: None, cells: Vec::new(), selected: None, detail_meshes: 0, labels: 0, clock: 0.0, az: 0.95, el: 0.32, dist: 900.0, target: ORIGIN, goal: None, follow: false, follow_wing: 0, preset: "overview".into(), sim: 0.0, labels_on: true, sun: Vec3::Y, turn: 0.0, drag: false, pan: false, last: Vec2::ZERO, down: Vec2::ZERO, aim: GridTarget::Genesis, forming: Vec::new(), earth: None, lights: None, baked_at: f64::NEG_INFINITY }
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
/// The crew view's sun (the one shadow-casting directional light).
#[derive(Component)]
struct CrewSun;
/// A forming Grid's signs (its name, "forming · awaiting charter"): shown with the name labels.
#[derive(Component)]
struct FormingSign;
/// A forming Grid as drawn: the sphere a click finds it in (world), and the camera's view of it.
#[derive(Clone, Copy, Debug)]
pub struct Forming {
    pub grid: GridTarget,
    pub centre: Vec3,
    pub radius: f32,
}
/// Earth (turns with the orbit) and its cloud layer (drifts on it).
#[derive(Component)]
struct EarthBody;
#[derive(Component)]
struct Clouds;
#[derive(Component)]
struct SunDisc;
/// The soft glare around the sun (a camera-facing sprite far behind the station: it never covers it).
#[derive(Component)]
struct SunGlare(f32);
/// Earth's limb glow: a thin blue rim just outside Earth's edge as seen from the camera, rebuilt each frame.
#[derive(Component)]
struct AtmoRim(Handle<Mesh>);
/// A name label (wing, spine section, hub) at an anchor that turns with the station; kept a fixed size on screen.
#[derive(Component)]
struct CrewLabel {
    anchor: Entity,
    aspect: f32,
    /// crew_labels rank: 0 the hub and wings, 1 spine sections.
    rank: u8,
    /// Its place in the list (ties in rank: the earlier wins).
    idx: usize,
}
/// An elevator car running up and down its spoke.
#[derive(Component)]
struct Car {
    from: Vec3,
    to: Vec3,
    ph: f32,
}
/// One of the small craft orbiting the station (not turning with it).
#[derive(Component)]
struct Craft {
    r: f32,
    x: f32,
    w: f32,
    ph: f32,
    dx: f32,
    i: f32,
}
/// The nav lights at the ends of the spine (blink in turn).
#[derive(Component)]
struct Nav(f32);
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
    let (o, d) = match cell.on {
        CellIn::Wing(w) => {
            let a = &l.wings[w];
            let side = wing_point(a, (cell.u0 + cell.u1) / 2.0, (cell.r_lo + cell.r_hi) / 2.0, a.w / 2.0);
            ([side[0] + 50.0, side[1], side[2]], [-1.0, 0.0, 0.0])
        }
        CellIn::Plant(m) => {
            // at the middle of the room's +across side of its module, from 50 m out
            let (pl, mid_r) = (l.plant.as_ref()?, (cell.r_lo + cell.r_hi) / 2.0);
            let a = pl.modules[m].angle;
            (plant_point(a, pl.xc, mid_r, pl.half_width + 50.0), [0.0, a.sin(), -a.cos()])
        }
    };
    pick(ps, o, d).map(|k| l.parcels[k].id.clone())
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
    app.init_resource::<CrewInbox>().init_resource::<Crew>().init_resource::<EarthPhotos>().add_systems(Startup, spawn_camera).add_systems(PostUpdate, (labels_follow, sky_follow).after(bevy::transform::TransformSystems::Propagate));
}

/// The crew systems, to run after the station's command drain.
pub(crate) fn systems() -> impl IntoScheduleConfigs<bevy::ecs::system::ScheduleSystem, ()> {
    (commands, frame, forming_signs).chain()
}

fn spawn_camera(mut cmd: Commands) {
    cmd.spawn((
        Camera3d::default(),
        Camera { is_active: false, order: 2, clear_color: ClearColorConfig::Custom(hex(0x000000)), ..default() },
        Projection::Perspective(PerspectiveProjection { fov: FOV_DEG.to_radians(), near: 0.5, far: 40000.0, ..default() }),
        // three's ACES filmic at exposure 1.05 (three scales by exposure / 0.6 before its ACES curve);
        // Bevy scales light by 1 / (1.2 · 2^ev100)
        Tonemapping::AcesFitted,
        Exposure { ev100: -(1.2f32 * 1.05 / 0.6).log2() },
        // the fill on faces the sun does not reach. The viewer's ambient + Earthshine (0x3a5a86 · 0.5 / π) left the
        // hull near black in Bevy, by day too; the station must always read clearly (operator, 2026-11-28)
        AmbientLight { color: hex(FILL_COLOR), brightness: FILL_LIGHT, affects_lightmapped_meshes: true },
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
/// No specular shine (operator, 2026-12-10: no sparkle as surfaces catch the light): every surface the crew view
/// builds is matte, so the sun lights it but never glints off it.
pub fn matte(m: &mut StandardMaterial) {
    m.metallic = 0.0;
    m.perceptual_roughness = 1.0;
    m.reflectance = 0.0;
    m.metallic_roughness_texture = None;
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

/// Triangles as a flat-shaded mesh with a colour and a uv per corner.
fn tri_mesh_uv(tris: &[[V3; 3]], colors: &[[f32; 4]], uv: &[[f32; 2]]) -> Mesh {
    let mut m = tri_mesh(tris, Some(colors));
    m.insert_attribute(Mesh::ATTRIBUTE_UV_0, uv.to_vec());
    m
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
/// The modules' own plating (scene.js `plateTexture`; operator 2026-12-08): white plates in slightly different
/// tones with dark seams and a service hatch on some, so a module's finish (its vertex colour) shows through as
/// plated hull, not flat paint.
fn plate_texture() -> Image {
    const N: usize = 256;
    const PW: usize = 32;
    const PH: usize = 64;
    let mut d = vec![255u8; N * N * 4];
    for y in 0..N {
        for x in 0..N {
            let o = (y * N + x) * 4;
            let v = hashi((x / PW) as i64, (y / PH) as i64, 31, 4);
            over(&mut d[o..o + 4], [0.0; 3], 0.22 * v);
            let (lx, ly) = (x % PW, y % PH);
            if v > 0.8 && (8..24).contains(&lx) && (20..44).contains(&ly) {
                over(&mut d[o..o + 4], [0.0; 3], 0.3);
            }
            if lx < 2 || ly < 2 {
                over(&mut d[o..o + 4], [0.0; 3], 0.45);
            }
        }
    }
    rgba_image(N as u32, N as u32, d, true)
}
/// Each wing's own hull skin (scene.js SKIN, builder EXTERIOR.md; operator 2026-12-08: no two wings in the same
/// paint), as (plating, second finish), in the image's tones (D-V3-58): A sunlit sand and umber, B sand-taupe and
/// rust, C weathered dark and oxide red, D taupe and sunlit sand, E charcoal and rust, F sand and charcoal.
const SKIN: [(&str, u32, u32); 6] = [("A", 0xc4beb1, 0x605f57), ("B", 0xa09a8e, 0x2e2f2b), ("C", 0x4a4a45, 0x34352f), ("D", 0x8a877c, 0xc9c3b6), ("E", 0x363732, 0x2e2f2b), ("F", 0xb0aa9d, 0x3d3e39)];
/// One deck plating tile (m): 8 plates of 3 m along and across (scene.js DECK_TILE).
const DECK_TILE: f64 = 24.0;

/// Deck plating for a wing's inner and outer faces (scene.js `deckTexture`): plates with seams, rivets, a
/// walkway stripe, recessed channels round each plate, and on some plates slat vents, a hex hardpoint or a
/// conduit channel. A skinned wing passes its second finish as `accent`: stronger plate tones, some plates in
/// that finish and a lane in it along the wing. One tile is DECK_TILE m square.
fn deck_texture(base: u32, seed: i64, accent: Option<u32>) -> Image {
    const N: usize = 512;
    const P: f64 = 64.0;
    let b = [((base >> 16) & 255) as u8, ((base >> 8) & 255) as u8, (base & 255) as u8];
    let mut d = vec![0u8; N * N * 4];
    for px in d.chunks_mut(4) {
        px.copy_from_slice(&[b[0], b[1], b[2], 255]);
    }
    // canvas fillRect: the pixels whose centres lie in [x, x + w) x [y, y + h)
    let fill = |d: &mut [u8], x: f64, y: f64, w: f64, h: f64, rgb: [f64; 3], a: f64| {
        let (x0, x1) = ((x - 0.5).ceil().max(0.0) as usize, ((x + w - 0.5).ceil().max(0.0) as usize).min(N));
        let (y0, y1) = ((y - 0.5).ceil().max(0.0) as usize, ((y + h - 0.5).ceil().max(0.0) as usize).min(N));
        for yy in y0..y1 {
            for xx in x0..x1 {
                let o = (yy * N + xx) * 4;
                over(&mut d[o..o + 4], rgb, a);
            }
        }
    };
    const W: [f64; 3] = [255.0; 3];
    const K: [f64; 3] = [0.0; 3];
    for i in 0..8 {
        for j in 0..8 {
            let v = hashi(i, j, seed, 9);
            let a = if accent.is_some() { 0.04 + 0.2 * (v - 0.5).abs() } else { 0.025 + 0.05 * (v - 0.5).abs() };
            fill(&mut d, i as f64 * P, j as f64 * P, P, P, if v > 0.5 { W } else { K }, a);
        }
    }
    if let Some(ac) = accent {
        let ac = [((ac >> 16) & 255) as f64, ((ac >> 8) & 255) as f64, (ac & 255) as f64];
        for i in 0..8 {
            for j in 0..8 {
                if hashi(i, j, seed, 17) < 0.14 {
                    fill(&mut d, i as f64 * P, j as f64 * P, P, P, ac, 0.6);
                }
            }
        }
        fill(&mut d, 0.0, 120.0, N as f64, 8.0, ac, 0.7);
    }
    for i in 0..=8 {
        let g = i as f64 * P;
        fill(&mut d, g - 1.0, 0.0, 2.0, N as f64, K, 0.42);
        fill(&mut d, 0.0, g - 1.0, N as f64, 2.0, K, 0.42);
    }
    for i in 0..8 {
        for j in 0..8 {
            for (dx, dy) in [(6.0, 6.0), (P - 6.0, 6.0), (6.0, P - 6.0), (P - 6.0, P - 6.0)] {
                fill(&mut d, i as f64 * P + dx - 1.5, j as f64 * P + dy - 1.5, 3.0, 3.0, K, 0.35); // rivets
            }
        }
    }
    fill(&mut d, 0.0, 250.0, N as f64, 12.0, W, 0.07); // walkway stripe
    for i in 0..8 {
        for j in 0..8 {
            let (v, x, y) = (hashi(i, j, seed, 13), i as f64 * P, j as f64 * P);
            // the recessed channel round the plate (a 3 px outline on the rectangle inset 7 px)
            fill(&mut d, x + 5.5, y + 5.5, P - 11.0, 3.0, K, 0.5);
            fill(&mut d, x + 5.5, y + P - 8.5, P - 11.0, 3.0, K, 0.5);
            fill(&mut d, x + 5.5, y + 8.5, 3.0, P - 17.0, K, 0.5);
            fill(&mut d, x + P - 8.5, y + 8.5, 3.0, P - 17.0, K, 0.5);
            if v < 0.22 {
                for q in 0..4 {
                    fill(&mut d, x + 14.0, y + 16.0 + q as f64 * 7.0, P * 0.45, 3.0, K, 0.55); // slat vent
                }
            } else if v < 0.36 {
                // hex hardpoint (radius 6, a vertex on each side along x)
                let (cx, cy, r) = (x + P - 9.0, y + P - 9.0, 6.0f64);
                for yy in (cy - r).floor() as usize..=(cy + r).ceil() as usize {
                    for xx in (cx - r).floor() as usize..=(cx + r).ceil() as usize {
                        let (dx, dy) = ((xx as f64 + 0.5 - cx).abs(), (yy as f64 + 0.5 - cy).abs());
                        if dy <= r * 3f64.sqrt() / 2.0 && 3f64.sqrt() * dx + dy <= r * 3f64.sqrt() && xx < N && yy < N {
                            let o = (yy * N + xx) * 4;
                            over(&mut d[o..o + 4], [20.0, 24.0, 30.0], 0.8);
                        }
                    }
                }
            } else if v < 0.5 {
                fill(&mut d, x + 7.0, y + P / 2.0 - 2.0, P - 14.0, 4.0, K, 0.45); // conduit channel
            }
        }
    }
    rgba_image(N as u32, N as u32, d, true)
}

/// The armour seam tiles of the crust (scene.js CRUST_FS_COLOR in metres): white, darkened on the seams, so the
/// block's tone (its vertex colour) shows through. Side: SIDE_TILE m; top: a TOP_TILE m grid.
fn seam_texture(side: bool) -> Image {
    const PX_M: f64 = 64.0;
    let (tw, th) = if side { (crew_forms::SIDE_TILE[0], crew_forms::SIDE_TILE[1]) } else { (crew_forms::TOP_TILE, crew_forms::TOP_TILE) };
    let (w, h) = ((tw * PX_M).round() as u32, (th * PX_M).round() as u32);
    let mut d = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            let (a, b) = ((x as f64 + 0.5) / w as f64 * tw, (y as f64 + 0.5) / h as f64 * th);
            let dark = if side { crew_forms::side_seam(a, b) } else { crew_forms::top_seam(a, b) };
            let c = Color::linear_rgb((1.0 - dark) as f32, (1.0 - dark) as f32, (1.0 - dark) as f32).to_srgba();
            let g = (c.red * 255.0).round() as u8;
            d.extend_from_slice(&[g, g, g, 255]);
        }
    }
    rgba_image(w, h, d, true)
}

/// A wing's long side, one band per deck (scene.js `windowTexture` since D-V3-50: no windows): armour panels
/// with seams, a conduit tray along each deck, and where a parcel is built a cool work-light strip and a pair of
/// cyan status pips; a red marker pip at each parcel wall. Nothing here is glass. Row 0 is the floor side
/// (deck 1), as the side strips' UVs expect; `n_at[d]` is deck d+1's parcel count (each deck cut to its plan).
fn side_texture(n_at: &[u32], lit: &std::collections::HashSet<(u32, u32)>) -> Image {
    let decks = n_at.len().max(1) as u32;
    let (w, h) = (2048u32, 32 * decks);
    let row_h = h as f64 / decks as f64;
    let mut d = vec![0u8; (w * h * 4) as usize];
    for px in d.chunks_mut(4) {
        px.copy_from_slice(&[0x54, 0x53, 0x4c, 255]);
    }
    let rect = |d: &mut Vec<u8>, x0: f64, y0: f64, rw: f64, rh: f64, rgb: [f64; 3], al: f64| {
        for y in (y0.floor().max(0.0) as u32)..((y0 + rh).ceil().min(h as f64) as u32) {
            for x in (x0.floor().max(0.0) as u32)..((x0 + rw).ceil().min(w as f64) as u32) {
                let o = ((y * w + x) * 4) as usize;
                over(&mut d[o..o + 4], rgb, al);
            }
        }
    };
    for i in (0..w).step_by(24) {
        rect(&mut d, i as f64, 0.0, 24.0, h as f64, [0.0; 3], 0.05 + 0.08 * hashi(i as i64, 1, 2, 3));
        rect(&mut d, i as f64, 0.0, 1.0, h as f64, [0.0; 3], 0.25);
    }
    for (dk, &n) in n_at.iter().enumerate() {
        let n = n.max(1);
        let (per, y) = (w as f64 / n as f64, dk as f64 * row_h);
        for p in 0..n {
            let x = p as f64 * per;
            rect(&mut d, x, y + row_h * 0.58, per, row_h * 0.12, [20.0, 24.0, 30.0], 0.9); // the deck's conduit tray
            if lit.contains(&(p + 1, dk as u32 + 1)) {
                rect(&mut d, x + 6.0, y + row_h * 0.2, per - 12.0, 2.0, [225.0, 238.0, 255.0], 0.85); // work-light strip
                for dx in [-6.0, 2.0] {
                    rect(&mut d, x + per * 0.5 + dx, y + row_h * 0.36, 4.0, 4.0, [95.0, 212.0, 230.0], 0.95); // status pips
                }
            }
            rect(&mut d, x, y, 2.0, row_h, [0.0; 3], 0.6); // parcel wall
            rect(&mut d, x + 3.0, y + 2.0, 3.0, 3.0, [255.0, 64.0, 64.0], 0.8); // marker pip
        }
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
/// Earth's fixed turn (world): its pole on +z, 0° N 98° W straight beneath Genesis (+y). Genesis is
/// geostationary, so Earth never turns under it (operator 2026-11-30).
fn earth_rot() -> Quat {
    Quat::from_rotation_z(geo::earth_turn(geo::GEO_LON_DEG) as f32)
}
/// The sun's direction (world) at a UTC time: where it really stands over Earth.
fn sun_world(utc_ms: f64) -> Vec3 {
    let s = geo::sun_local(utc_ms);
    earth_rot() * Vec3::new(s[0] as f32, s[1] as f32, s[2] as f32)
}
/// The sun in Earth's own frame (for the night side).
fn sun_earth(utc_ms: f64) -> [f64; 3] {
    geo::sun_local(utc_ms)
}
/// The viewer's clock, UTC ms since 1970.
#[cfg(target_arch = "wasm32")]
fn now_ms() -> f64 {
    js_sys::Date::now()
}
#[cfg(not(target_arch = "wasm32"))]
fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}
/// The day map NASA's photo is laid onto, and the city lights (smaller: baked again every minute).
const DAY_TEX: (u32, u32) = (2048, 1024);
const NIGHT_TEX: (u32, u32) = (1024, 512);
/// How often the night side is baked again (the sun moves a quarter of a degree a minute).
const REBAKE_MS: f64 = 60_000.0;
/// The point of Bevy's UV sphere (pole on +z) at texture (u, v), in the sphere's own frame.
fn uv_point(u: f64, v: f64) -> [f64; 3] {
    let (lat, lon) = (std::f64::consts::PI * (0.5 - v), 2.0 * std::f64::consts::PI * u);
    [lat.cos() * lon.cos(), lat.cos() * lon.sin(), lat.sin()]
}
/// scene.js earthColor at three's sphere point; also its land value and dryness (for city lights).
fn earth_color(x: f64, y: f64, z: f64, lat: f64) -> ([f64; 3], f64, bool) {
    let n = fbm(x * 2.1 + 5.0, y * 2.1, z * 2.1, 7, 5);
    if lat.abs() > 1.22 - 0.08 * fbm(x * 6.0, y * 6.0, z * 6.0, 3, 2) {
        return ([232.0, 238.0, 244.0], 0.0, false);
    }
    if n > 0.53 {
        let m = fbm(x * 9.0, y * 9.0, z * 9.0, 11, 3);
        let dry = lat.abs() < 0.5 && m > 0.5;
        return (if dry { [168.0 + 30.0 * m, 140.0 + 20.0 * m, 96.0] } else { [52.0 + 50.0 * m, 88.0 + 40.0 * m, 46.0 + 20.0 * m] }, n, dry);
    }
    let deep = ((0.53 - n) * 5.0).min(1.0);
    ([10.0 + 20.0 * (1.0 - deep), 42.0 + 40.0 * (1.0 - deep), 92.0 + 50.0 * (1.0 - deep)], n, false)
}
/// scene.js cityLight: towns are single bright texels on land near coasts.
fn city_light(x: f64, y: f64, z: f64, lat: f64, n: f64, dry: bool, ix: i64, iy: i64) -> f64 {
    if n <= 0.53 {
        return 0.0;
    }
    let coast = 1.0 - ((n - 0.53) / 0.12).min(1.0);
    let region = vnoise(x * 22.0, y * 22.0, z * 22.0, 77) * 0.65 + vnoise(x * 70.0, y * 70.0, z * 70.0, 78) * 0.35;
    let dens = (region - 0.5).max(0.0) * 2.4 * (0.25 + 0.75 * coast) * if dry { 0.3 } else { 1.0 } * if lat.abs() > 1.0 { 0.2 } else { 1.0 };
    if dens <= 0.0 {
        return 0.0;
    }
    if hashi(ix, iy, 3, 99) < dens * 0.7 { 0.65 + 0.35 * hashi(ix, iy, 4, 99) } else { (dens * 0.7).min(0.32) }
}
/// The procedural Earth (scene.js earthColor, cityLight) shown until NASA's maps arrive: day colours and
/// city lights (unmasked: the night side is baked from the real sun, geo::bake_night). Texels are computed at
/// the point of Bevy's sphere they land on, expressed in three's sphere frame.
fn earth_textures(w: u32, h: u32) -> (Vec<u8>, Vec<u8>) {
    let (mut day, mut night) = (vec![0u8; (w * h * 4) as usize], vec![0u8; (w * h * 4) as usize]);
    for yy in 0..h {
        for xx in 0..w {
            let q = uv_point((xx as f64 + 0.5) / w as f64, (yy as f64 + 0.5) / h as f64);
            // three evaluates earthColor(cos φ sin θ, cos θ, sin φ sin θ) at its local point (−cos φ sin θ, cos θ, sin φ sin θ)
            let (x, y, z) = (-q[0], q[1], q[2]);
            let lat = y.clamp(-1.0, 1.0).asin();
            let (col, n, dry) = earth_color(x, y, z, lat);
            let o = ((yy * w + xx) * 4) as usize;
            day[o..o + 4].copy_from_slice(&[col[0] as u8, col[1] as u8, col[2] as u8, 255]);
            let l = city_light(x, y, z, lat, n, dry, xx as i64, yy as i64) * 255.0;
            night[o..o + 4].copy_from_slice(&[l as u8, (l * 0.78) as u8, (l * 0.45) as u8, 255]);
        }
    }
    (day, night)
}
/// scene.js cloudTexture: white with fbm cover.
fn cloud_texture(w: u32, h: u32) -> Image {
    let mut d = vec![0u8; (w * h * 4) as usize];
    for yy in 0..h {
        for xx in 0..w {
            let q = uv_point((xx as f64 + 0.5) / w as f64, (yy as f64 + 0.5) / h as f64);
            let (x, y, z) = (-q[0], q[1], q[2]);
            let n = fbm(x * 3.6, y * 3.6, z * 3.6, 41, 5);
            let a = ((n - 0.56) * 2.6).max(0.0);
            let o = ((yy * w + xx) * 4) as usize;
            d[o..o + 4].copy_from_slice(&[255, 255, 255, (a * 255.0).min(200.0) as u8]);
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
        F::Foil => StandardMaterial { base_color: hex(0x3a3a37), ..lit(1.0, 0.32) },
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
    // the primitive's own uv, repeated per instance (a textured finish reads it; the others ignore it)
    let uv: Option<Vec<[f32; 2]>> = match prim.attribute(Mesh::ATTRIBUTE_UV_0) {
        Some(bevy::mesh::VertexAttributeValues::Float32x2(u)) if u.len() == pos.len() => Some(u.clone()),
        _ => None,
    };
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
    let mut out = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
        .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, p_out)
        .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, n_out)
        .with_inserted_attribute(Mesh::ATTRIBUTE_COLOR, c_out)
        .with_inserted_indices(Indices::U32(i_out));
    if let Some(uv) = uv {
        out.insert_attribute(Mesh::ATTRIBUTE_UV_0, uv.repeat(list.len()));
    }
    out
}

// ── building the station ───────────────────────────────────────────────────────

/// Earth's radius and the station's height above it (the crew viewer's real scale).
const RE: f32 = 6_371_000.0;
/// Genesis's height above the equator: geostationary (operator 2026-11-30).
const ALT: f32 = geo::GEO_ALT_M as f32;

fn build(k: &mut Kit, host: &dyn crate::scene::Host, c: &mut Crew, l: &CrewLayout, earth: Option<Handle<StandardMaterial>>, photos: &EarthPhotos) {
    let root = k.cmd.spawn((Transform::from_translation(ORIGIN), Visibility::default(), RenderLayers::layer(LAYER), CrewTag, CrewRoot)).id();
    c.root = Some(root);
    let station = k.group(Some(root), Transform::from_xyz(-l.xm as f32, 0.0, 0.0));
    let rs = l.rs;
    let hull_tex = k.images.add(panel_texture(0xaaa497, 1));
    let hull_mat = k.mats.add(StandardMaterial { base_color: hex(0xb0aa9d), base_color_texture: Some(hull_tex.clone()), metallic: 0.55, perceptual_roughness: 0.42, cull_mode: None, double_sided: true, ..default() });
    let hull = || mat(0xb0aa9d, 0.55, 0.42);
    let hull_dark = || mat(0x605f57, 0.6, 0.5);
    let truss = || mat(0x7a776d, 0.7, 0.38);
    let foil = || mat(0x3a3a37, 1.0, 0.32);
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
    let now = now_ms();
    let sun = sun_world(now);
    // the one directional light WebGL2 draws, and the one that casts shadows (one cascade over the station)
    let shadow = bevy::light::CascadeShadowConfigBuilder { num_cascades: 1, minimum_distance: 1.0, maximum_distance: (l.ext * 12.0) as f32, first_cascade_far_bound: (l.ext * 12.0) as f32, overlap_proportion: 0.2 }.build();
    k.cmd.spawn((DirectionalLight { color: hex(0xfff4e6), illuminance: SUN_LIGHT, shadow_maps_enabled: true, shadow_depth_bias: 0.04, shadow_normal_bias: 1.2, ..default() }, shadow, Transform::from_translation(ORIGIN + sun).looking_at(ORIGIN, Vec3::Y), RenderLayers::layer(LAYER), CrewTag, CrewSun));
    // (three's HemisphereLight — blue Earthshine — is folded into the camera's ambient: WebGL2 allows one directional light)
    let sun_disc = k.mesh(None, Sphere::new(far * 0.012).mesh().uv(16, 10), basic(0xfffaeb, 1.0, Blend::Normal, None), Transform::from_translation(ORIGIN + sun * far * 0.9));
    k.cmd.entity(sun_disc).insert((CrewTag, SunDisc, bevy::light::NotShadowCaster, bevy::light::NotShadowReceiver));
    k.cmd.entity(sky).insert((bevy::light::NotShadowCaster, bevy::light::NotShadowReceiver));
    let earth_at = ORIGIN - Vec3::Y * (RE + ALT);
    // NASA's Earth (Blue Marble by day, city lights by night) once the page has sent it; until then the
    // crew viewer's procedural Earth. The night side is baked from the real sun (and again every minute).
    let _ = earth;
    let ((dw, dh, day), lights) = match (&photos.day, &photos.lights) {
        (Some(d), Some(n)) => (d.clone(), n.clone()),
        (Some(d), None) => {
            let (_, n) = earth_textures(NIGHT_TEX.0, NIGHT_TEX.1);
            (d.clone(), (NIGHT_TEX.0, NIGHT_TEX.1, n))
        }
        _ => {
            let (d, n) = earth_textures(1536, 768);
            ((1536, 768, d), photos.lights.clone().unwrap_or((1536, 768, n)))
        }
    };
    let night = geo::bake_night(&lights.2, lights.0, lights.1, sun_earth(now));
    let et = k.images.add(rgba_image(dw, dh, day, false));
    let nt = k.images.add(rgba_image(lights.0, lights.1, night, false));
    let earth_mat = k.mats.add(StandardMaterial { base_color: Color::WHITE, base_color_texture: Some(et), emissive: LinearRgba::rgb(2.2, 2.2, 2.2), emissive_texture: Some(nt), perceptual_roughness: 0.92, ..default() });
    (c.earth, c.lights, c.baked_at) = (Some(earth_mat.clone()), Some(lights), now);
    let em = k.meshes.add(Sphere::new(RE).mesh().uv(160, 80));
    k.cmd.spawn((Mesh3d(em), MeshMaterial3d(earth_mat), Transform::from_translation(earth_at).with_rotation(earth_rot()), RenderLayers::layer(LAYER), CrewTag, EarthBody, bevy::light::NotShadowCaster, bevy::light::NotShadowReceiver));
    let ct = k.images.add(cloud_texture(1024, 512));
    let cloud_mat = k.mats.add(StandardMaterial { base_color: Color::WHITE, base_color_texture: Some(ct), perceptual_roughness: 1.0, alpha_mode: AlphaMode::Blend, ..default() });
    let cm = k.meshes.add(Sphere::new(RE * 1.0018).mesh().uv(160, 80));
    k.cmd.spawn((Mesh3d(cm), MeshMaterial3d(cloud_mat), Transform::from_translation(earth_at).with_rotation(earth_rot()), RenderLayers::layer(LAYER), CrewTag, Clouds, bevy::light::NotShadowCaster, bevy::light::NotShadowReceiver));
    // the limb glow (scene.js atmo): placed each frame where Earth's edge is, seen from the camera
    let rim = k.meshes.add(rim_mesh(Vec3::ZERO, Vec3::Y, 0.0, 1.0, Vec3::ZERO, Vec3::Y));
    let rim_mat = k.mats.add(StandardMaterial { base_color: Color::WHITE, unlit: true, alpha_mode: AlphaMode::Add, cull_mode: None, ..default() });
    k.cmd.spawn((Mesh3d(rim.clone()), MeshMaterial3d(rim_mat), Transform::default(), RenderLayers::layer(LAYER), CrewTag, AtmoRim(rim), bevy::camera::visibility::NoFrustumCulling, bevy::light::NotShadowCaster, bevy::light::NotShadowReceiver));
    // the sun's glare (scene.js sunSprite): additive, far behind the station, so the station is drawn over it
    let glare_tex = k.images.add(glare_image(128));
    let glare_mat = k.mats.add(StandardMaterial { base_color: Color::srgb(1.0, 0.94, 0.82).with_alpha(GLARE_STRENGTH), base_color_texture: Some(glare_tex), unlit: true, alpha_mode: AlphaMode::Add, cull_mode: None, ..default() });
    let glare_quad = k.meshes.add(Rectangle::new(1.0, 1.0));
    k.cmd.spawn((Mesh3d(glare_quad), MeshMaterial3d(glare_mat), Transform::from_translation(ORIGIN + sun * far * 0.9).with_scale(Vec3::splat(far * 0.9 * GLARE_SIZE)), RenderLayers::layer(LAYER), CrewTag, SunGlare(far * 0.9), bevy::light::NotShadowCaster, bevy::light::NotShadowReceiver));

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
                    k.mesh(Some(station), Cuboid::new((len * 0.6).max(0.1) as f32, 0.6, (46.0 * rs) as f32).mesh().build(), mat(0xc9c3b6, 0.05, 0.75), Transform::from_translation(at).with_rotation(rot));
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
                ring_x(k, station, xm, 48.0 * rs, 9.0 * rs, hull()); // the tube holds the Civic Center (builder: model/src/hall.ts)
                for q in 0..4 {
                    let a = q as f32 * PI / 2.0;
                    let dir = Vec3::new(0.0, a.cos(), a.sin());
                    let base = Vec3::new(xm as f32, 0.0, 0.0);
                    rod(k, station, base + dir * (6.0 * rs) as f32, base + dir * (40.0 * rs) as f32, 1.5, truss(), 8);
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

    // the plant modules (crew plan C, scene.js): a panelled box beside the spine each, dark bands around
    // it, and the links from the spine to its inner face
    if let Some(pl) = &l.plant {
        for m in &pl.modules {
            let [e1, e2, e3] = m.basis;
            let rot = Quat::from_mat3(&Mat3::from_cols(v(e1), v(e2), v(e3)));
            let (len, th, w) = (m.size[0] as f32, m.size[1] as f32, m.size[2] as f32);
            let mh = k.meshes.add(Cuboid::new(len, th, w).mesh().build());
            let e = k.cmd.spawn((Mesh3d(mh), MeshMaterial3d(hull_mat.clone()), Transform::from_translation(v(m.center)).with_rotation(rot), RenderLayers::layer(LAYER))).id();
            k.cmd.entity(station).add_child(e);
            for &bx in &pl.bands {
                let at = plant_point(m.angle, bx, (pl.r_in + pl.r_out) / 2.0, 0.0);
                k.mesh(Some(station), Cuboid::new(1.2, th + 0.8, w + 0.8).mesh().build(), hull_dark(), Transform::from_translation(v(at)).with_rotation(rot));
            }
        }
        for lk in &pl.links {
            rod(k, station, v(lk.p0), v(lk.p1), (lk.width / 2.0) as f32, truss(), 8);
        }
    }

    // hub, the gravity generator ring, the hub's stiffening rings, nav lights at the ends
    cyl_x(k, station, l.hub.x0, l.hub.x1, l.hub.r, hull(), 64);
    ring_x(k, station, l.hub.gen_x, l.hub.gen_r, 2.4 * rs, glow(0xb48cff, 1.4));
    for q in 0..=3 {
        ring_x(k, station, l.hub.x0 + (l.hub.x1 - l.hub.x0) * (0.03 + 0.94 * q as f64 / 3.0), l.hub.r * 1.05, 1.6 * rs, hull_dark());
    }
    for (i, (x, col)) in [(l.x0 - 4.0, 0xff3030), (l.x1 + 4.0, 0x30ff60)].into_iter().enumerate() {
        let e = k.mesh(Some(station), Sphere::new(1.8).mesh().uv(12, 8), basic(col, 1.0, Blend::Normal, None), Transform::from_xyz(x as f32, 0.0, 0.0));
        k.cmd.entity(e).insert(Nav(i as f32));
    }

    // wings: inner and outer faces in each wing's hull skin, plated in metres; armour-banded long sides, foil end
    // caps, ribs at the parcel walls. No round rail along the long corners (operator 2026-12-09: no cylindrical
    // shape): the hull blocks below clad the shell and meet there.
    for (wi, a) in l.wings.iter().enumerate() {
        let n = crew_layout::SHELL_SEG;
        let ring = |c: usize| -> Vec<Vec3> { a.shell.iter().map(|r| v(r[c])).collect() };
        // scene.js wingDeck: a skinned wing gets its own plating; a wing not listed keeps the shared deck plating
        let skin = SKIN.iter().find(|(id, _, _)| *id == a.id).map(|(_, c, ac)| (*c, *ac));
        for (inner, r, c0, c1) in [(true, a.r_in, 0, 1), (false, a.r_out, 3, 2)] {
            let (tex, color, metal, rough) = match skin {
                Some((base, ac)) => (deck_texture(base, if inner { 21 } else { 22 }, Some(ac)), Color::WHITE, 0.5, 0.45),
                None if inner => (deck_texture(0xaaa497, 11, None), hex(0xb0aa9d), 0.55, 0.42),
                None => (deck_texture(0x827f74, 12, None), hex(0x8a877c), 0.6, 0.5),
            };
            let m = k.mats.add(StandardMaterial { base_color: color, base_color_texture: Some(k.images.add(tex)), metallic: metal, perceptual_roughness: rough, cull_mode: None, double_sided: true, ..default() });
            let along = move |i: usize| (i as f64 / n as f64 * r * a.span / DECK_TILE) as f32;
            let across = (a.w / DECK_TILE) as f32;
            put(k, strip_uv(&ring(c0), &ring(c1), move |i| [along(i), 0.0], move |i| [along(i), across]), &m);
        }
        // the long sides: the armour band of the crew viewer's design, no windows (D-V3-50; operator, 2026-12-07:
        // "remove the box crust and window texture too", "just follow our design")
        let mine = || l.parcels.iter().filter(move |p| p.on == CellIn::Wing(wi));
        let n_at: Vec<u32> = (1..=a.decks).map(|dk| mine().filter(|p| p.deck == dk).map(|p| p.section).max().unwrap_or(a.n)).collect();
        let lit: std::collections::HashSet<(u32, u32)> = mine().filter(|p| p.built).map(|p| (p.section, p.deck)).collect();
        let st = k.images.add(side_texture(&n_at, &lit));
        let side_mat = k.mats.add(StandardMaterial { base_color: Color::WHITE, base_color_texture: Some(st.clone()), emissive: LinearRgba::rgb(1.25, 1.25, 1.25), emissive_texture: Some(st), metallic: 0.4, perceptual_roughness: 0.5, cull_mode: None, double_sided: true, ..default() });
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

    // parcels: one cell each, drawn only while picked
    c.cells.clear();
    for p in &l.parcels {
        let m = StandardMaterial { base_color: Color::srgba(0.56, 0.9, 0.95, 0.0), emissive: LinearRgba::BLACK, unlit: true, alpha_mode: AlphaMode::Blend, cull_mode: None, double_sided: true, ..default() };
        let mh = k.mats.add(m);
        let mesh = k.meshes.add(tri_mesh(&cell_surface(l, p), None));
        let e = k.cmd.spawn((Mesh3d(mesh), MeshMaterial3d(mh.clone()), Transform::default(), RenderLayers::layer(LAYER))).id();
        k.cmd.entity(station).add_child(e);
        c.cells.push(Cell { mat: mh, glow: LinearRgba::BLACK });
    }

    // spokes: shafts with stiffening rings, docking collars at both ends and two utility rails; a trim lip at
    // each end of every ring and collar (scene.js COLLAR_LIPS)
    let mut lips: Vec<(Vec3, Vec3, f32)> = Vec::new();
    let spoke_mat = k.mats.add(StandardMaterial { base_color: hex(0xb0aa9d), base_color_texture: Some(hull_tex), metallic: 0.55, perceptual_roughness: 0.42, ..default() });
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
            lips.extend([(p0 + d * (t - 1.1), d, r + 0.9), (p0 + d * (t + 1.1), d, r + 0.9)]);
            t += step;
        }
        if cl > 0.0 {
            let rc = (s.width * 0.8) as f32;
            rod(k, station, p0, p0 + d * (cl / 2.0), rc, foil(), 24);
            rod(k, station, p1 - d * (cl / 2.0), p1, rc, foil(), 24);
            lips.extend([(p0, d, rc), (p0 + d * (cl / 2.0), d, rc), (p1 - d * (cl / 2.0), d, rc), (p1, d, rc)]);
        }
        if s.elevator {
            // a lit car running the shaft (scene.js CARS)
            let m = k.meshes.add(Cylinder::new(r + 0.12, (len / 4.0).min(6.0)).mesh().resolution(24).build());
            let car_mat = k.mats.add(StandardMaterial { base_color: hex(0x333333), emissive: lin(0xffc070, 2.5), ..default() });
            let inset = (len / 4.0).min(12.0);
            let e = k.cmd.spawn((Mesh3d(m), MeshMaterial3d(car_mat), Transform::from_translation(p0).with_rotation(Quat::from_rotation_arc(Vec3::Y, d)), RenderLayers::layer(LAYER), Car { from: p0 + d * inset, to: p1 - d * inset, ph: (crew_layout::hash(s.index as i64, 1, 1, 2) * 6.0) as f32 })).id();
            k.cmd.entity(station).add_child(e);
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

    if !lips.is_empty() {
        let tc = Color::srgb_u8(0xa5, 0x9f, 0x93).to_linear();
        let list: Vec<crew_detail::DetailInstance> = lips
            .iter()
            .map(|&(p, d, r)| {
                let e1 = d.any_orthonormal_vector();
                let e3 = e1.cross(d);
                let s = (r + 0.1) as f64;
                let col = |e: Vec3| [e.x as f64 * s, e.y as f64 * s, e.z as f64 * s, 0.0];
                let (a, b, c) = (col(e1), col(d), col(e3));
                crew_detail::DetailInstance { prim: crew_detail::Prim::Box, fin: crew_detail::Finish::Plate, m: [a[0], a[1], a[2], 0.0, b[0], b[1], b[2], 0.0, c[0], c[1], c[2], 0.0, p.x as f64, p.y as f64, p.z as f64, 1.0], color: [tc.red as f64, tc.green as f64, tc.blue as f64] }
            })
            .collect();
        let unit = TorusMeshBuilder { torus: Torus::new(0.92, 1.08), minor_resolution: 10, major_resolution: 48, angle_range: 0.0..=(2.0 * PI) }.build();
        let refs: Vec<&crew_detail::DetailInstance> = list.iter().collect();
        k.mesh(Some(station), merged(&unit, &refs), StandardMaterial { base_color: Color::WHITE, metallic: 0.7, perceptual_roughness: 0.3, ..default() }, Transform::default());
    }

    // the wings' hull modules (the crew viewer's design, D-V3-50; operator, 2026-12-07: "remove the box crust and
    // window texture too", "just follow our design"): every exterior block on a dark standoff mount narrower than
    // itself, and in it one of its wing's module forms (crew_forms); a block of a wing with no form is a
    // chamfered armour body. No plain boxes, no roof lights.
    {
        // the crust (mounts and armour bodies), split by the seam tile its faces read: (triangles, colours, uvs)
        type Faces = (Vec<[V3; 3]>, Vec<[f32; 4]>, Vec<[f32; 2]>);
        let (mut sides, mut tops): (Faces, Faces) = Default::default();
        let mut crust = |centre: V3, basis: [V3; 3], size: V3, rad: f64, seed: f64, col: [f32; 4]| {
            let mut tris = Vec::new();
            crew_forms::chamfer_box_tris(centre, basis, size, rad, &mut tris);
            for t in tris {
                let loc = t.map(|p| {
                    let d = [p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]];
                    basis.map(|e| e[0] * d[0] + e[1] * d[1] + e[2] * d[2])
                });
                let (u, w) = ([0, 1, 2].map(|q| loc[1][q] - loc[0][q]), [0, 1, 2].map(|q| loc[2][q] - loc[0][q]));
                let nm = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
                let len = (nm[0] * nm[0] + nm[1] * nm[1] + nm[2] * nm[2]).sqrt();
                if len < 1e-12 {
                    continue;
                }
                let nm = nm.map(|x| x / len);
                let side = crew_forms::facade_uv(loc[0], nm, size, seed).0;
                let f = if side { &mut sides } else { &mut tops };
                f.0.push(t);
                for p in loc {
                    let uv = crew_forms::facade_uv(p, nm, size, seed).1;
                    f.1.push(col);
                    f.2.push([uv[0] as f32, uv[1] as f32]);
                }
            }
        };
        let mut forms: Vec<((crew_forms::FormPrim, bool), crew_detail::DetailInstance)> = Vec::new();
        let lin = |c: V3| -> [f32; 4] {
            let x = Color::srgb(c[0] as f32, c[1] as f32, c[2] as f32).to_linear();
            [x.red, x.green, x.blue, 1.0]
        };
        for (i, b) in l.blocks.iter().enumerate() {
            let a = &l.wings[b.wing];
            let code = a.id.encode_utf16().next().unwrap_or(0) as i64;
            let hh = |k: i64| hashi(i as i64, code, 5, k);
            let [t, nrm, c] = b.basis;
            let [bl, bh, bw] = b.size;
            let foot = [0, 1, 2].map(|q| b.pos[q] - nrm[q] * bh / 2.0);
            let at = |hgt: f64| [0, 1, 2].map(|q| foot[q] + nrm[q] * hgt);
            let seed = (hh(38) * 997.0).floor();
            crust(at(crew_forms::SKIRT_H / 2.0), b.basis, [(bl - 1.2).max(0.6), crew_forms::SKIRT_H, (bw - 1.2).max(0.6)], 0.15, seed, lin(crew_forms::MOUNT));
            let form = crew_forms::block_form(&a.id, bl, bw, bh, &hh);
            let mut parts: Vec<(crew_forms::FormPart, f64)> = Vec::new();
            if form.is_empty() {
                let hb = bh - crew_forms::SKIRT_H;
                crust(at(crew_forms::SKIRT_H + hb / 2.0), b.basis, [bl, hb, bw], 0.5, seed, lin(crew_forms::armour_tone(&hh)));
                // what glows on the armour: vent grilles lit by the block's work, the edge strip under the top cut
                parts.extend(crew_forms::facade_parts(bl, hb, bw, 0.5, b.lit).into_iter().map(|p| (p, crew_forms::SKIRT_H)));
            }
            parts.extend(form.into_iter().map(|p| (p, 0.0)));
            for (pt, y0) in parts {
                let p = [0, 1, 2].map(|q| foot[q] + t[q] * pt.c[0] + nrm[q] * (pt.c[1] + y0) + c[q] * pt.c[2]);
                // the unit box -> the block frame
                let (e1, e2, e3, s) = (t, nrm, c, pt.s);
                let m: crew_detail::M4 = [
                    e1[0] * s[0], e1[1] * s[0], e1[2] * s[0], 0.0,
                    e2[0] * s[1], e2[1] * s[1], e2[2] * s[1], 0.0,
                    e3[0] * s[2], e3[1] * s[2], e3[2] * s[2], 0.0,
                    p[0], p[1], p[2], 1.0,
                ];
                let col = lin(pt.col);
                forms.push(((pt.prim, pt.glow), crew_detail::DetailInstance { prim: crew_detail::Prim::Box, fin: crew_detail::Finish::Plate, m, color: [col[0] as f64, col[1] as f64, col[2] as f64] }));
            }
        }
        // the wings' hull blocks (scene.js HULL; operator 2026-12-09, "also this part" of the wing's own shell): the
        // two faces and the two long sides of every wing are clad in blocks that share their walls
        // (crew_forms::hull_cells). A cell's box is sheared to the wing's own lines (along the helix, across the
        // spine), so neighbours meet wall to wall. On a side, a built parcel shows a work light through the blocks.
        for (wi, a) in l.wings.iter().enumerate() {
            let (base, second) = SKIN.iter().find(|(id, _, _)| *id == a.id).map(|(_, c, s)| (*c, *s)).unwrap_or((0xaaa497, 0x827f74));
            let to_lin = |c: Color| -> [f64; 3] {
                let x = c.to_linear();
                [x.red as f64, x.green as f64, x.blue as f64]
            };
            let b = to_lin(hex(base));
            let tones = [b, b.map(|x| x * 0.78), b.map(|x| (x * 1.15).min(1.0)), to_lin(hex(second)), to_lin(Color::srgb(0.12, 0.11, 0.1))];
            let light = to_lin(Color::srgb(0.88, 0.93, 1.0));
            let code = a.id.encode_utf16().next().unwrap_or(0) as i64;
            let mut put_box = |c0: V3, c1: V3, c2: V3, p: V3, color: [f64; 3], glow: bool| {
                // keep the box right-handed, so its faces point out
                let det = c0[0] * (c1[1] * c2[2] - c1[2] * c2[1]) - c0[1] * (c1[0] * c2[2] - c1[2] * c2[0]) + c0[2] * (c1[0] * c2[1] - c1[1] * c2[0]);
                let c2 = if det < 0.0 { c2.map(|x| -x) } else { c2 };
                let m: crew_detail::M4 = [c0[0], c0[1], c0[2], 0.0, c1[0], c1[1], c1[2], 0.0, c2[0], c2[1], c2[2], 0.0, p[0], p[1], p[2], 1.0];
                forms.push(((crew_forms::FormPrim::Box, glow), crew_detail::DetailInstance { prim: crew_detail::Prim::Box, fin: crew_detail::Finish::Plate, m, color }));
            };
            let mid = |p: V3, q: V3, off: V3| -> V3 { [0, 1, 2].map(|i| (p[i] + q[i]) / 2.0 + off[i] / 2.0) };
            // a face: s along its arc at radius r, d across from x − W/2; the blocks stand along sg × the radius
            for (r, sg, salt) in [(a.r_in, -1.0, 1i64), (a.r_out, 1.0, 2)] {
                let s_len = r * a.span;
                for c in crew_forms::hull_cells(s_len, a.w, &|key| hashi(salt, code, 7, key), crew_forms::FACE_TALL) {
                    let (u0, u1) = (-1.0 + 2.0 * c.s0 / s_len, -1.0 + 2.0 * c.s1 / s_len);
                    let dm = (c.d0 + c.d1) / 2.0 - a.w / 2.0;
                    let (p0, p1) = (crew_layout::wing_point(a, u0, r, dm), crew_layout::wing_point(a, u1, r, dm));
                    let n = crew_layout::radial(1.0, crew_layout::w_ang(a, (u0 + u1) / 2.0), 0.0).map(|x| x * sg * c.h);
                    put_box([0, 1, 2].map(|i| p1[i] - p0[i]), n, [c.d1 - c.d0, 0.0, 0.0], mid(p0, p1, n), tones[c.tone as usize], false);
                }
            }
            // a long side: s along the arc at the outer radius, d from the inner radius outward; the blocks stand
            // along sg × x
            for (sg, salt) in [(-1.0, 3i64), (1.0, 4)] {
                let (s_len, d_len) = (a.r_out * a.span, a.r_out - a.r_in);
                let mut side = |u0: f64, u1: f64, ra: f64, rb: f64, h: f64, color: [f64; 3], glow: bool| {
                    let (rc, x, out) = ((ra + rb) / 2.0, sg * a.w / 2.0, [sg * h, 0.0, 0.0]);
                    let (q0, q1) = (crew_layout::wing_point(a, u0, rb, 0.0), crew_layout::wing_point(a, u1, rb, 0.0));
                    let c = mid(crew_layout::wing_point(a, u0, rc, x), crew_layout::wing_point(a, u1, rc, x), out);
                    put_box([0, 1, 2].map(|i| q1[i] - q0[i]), out, crew_layout::radial(rb - ra, crew_layout::w_ang(a, (u0 + u1) / 2.0), 0.0), c, color, glow);
                };
                for c in crew_forms::hull_cells(s_len, d_len, &|key| hashi(salt, code, 7, key), crew_forms::SIDE_TALL) {
                    side(-1.0 + 2.0 * c.s0 / s_len, -1.0 + 2.0 * c.s1 / s_len, a.r_in + c.d0, a.r_in + c.d1, c.h, tones[c.tone as usize], false);
                }
                let mine = || l.parcels.iter().filter(move |p| p.on == CellIn::Wing(wi));
                for p in mine().filter(|p| p.built && p.deck >= 1 && p.section >= 1) {
                    let n = mine().filter(|q| q.deck == p.deck).map(|q| q.section).max().unwrap_or(a.n).max(1) as f64;
                    let rm = a.r - (p.deck as f64 - 1.0 + 0.72) * a.deck;
                    side(-1.0 + 2.0 * (p.section as f64 - 0.8) / n, -1.0 + 2.0 * (p.section as f64 - 0.2) / n, rm - 0.07, rm + 0.07, crew_forms::SIDE_TALL + 0.06, light, true);
                }
            }
        }
        for (f, side) in [(&sides, true), (&tops, false)] {
            if !f.0.is_empty() {
                let tex = k.images.add(seam_texture(side));
                k.mesh(Some(station), tri_mesh_uv(&f.0, &f.1, &f.2), StandardMaterial { base_color: Color::WHITE, base_color_texture: Some(tex), metallic: 0.45, perceptual_roughness: 0.55, ..default() }, Transform::default());
            }
        }
        let plate = k.images.add(plate_texture());
        let mut keys: Vec<(crew_forms::FormPrim, bool)> = Vec::new();
        for (key, _) in &forms {
            if !keys.contains(key) {
                keys.push(*key);
            }
        }
        for key in keys {
            let list: Vec<&crew_detail::DetailInstance> = forms.iter().filter(|(k2, _)| *k2 == key).map(|(_, d)| d).collect();
            let prim = match key.0 {
                crew_forms::FormPrim::Box => Cuboid::new(1.0, 1.0, 1.0).mesh().build(),
            };
            let m = if key.1 { StandardMaterial { base_color: Color::WHITE, unlit: true, ..default() } } else { StandardMaterial { base_color: Color::WHITE, base_color_texture: Some(plate.clone()), metallic: 0.45, perceptual_roughness: 0.48, ..default() } };
            k.mesh(Some(station), merged(&prim, &list), m, Transform::default());
        }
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

    // name labels (scene.js LBL_SPOTS): spine sections, the hub, the wings
    // (rank: crew_labels — the hub and the wings above the spine's sections when they crowd)
    let mut spots: Vec<(String, V3, u8)> = Vec::new();
    for s in &l.sections {
        if s.name != "hub" {
            spots.push((s.name.replace('_', " "), [(s.x0 + s.x1) / 2.0, 40.0 * rs + 10.0, 0.0], crew_labels::RANK_SECTION));
        }
    }
    spots.push(("hub · gravity generator".into(), [l.hub.gen_x, l.hub.r * 1.8, 0.0], crew_labels::RANK_MAJOR));
    for a in &l.wings {
        spots.push((format!("Wing {} · {}", a.id, a.zone), crew_layout::radial(a.r + 30.0 * rs, a.th, a.x), crew_labels::RANK_MAJOR));
    }
    c.labels = spots.len();
    for (idx, (text, at, rank)) in spots.into_iter().enumerate() {
        let anchor = k.group(Some(station), Transform::from_translation(v(at)));
        let (w, h, data) = host.label(&text, 26, "#dfe6f3");
        let (w, h) = (w.max(1), h.max(1));
        let data = if data.len() == (w * h * 4) as usize { data } else { vec![0; (w * h * 4) as usize] };
        let tex = k.images.add(rgba_image(w, h, data, false));
        let m = k.mats.add(StandardMaterial { base_color_texture: Some(tex), unlit: true, alpha_mode: AlphaMode::Blend, cull_mode: None, depth_bias: 1e9, ..default() });
        let quad = k.meshes.add(Rectangle::new(1.0, 1.0));
        k.cmd.spawn((Mesh3d(quad), MeshMaterial3d(m), Transform::default(), Visibility::default(), RenderLayers::layer(LAYER), CrewTag, CrewLabel { anchor, aspect: w as f32 / h as f32, rank, idx }, bevy::light::NotShadowCaster, bevy::light::NotShadowReceiver));
    }

    // small craft around the station: in Earth orbit with it, not turning with it (scene.js CRAFT)
    let rmax = if l.wings.is_empty() { 60.0 } else { l.wings.iter().map(|a| a.r_out).fold(f64::NEG_INFINITY, f64::max) };
    let craft_mesh = k.meshes.add(Cuboid::new(6.0, 2.2, 2.6).mesh().build());
    let craft_mat = k.mats.add(StandardMaterial { base_color: hex(0x8a877c), metallic: 0.6, perceptual_roughness: 0.4, emissive: lin(0xffd9a0, 0.25), ..default() });
    for i in 0..60i64 {
        let hsh = |a: i64| crew_layout::hash(i, a, 2, 50) as f32;
        let (rm, x0, x1) = (rmax as f32, l.x0 as f32, l.x1 as f32);
        let cr = Craft { r: rm * 1.15 + rm * 0.9 * hsh(1), x: x0 + (x1 - x0) * hsh(2), w: (0.02 + 0.05 * hsh(3)) * if hsh(4) < 0.5 { -1.0 } else { 1.0 }, ph: 6.283 * hsh(5), dx: (hsh(6) - 0.5) * 8.0, i: i as f32 };
        k.cmd.spawn((Mesh3d(craft_mesh.clone()), MeshMaterial3d(craft_mat.clone()), Transform::from_translation(ORIGIN), RenderLayers::layer(LAYER), CrewTag, cr));
    }

    c.forming = build_forming(k, host, l.ext as f32);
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

/// The viewer's camera presets (scene.js PRESETS): (azimuth, elevation, distance, target in station
/// coordinates, follow the wing). "wing" is the first wing (the viewer's "Close to wing A"); "wing:<id>" is the
/// wing of that id (operator 2026-12-09: "add close presets for every wing"). Unknown names are the overview.
pub fn preset(l: &CrewLayout, name: &str) -> (f32, f32, f32, V3, bool) {
    let (ext, xm) = (l.ext as f32, l.xm);
    match name {
        "spine" => (0.08, 0.12, ext * 2.6, [xm, 0.0, 0.0], false),
        // "With Earth": Genesis is geostationary, so Earth (17° across) is straight below it: look down past
        // the station (74° down, under the drag limit of 1.4) so the whole of Earth is in view behind it
        "earth" => (0.9, 1.3, ext * 3.0, [0.0, -l.ext * 0.45, 0.0], false),
        // D-V3-48: the arrival dock at the spine's +x end, where the Immigration Center is: a Grid's first stop
        "dock" => (1.25, 0.22, ext * 0.9, [l.x1, 0.0, 0.0], false),
        n if wing_index(l, n).is_some() => {
            let i = wing_index(l, n).unwrap_or(0);
            (0.7, 0.2, ((l.wings[i].w * 10.0) as f32).max(120.0), wing_center(l, i), true)
        }
        _ => (0.95, 0.32, ext * 3.2, [xm, 0.0, 0.0], false),
    }
}
/// The wing a preset name is close to: "wing" is the first, "wing:<id>" the one of that id; None otherwise.
pub fn wing_index(l: &CrewLayout, name: &str) -> Option<usize> {
    match name.strip_prefix("wing:") {
        Some(id) => l.wings.iter().position(|w| w.id == id),
        None => (name == "wing" && !l.wings.is_empty()).then_some(0),
    }
}
/// Where the camera looks on wing `i` (scene.js WING_CENTER for the first), station coordinates.
pub fn wing_center(l: &CrewLayout, i: usize) -> V3 {
    let a = &l.wings[i];
    crew_layout::radial(a.r - 8.0, a.th, a.x)
}
/// A station point (its own coordinates) in the world, for the root's present turn.
fn to_world(root: &GlobalTransform, xm: f64, p: V3) -> Vec3 {
    root.transform_point(v(p) - Vec3::new(xm as f32, 0.0, 0.0))
}
/// A station point at no turn (presets' fixed targets): the station's centre sits at ORIGIN.
fn fixed_world(xm: f64, p: V3) -> Vec3 {
    ORIGIN + v(p) - Vec3::new(xm as f32, 0.0, 0.0)
}

// ── the forming Grids (Moon, Mars) ───────────────────────────────────────────

/// One old ring-station unit (scene.rs's Moon and Mars preview) in shares of the station's extent (the Moon
/// body there, radius 30, is about one extent here). Not to real scale.
const FORMING_UNIT: f32 = 12.0 / 370.0;
/// How far a click's ray must stay clear of Genesis (shares of its extent) to reach a forming Grid behind it.
const GENESIS_BOUNDS: f32 = 1.45;

/// A forming Grid's place and look: direction from Genesis (azimuth and elevation as the camera's, so
/// high above the station: never in a Genesis preset's frame), distance in extents, and the preview's
/// body (offset below the skeleton, radius, colour, glow, atmosphere) and sign colour, in old units.
struct FormingLook {
    grid: GridTarget,
    title: &'static str,
    az: f32,
    el: f32,
    dist: f32,
    body_off: Vec3,
    body_r: f32,
    body_c: u32,
    body_e: u32,
    atmo: Option<(u32, f32)>,
    sign: u32,
}

const FORMING_LOOKS: [FormingLook; 2] = [
    FormingLook { grid: GridTarget::Moon, title: "MOON", az: -2.18, el: 0.87, dist: 15.0, body_off: Vec3::new(-14.0, -62.0, -24.0), body_r: 30.0, body_c: 0x8f8f93, body_e: 0x33352f, atmo: None, sign: 0x9aa6c0 },
    FormingLook { grid: GridTarget::Mars, title: "MARS", az: -1.4, el: 1.0, dist: 25.0, body_off: Vec3::new(-18.0, -66.0, -28.0), body_r: 26.0, body_c: 0x9c4a2f, body_e: 0x3a1c12, atmo: Some((0xc78a5a, 0.12)), sign: 0xc88a5a },
];

/// The camera's convention (frame): a direction by azimuth and elevation.
fn dir_of(az: f32, el: f32) -> Vec3 {
    Vec3::new(el.cos() * az.sin(), el.sin(), el.cos() * az.cos())
}

/// Where each forming Grid's skeleton is, the sphere a click finds it in (world), for a station of extent `ext`.
pub fn forming_places(ext: f32) -> Vec<(Forming, Vec3)> {
    let s = FORMING_UNIT * ext;
    FORMING_LOOKS
        .iter()
        .map(|f| {
            let grid_pos = ORIGIN + dir_of(f.az, f.el) * f.dist * ext;
            // one sphere around both the skeleton (its outer ring: radius 23) and the body (a little over its radius)
            let half = f.body_off.length() / 2.0;
            (Forming { grid: f.grid, centre: grid_pos + f.body_off * s / 2.0, radius: (half + (f.body_r * 1.1).max(25.0)) * s }, grid_pos)
        })
        .collect()
}

/// The Moon and Mars Grids as the ring station's view drew them (scene.rs forming_body / forming_skeleton),
/// scaled: a body, its forming land-shell, an empty skeleton above it, two signs, and the dashed survey
/// corridor Genesis → Moon → Mars. Nothing on them is built.
fn build_forming(k: &mut Kit, host: &dyn crate::scene::Host, ext: f32) -> Vec<Forming> {
    let s = FORMING_UNIT * ext;
    let places = forming_places(ext);
    for (f, (_, grid_pos)) in FORMING_LOOKS.iter().zip(places.iter()) {
        let grid_pos = *grid_pos;
        let grp = k.cmd.spawn((Transform::from_translation(grid_pos).with_scale(Vec3::splat(s)), Visibility::default(), RenderLayers::layer(LAYER), CrewTag, Spin { euler: Vec3::ZERO, rate: Vec3::new(0.0004, 0.0012, 0.0) })).id();
        let body = k.cmd.spawn((Transform::from_translation(grid_pos + f.body_off * s).with_scale(Vec3::splat(s)), Visibility::default(), RenderLayers::layer(LAYER), CrewTag, Spin { euler: Vec3::ZERO, rate: Vec3::new(0.0, 0.0016, 0.0) })).id();
        crate::scene::forming_body(k, body, f.body_r, f.body_c, f.body_e, f.atmo, f.sign);
        crate::scene::forming_skeleton(k, grp, f.sign);
        let anchor = k.group(None, Transform::from_translation(grid_pos));
        k.cmd.entity(anchor).insert(CrewTag);
        k.sign(host, anchor, &format!("{} GRID", f.title), f.sign, Vec3::new(0.0, 44.0 * s, 0.0), Vec2::new(30.0, 7.5) * s, (CrewTag, FormingSign, Visibility::Inherited));
        k.sign(host, anchor, "FORMING · AWAITING CHARTER", 0x6a7686, Vec3::new(0.0, 35.0 * s, 0.0), Vec2::new(22.0, 5.0) * s, (CrewTag, FormingSign, Visibility::Inherited));
    }
    let out: Vec<[f32; 3]> = forming_corridor(ext).iter().map(|p| p.to_array()).collect();
    let corridor = k.mesh(None, lines(out), basic(0x3fa6bd, 0.30, Blend::Normal, None), Transform::default());
    k.cmd.entity(corridor).insert((CrewTag, bevy::light::NotShadowCaster, bevy::light::NotShadowReceiver));
    places.into_iter().map(|(f, _)| f).collect()
}

/// The survey corridor Genesis → Moon → Mars as line segments (pairs of points; dashed: dash 3, gap 4, old
/// units), for a station of extent `ext`. It starts 5 extents out, outside the overview's frame.
pub fn forming_corridor(ext: f32) -> Vec<Vec3> {
    let s = FORMING_UNIT * ext;
    let places = forming_places(ext);
    let (moon, mars) = (places[0].1, places[1].1);
    let start = ORIGIN + (moon - ORIGIN).normalize() * 5.0 * ext;
    let mid = |a: Vec3, b: Vec3| (a + b) / 2.0 + Vec3::Y * 0.6 * ext;
    let ctrl: Vec<[f64; 3]> = [start, mid(start, moon), moon, mid(moon, mars), mars].iter().map(|p| [p.x as f64, p.y as f64, p.z as f64]).collect();
    let samples: Vec<Vec3> = (0..=160).map(|i| crate::layout::catmull_rom(&ctrl, i as f64 / 160.0)).map(|p| Vec3::new(p[0] as f32, p[1] as f32, p[2] as f32)).collect();
    let mut out = Vec::new();
    let mut run = 0.0f32;
    for w in samples.windows(2) {
        let (a, b) = (w[0], w[1]);
        let len = a.distance(b);
        if (run + len * 0.5) % (7.0 * s) < 3.0 * s {
            out.push(a);
            out.push(b);
        }
        run += len;
    }
    out
}

/// Ease the camera to a Grid: Genesis is the overview; a forming Grid is seen from Genesis's side.
fn go_grid(c: &mut Crew, g: GridTarget) {
    let Some(l) = c.layout.as_ref() else { return };
    c.follow = false;
    c.aim = g;
    if g == GridTarget::Genesis {
        let (az, el, dist, at, _) = preset(l, "overview");
        c.goal = Some((az, el, dist, fixed_world(l.xm, at)));
        c.preset = "overview".into();
        return;
    }
    let Some(f) = c.forming.iter().find(|f| f.grid == g).copied() else { return };
    let back = (ORIGIN - f.centre).normalize();
    let az = back.x.atan2(back.z) + 0.5;
    c.goal = Some((az, 0.15, f.radius * 3.0, f.centre));
    c.preset = g.name().into();
}

/// What a click's world ray is (P-CREWGRIDS-02): a Genesis parcel first; a forming Grid only if the ray
/// meets it before Genesis's bounds.
fn click_at(c: &Crew, root_inv: Mat4, origin: Vec3, dir: Vec3) -> Click {
    let parcel = pick_ray(c, root_inv, origin, dir);
    let ext = c.layout.as_ref().map(|l| l.ext as f32).unwrap_or(300.0);
    let (o, d) = (origin.to_array(), dir.normalize().to_array());
    let genesis = ray_sphere(o, d, ORIGIN.to_array(), ext * GENESIS_BOUNDS);
    let hits: Vec<(GridTarget, Option<f32>)> = c.forming.iter().map(|f| (f.grid, ray_sphere(o, d, f.centre.to_array(), f.radius))).collect();
    resolve_click(parcel, genesis, &hits)
}

/// The forming Grids' signs show with the name labels (the page's Labels button).
fn forming_signs(c: Res<Crew>, mut signs: Query<&mut Visibility, With<FormingSign>>) {
    let want = if c.labels_on { Visibility::Inherited } else { Visibility::Hidden };
    for mut v in signs.iter_mut() {
        if *v != want {
            *v = want;
        }
    }
}

/// The forming Grids drawn (for tests).
pub fn forming(world: &mut World) -> Vec<Forming> {
    world.resource::<Crew>().forming.clone()
}
/// The Grid the camera went to last (for tests).
pub fn aim(world: &mut World) -> GridTarget {
    world.resource::<Crew>().aim
}
/// What a click with this world ray would be (for tests).
pub fn click_world_ray(world: &mut World, origin: Vec3, dir: Vec3) -> Click {
    let mut q = world.query_filtered::<&GlobalTransform, With<CrewRoot>>();
    let inv = q.iter(world).next().map(|gt| gt.to_matrix().inverse()).unwrap_or(Mat4::IDENTITY);
    click_at(world.resource::<Crew>(), inv, origin, dir)
}
/// The ease the camera is on, if any (for tests).
pub fn camera_goal(world: &mut World) -> Option<(f32, f32, f32, Vec3)> {
    world.resource::<Crew>().goal
}
/// Where the camera looks and from where: (az, el, dist, target) (for tests).
pub fn camera_view(world: &mut World) -> (f32, f32, f32, Vec3) {
    let c = world.resource::<Crew>();
    (c.az, c.el, c.dist, c.target)
}
/// End the camera's ease, as grabbing the view does (for tests).
pub fn drop_goal(world: &mut World) {
    world.resource_mut::<Crew>().goal = None;
}
/// Forming signs shown (for tests).
pub fn forming_signs_shown(world: &mut World) -> usize {
    let mut q = world.query_filtered::<&Visibility, With<FormingSign>>();
    q.iter(world).filter(|v| **v != Visibility::Hidden).count()
}

/// The camera preset in use (for tests).
pub fn camera_preset(world: &mut World) -> String {
    world.resource::<Crew>().preset.clone()
}
/// Name labels drawn (for tests).
pub fn labels(world: &mut World) -> usize {
    world.resource::<Crew>().labels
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
    mut photos: ResMut<EarthPhotos>,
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
                *c = Crew { open: true, labels_on: c.labels_on, ..Crew::default() };
                let _ = &window;
                let (az, el, dist, at, _) = preset(&l, "overview");
                (c.az, c.el, c.dist, c.target) = (az, el, dist, fixed_world(l.xm, at));
                let before: std::collections::HashSet<AssetId<StandardMaterial>> = mats.ids().collect();
                let mut k = Kit { cmd: &mut cmd, meshes: &mut meshes, mats: &mut mats, images: &mut images, layers: RenderLayers::layer(LAYER) };
                build(&mut k, host.0.as_ref(), &mut c, &l, earth.as_ref().map(|e| e.0.clone()), &photos);
                let built: Vec<_> = mats.ids().filter(|id| !before.contains(id)).collect();
                for id in built {
                    if let Some(mut m) = mats.get_mut(id) {
                        matte(&mut m);
                    }
                }
                CSTATS.with(|s| *s.borrow_mut() = (true, l.wings.len(), l.parcels.len(), l.spokes.len(), l.blocks.len()));
                c.picks = Some(pick_scene(&l));
                c.ready_in = READY_FRAMES;
                // Earth lies 6,800 km below: the far plane (frustum culling only; depth is reverse-Z) reaches past it
                // Earth lies 35,786 km below (geostationary): the far plane reaches past its far side
                let far = 6.0e7f32.max((l.ext * 40.0) as f32);
                for (_, mut proj) in cams.p1().iter_mut() {
                    if let Projection::Perspective(p) = proj.as_mut() {
                        p.far = far;
                    }
                }
                c.layout = Some(l);
                show = Some(true);
            }
            Cmd::CrewEarthDay(w, h, rgba) => {
                if w == 0 || h == 0 || rgba.len() != (w * h * 4) as usize {
                    continue;
                }
                let day = geo::to_sphere(&rgba, w, h, DAY_TEX.0, DAY_TEX.1);
                if let Some(e) = c.earth.clone() {
                    let tex = images.add(rgba_image(DAY_TEX.0, DAY_TEX.1, day.clone(), false));
                    if let Some(mut m) = mats.get_mut(&e) {
                        m.base_color_texture = Some(tex);
                    }
                }
                photos.day = Some((DAY_TEX.0, DAY_TEX.1, day));
            }
            Cmd::CrewEarthNight(w, h, rgba) => {
                if w == 0 || h == 0 || rgba.len() != (w * h * 4) as usize {
                    continue;
                }
                let lights = (NIGHT_TEX.0, NIGHT_TEX.1, geo::city_lights(&geo::to_sphere(&rgba, w, h, NIGHT_TEX.0, NIGHT_TEX.1)));
                if c.earth.is_some() {
                    c.lights = Some(lights.clone());
                    c.baked_at = f64::NEG_INFINITY; // baked again on the next frame
                }
                photos.lights = Some(lights);
            }
            Cmd::CrewCamera(name) => {
                let Some(l) = c.layout.as_ref() else { continue };
                let (az, el, dist, at, follow) = preset(l, &name);
                let wing = wing_index(l, &name);
                let known = matches!(name.as_str(), "overview" | "spine" | "earth" | "dock") || wing.is_some();
                c.goal = Some((az, el, dist, fixed_world(l.xm, at)));
                c.follow_wing = wing.unwrap_or(0);
                c.follow = follow;
                c.preset = if known { name } else { "overview".into() };
                c.aim = GridTarget::Genesis;
            }
            Cmd::CrewGrid(name) => {
                // P-CREWGRIDS-01: only genesis, moon or mars move the camera; any other name leaves it
                if c.layout.is_none() || grid_target(&name).is_none() {
                    continue;
                }
                let next = aim_after(c.aim, &name);
                go_grid(&mut c, next);
            }
            Cmd::CrewLabels(on) => c.labels_on = on,
            Cmd::CrewPan(dx, dy) => {
                if c.layout.is_none() {
                    continue;
                }
                // like a drag of the view: it ends a preset's ease (from where it was heading) and stops following
                if let Some(g) = c.goal.take() {
                    c.target = g.3;
                }
                c.follow = false;
                let o = crate::camera_input::pan_offset(c.az, c.el, dx, dy, c.dist);
                c.target += Vec3::new(o[0], o[1], o[2]);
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
    keys: Res<ButtonInput<KeyCode>>,
    touches: Option<Res<Touches>>,
    mut wheel: MessageReader<bevy::input::mouse::MouseWheel>,
    window: Query<&Window, With<PrimaryWindow>>,
    mut q: ParamSet<(
        Query<(&Camera, &GlobalTransform, &mut Transform), With<CrewCam>>,
        Query<(&GlobalTransform, &mut Transform), (With<CrewRoot>, Without<CrewCam>)>,
        Query<(&mut Transform, &mut DirectionalLight), With<CrewSun>>,
        Query<&mut Transform, With<EarthBody>>,
        Query<&mut Transform, With<Clouds>>,
        Query<&mut Transform, With<SunDisc>>,
        Query<(&Car, &mut Transform)>,
        Query<(&Craft, &mut Transform)>,
    )>,
    mut mats: ResMut<Assets<StandardMaterial>>,
    mut images: ResMut<Assets<Image>>,
    host: NonSend<HostRes>,
    mut blinks: ParamSet<(Query<&mut Visibility, With<Blink>>, Query<(&Nav, &mut Visibility)>, Query<&mut Visibility, Or<(With<SunDisc>, With<SunGlare>)>>)>,
) {
    if !c.open {
        wheel.clear();
        return;
    }
    let dt = time.delta_secs().min(0.1);
    // beacons and mast tips blink: on 0.3 s of every 1.4 s; the spine's nav lights in turn
    c.clock += dt;
    let clock = c.clock;
    let on = (clock % 1.4) < 0.3;
    for mut vis in blinks.p0().iter_mut() {
        *vis = if on { Visibility::Inherited } else { Visibility::Hidden };
    }
    for (n, mut vis) in blinks.p1().iter_mut() {
        *vis = if ((clock + n.0 * 0.5) % 1.6) < 0.25 { Visibility::Inherited } else { Visibility::Hidden };
    }
    if c.ready_in > 0 {
        c.ready_in -= 1;
        if c.ready_in == 0 {
            host.0.crew_ready(true);
        }
    }
    let k = (dt * 60.0).min(6.0);
    // real time: the station turns once per rotation period, the orbit once per 92.8 minutes
    c.sim += dt;
    let sim = c.sim;
    let period = c.layout.as_ref().map(|l| l.rotation_minutes as f32).unwrap_or(60.0).max(0.1);
    c.turn = (sim * 2.0 * PI / (period * 60.0)) % (2.0 * PI);
    let turn = c.turn;
    let mut root_inv: Option<Mat4> = None;
    let mut root_gt: Option<GlobalTransform> = None;
    for (gt, mut tf) in q.p1().iter_mut() {
        tf.rotation = Quat::from_rotation_x(turn);
        root_inv = Some(gt.to_matrix().inverse());
        root_gt = Some(*gt);
    }
    // Genesis is geostationary: Earth stays put beneath it and the sun goes round once a day, where it really
    // is at the viewer's UTC time; in Earth's shadow the sun goes out
    let now = now_ms();
    let sun = sun_world(now);
    if now - c.baked_at >= REBAKE_MS {
        if let (Some(e), Some((w, h, l))) = (c.earth.clone(), c.lights.as_ref()) {
            let night = geo::bake_night(l, *w, *h, sun_earth(now));
            let tex = images.add(rgba_image(*w, *h, night, false));
            if let Some(mut m) = mats.get_mut(&e) {
                m.emissive_texture = Some(tex);
            }
        }
        c.baked_at = now;
    }
    let ec = Vec3::new(0.0, -(RE + ALT), 0.0);
    let cs = ec.dot(sun);
    let dd = (ec.length_squared() - cs * cs).max(0.0).sqrt();
    let lit = if cs <= 0.0 { 1.0 } else { ((dd - RE) / 60e3 + 0.5).clamp(0.0, 1.0) };
    for (mut tf, mut light) in q.p2().iter_mut() {
        *tf = Transform::from_translation(ORIGIN + sun).looking_at(ORIGIN, if sun.cross(Vec3::Y).length_squared() > 1e-6 { Vec3::Y } else { Vec3::Z });
        light.illuminance = SUN_LIGHT * (NIGHT_FILL + (1.0 - NIGHT_FILL) * lit);
    }
    for mut tf in q.p3().iter_mut() {
        tf.rotation = earth_rot();
    }
    // the clouds drift slowly round Earth's axis (once in six hours)
    for mut tf in q.p4().iter_mut() {
        tf.rotation = earth_rot() * Quat::from_rotation_z(sim * 2.0 * PI / (6.0 * 3600.0));
    }
    let far = c.layout.as_ref().map(|l| (l.ext * 30.0) as f32).unwrap_or(10000.0);
    c.sun = sun;
    // the sun's disc and glare go out in Earth's shadow (scene.js: sunSprite.visible = lit > 0.02)
    let sun_vis = if lit > 0.02 { Visibility::Inherited } else { Visibility::Hidden };
    for mut tf in q.p5().iter_mut() {
        tf.translation = ORIGIN + sun * far * 0.9;
    }
    for mut vis in blinks.p2().iter_mut() {
        *vis = sun_vis;
    }
    for (car, mut tf) in q.p6().iter_mut() {
        let s2 = ((clock * 0.25 + car.ph).sin() + 1.0) / 2.0;
        tf.translation = car.from.lerp(car.to, s2);
    }
    let xm = c.layout.as_ref().map(|l| l.xm as f32).unwrap_or(0.0);
    let t = sim / 60.0;
    for (cr, mut tf) in q.p7().iter_mut() {
        let a = cr.ph + cr.w * t;
        let x = cr.x + cr.dx * (t * 0.05 + cr.i).sin();
        tf.translation = ORIGIN + Vec3::new(x - xm, cr.r * a.cos(), cr.r * a.sin());
        tf.rotation = Quat::from_rotation_x(a + if cr.w > 0.0 { PI / 2.0 } else { -PI / 2.0 });
    }

    // input: drag turns the camera, right/middle-drag (or Shift-drag) pans, the wheel moves closer or
    // further gently (a notch 8 %, a trackpad pixel 0.2 %), a sideways scroll pans, a click picks
    let touches = touches.as_deref();
    let win = window.single().ok();
    let aspect = win.map(|w| w.width() / w.height().max(1.0)).unwrap_or(16.0 / 9.0);
    let pointer = touches.and_then(|t| t.iter().next()).map(|t| t.position()).or_else(|| win.and_then(|w| w.cursor_position()));
    let up_pos = touches.and_then(|t| t.iter_just_released().next()).map(|t| t.position()).or(pointer);
    let shift = keys.pressed(KeyCode::ShiftLeft) || keys.pressed(KeyCode::ShiftRight);
    if buttons.just_pressed(MouseButton::Right) || buttons.just_pressed(MouseButton::Middle) || (shift && buttons.just_pressed(MouseButton::Left)) {
        if let Some(p) = pointer {
            c.pan = true;
            c.last = p;
            if let Some(g) = c.goal.take() {
                c.target = g.3;
            }
            c.follow = false;
        }
    } else if buttons.just_pressed(MouseButton::Left) || touches.is_some_and(|t| t.any_just_pressed()) {
        if let Some(p) = pointer {
            c.drag = true;
            c.last = p;
            c.down = p;
            // grabbing the view ends a preset's ease (the camera stays where the preset was heading)
            if let Some(g) = c.goal.take() {
                c.target = g.3;
            }
        }
    }
    if c.pan {
        if !(buttons.pressed(MouseButton::Right) || buttons.pressed(MouseButton::Middle) || buttons.pressed(MouseButton::Left)) {
            c.pan = false;
        } else if let Some(p) = pointer {
            let d = p - c.last;
            let o = crate::camera_input::pan_offset(c.az, c.el, d.x, d.y, c.dist);
            c.target += Vec3::new(o[0], o[1], o[2]);
            c.last = p;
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
            c.az -= d.x * 0.006;
            c.el = (c.el + d.y * 0.005).clamp(-1.3, 1.4);
            c.last = p;
        }
    }
    let ext = c.layout.as_ref().map(|l| l.ext as f32).unwrap_or(300.0);
    for ev in wheel.read() {
        let lines = matches!(ev.unit, bevy::input::mouse::MouseScrollUnit::Line);
        if ev.y != 0.0 {
            if let Some(g) = c.goal.take() {
                c.target = g.3;
            }
            c.dist = (c.dist * crate::camera_input::zoom_factor(lines, ev.y)).clamp(ext * crate::camera_input::NEAREST, ext * crate::camera_input::FARTHEST);
        }
        // a sideways scroll (trackpad, tilt wheel) pans left and right
        if ev.x != 0.0 {
            let px = if lines { ev.x * 40.0 } else { ev.x };
            let o = crate::camera_input::pan_offset(c.az, c.el, -px, 0.0, c.dist);
            c.target += Vec3::new(o[0], o[1], o[2]);
            c.follow = false;
            c.goal = None;
        }
    }
    // a preset that follows a wing tracks it as the station turns
    if c.follow {
        if let (Some(l), Some(rg)) = (c.layout.as_ref(), root_gt.as_ref()) {
            let wc = to_world(rg, l.xm, wing_center(l, c.follow_wing.min(l.wings.len().saturating_sub(1))));
            match c.goal.as_mut() {
                Some(g) => g.3 = wc,
                None => c.target = wc,
            }
        }
    }
    if let Some((gaz, gel, gdist, gt)) = c.goal {
        let a = 1.0 - (1.0 - 0.06f32).powf(k);
        c.az += (gaz - c.az) * a;
        c.el += (gel - c.el) * a;
        c.dist += (gdist - c.dist) * a;
        c.target = c.target.lerp(gt, a);
    } else if !c.drag {
        c.az += dt * 0.02; // the viewer's slow drift when left alone
    }

    let (az, el, target) = (c.az, c.el, c.target);
    let dk = c.dist * (1.3 / aspect).max(1.0); // pull back on tall (phone) screens
    let mut cams = q.p0();
    let Ok((camera, cam_gt, mut tf)) = cams.single_mut() else { return };
    tf.translation = target + Vec3::new(dk * el.cos() * az.sin(), dk * el.sin(), dk * el.cos() * az.cos());
    tf.look_at(target, Vec3::Y);

    let Some(at) = click else { return };
    let (Ok(ray), Some(inv)) = (camera.viewport_to_world(cam_gt, at), root_inv) else { return };
    match click_at(&c, inv, ray.origin, ray.direction.as_vec3()) {
        Click::Parcel(k) => {
            let id = c.layout.as_ref().map(|l| l.parcels[k].id.clone());
            select(&mut c, &mut mats, Some(k));
            host.0.crew_pick(id.as_deref());
        }
        // a forming Grid: the camera goes there, and no room opens (the page hears empty space, then the Grid)
        Click::Grid(g) => {
            select(&mut c, &mut mats, None);
            host.0.crew_pick(None);
            go_grid(&mut c, g);
            host.0.crew_grid(g.name());
        }
        Click::Nothing => {
            select(&mut c, &mut mats, None);
            host.0.crew_pick(None);
        }
    }
}

/// Keep each name label beside its anchor, facing the camera, a fixed height on screen (the
/// viewer's 12 px labels, dot at the anchor), and show only those that do not crowd a better one
/// (crew_labels::declutter: the hub and wings first, then the spine's sections). Off with the
/// page's Labels button.
#[allow(clippy::type_complexity)]
fn labels_follow(
    c: Res<Crew>,
    cams: Query<(&Camera, &GlobalTransform, &Projection), With<CrewCam>>,
    window: Query<&Window, With<PrimaryWindow>>,
    anchors: Query<&GlobalTransform, Without<CrewLabel>>,
    mut labels: Query<(&CrewLabel, &mut Transform, &mut GlobalTransform, &mut Visibility), Without<CrewCam>>,
) {
    let Ok((cam, cam_gt, proj)) = cams.single() else { return };
    if !cam.is_active {
        return;
    }
    let fov = match proj {
        Projection::Perspective(p) => p.fov,
        _ => FOV_DEG.to_radians(),
    };
    let (win_w, win_h) = window.single().map(|w| (w.width().max(1.0), w.height().max(1.0))).unwrap_or((1280.0, 720.0));
    let (rot, eye) = (cam_gt.rotation(), cam_gt.translation());
    let right = rot * Vec3::X;
    let focal = win_h / 2.0 / (fov / 2.0).tan(); // px per unit of view-space slope (fov is vertical)
    // (label order, its screen rectangle) for the ones in front of the camera
    let mut onscreen: Vec<(usize, LabelBox)> = Vec::new();
    for (lb, mut tf, mut gt, _) in labels.iter_mut() {
        let Ok(a) = anchors.get(lb.anchor) else { continue };
        let p = a.translation();
        let px = (p - eye).length() * 2.0 * (fov / 2.0).tan() / win_h; // world size of one screen pixel there
        let (h, w) = (LABEL_PX * px, LABEL_PX * px * lb.aspect);
        // the texture's dot is h/2 from its left edge: put it on the anchor
        tf.translation = p + right * (w / 2.0 - h / 2.0);
        tf.rotation = rot;
        tf.scale = Vec3::new(w, h, 1.0);
        *gt = GlobalTransform::from(*tf);
        if !c.labels_on {
            continue;
        }
        // its anchor on screen (px from the top left); behind the camera or well off screen: not shown (scene.js)
        let vp = rot.inverse() * (p - eye);
        if vp.z >= -1e-3 {
            continue;
        }
        let (sx, sy) = (win_w / 2.0 + vp.x / -vp.z * focal, win_h / 2.0 - vp.y / -vp.z * focal);
        if sx < -0.025 * win_w || sx > 1.025 * win_w || sy < -0.025 * win_h || sy > 1.025 * win_h {
            continue;
        }
        let (hw, ww) = (LABEL_PX, LABEL_PX * lb.aspect);
        onscreen.push((lb.idx, LabelBox { x0: sx - hw / 2.0, y0: sy - hw / 2.0, x1: sx - hw / 2.0 + ww, y1: sy + hw / 2.0, rank: lb.rank }));
    }
    onscreen.sort_by_key(|(i, _)| *i);
    let boxes: Vec<LabelBox> = onscreen.iter().map(|(_, b)| *b).collect();
    let show = crew_labels::declutter(&boxes);
    let shown: std::collections::HashSet<usize> = onscreen.iter().zip(&show).filter(|(_, s)| **s).map(|((i, _), _)| *i).collect();
    for (lb, _, _, mut vis) in labels.iter_mut() {
        let v = if shown.contains(&lb.idx) { Visibility::Inherited } else { Visibility::Hidden };
        if *vis != v {
            *vis = v;
        }
    }
}

/// Labels shown now (for tests): in front of the camera, not crowded out, labels on.
pub fn labels_shown(world: &mut World) -> usize {
    let mut q = world.query::<(&CrewLabel, &Visibility)>();
    q.iter(world).filter(|(_, v)| **v != Visibility::Hidden).count()
}

/// Where Earth's edge is seen from `eye`: the plane of the tangent circle (its centre and normal,
/// toward the eye), the edge's radius in it, and the radius in it out to the atmosphere's edge.
fn limb(eye: Vec3, center: Vec3, re: f32, ra: f32) -> Option<(Vec3, Vec3, f32, f32)> {
    let d = (eye - center).length();
    if d <= ra * 1.0001 {
        return None;
    }
    let n = (eye - center) / d;
    let h = d - re * re / d; // eye to the plane
    let ang = |r: f32| (r / d).asin().tan() * h;
    Some((center + n * (re * re / d), n, ang(re), ang(ra)))
}

/// The limb glow's ring: blue, brightest at Earth's edge, fading out to the atmosphere's; dim on
/// Earth's night side (scene.js atmo: day = dot(normal, sun) × 1.2 + 0.45).
fn rim_mesh(at: Vec3, n: Vec3, r_in: f32, r_out: f32, center: Vec3, sun: Vec3) -> Mesh {
    let (u, w) = n.any_orthonormal_pair();
    let rings: [(f32, f32); 3] = [(0.0, 0.95), (0.3, 0.45), (1.0, 0.0)];
    let mut pos: Vec<[f32; 3]> = Vec::with_capacity(RIM_SEG * 3);
    let mut col: Vec<[f32; 4]> = Vec::with_capacity(RIM_SEG * 3);
    for i in 0..RIM_SEG {
        let t = i as f32 / RIM_SEG as f32 * std::f32::consts::TAU;
        let dir = u * t.cos() + w * t.sin();
        for (f, a) in rings {
            let p = at + dir * (r_in + (r_out - r_in) * f);
            let day = ((p - center).normalize_or_zero().dot(sun) * 1.2 + 0.45).clamp(0.0, 1.0);
            pos.push(p.to_array());
            col.push([0.35 * 1.3, 0.62 * 1.3, 1.3, a * day]);
        }
    }
    let mut idx: Vec<u32> = Vec::with_capacity(RIM_SEG * 12);
    for i in 0..RIM_SEG {
        let (a, b) = (i as u32 * 3, ((i + 1) % RIM_SEG) as u32 * 3);
        for r in 0..2 {
            idx.extend_from_slice(&[a + r, b + r, a + r + 1, a + r + 1, b + r, b + r + 1]);
        }
    }
    Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
        .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, pos)
        .with_inserted_attribute(Mesh::ATTRIBUTE_COLOR, col)
        .with_inserted_indices(Indices::U32(idx))
}

/// The sun's soft glare (scene.js sun sprite gradient: white core, warm falloff to nothing).
fn glare_image(n: u32) -> Image {
    let mut px = vec![0u8; (n * n * 4) as usize];
    let stops = [(0.0f32, 1.0f32), (0.06, 0.9), (0.2, 0.3), (0.55, 0.06), (1.0, 0.0)];
    for y in 0..n {
        for x in 0..n {
            let (dx, dy) = ((x as f32 + 0.5) / n as f32 * 2.0 - 1.0, (y as f32 + 0.5) / n as f32 * 2.0 - 1.0);
            let r = (dx * dx + dy * dy).sqrt().min(1.0);
            let k = stops.windows(2).find(|s| r <= s[1].0).unwrap_or(&stops[3..5]);
            let a = k[0].1 + (k[1].1 - k[0].1) * (r - k[0].0) / (k[1].0 - k[0].0);
            let o = ((y * n + x) * 4) as usize;
            px[o..o + 4].copy_from_slice(&[255, 255, 255, (a.clamp(0.0, 1.0) * 255.0) as u8]);
        }
    }
    rgba_image(n, n, px, false)
}

/// The limb glow follows the camera; the glare faces it.
#[allow(clippy::type_complexity)]
fn sky_follow(
    c: Res<Crew>,
    cams: Query<(&Camera, &GlobalTransform), With<CrewCam>>,
    rims: Query<&AtmoRim>,
    mut glares: Query<(&SunGlare, &mut Transform, &mut GlobalTransform), Without<CrewCam>>,
    mut meshes: ResMut<Assets<Mesh>>,
) {
    if !c.open {
        return;
    }
    let Ok((cam, cam_gt)) = cams.single() else { return };
    if !cam.is_active {
        return;
    }
    let (eye, rot) = (cam_gt.translation(), cam_gt.rotation());
    let center = ORIGIN - Vec3::Y * (RE + ALT);
    if let Some((at, n, r_in, r_out)) = limb(eye, center, RE, RE * ATMO) {
        for rim in rims.iter() {
            if let Some(mut m) = meshes.get_mut(&rim.0) {
                *m = rim_mesh(at, n, r_in, r_out, center, c.sun);
            }
        }
    }
    for (g, mut tf, mut gt) in glares.iter_mut() {
        tf.translation = ORIGIN + c.sun * g.0;
        tf.rotation = rot;
        *gt = GlobalTransform::from(*tf);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_limb_lies_on_earth_and_the_atmosphere_just_outside() {
        let center = Vec3::new(0.0, -(RE + ALT), 0.0);
        let eye = Vec3::new(300.0, 900.0, -400.0);
        let (at, n, r_in, r_out) = limb(eye, center, RE, RE * ATMO).unwrap();
        let (u, _) = n.any_orthonormal_pair();
        let edge = at + u * r_in;
        // a point of the inner edge is on Earth's surface, and the line of sight there grazes it
        assert!(((edge - center).length() - RE).abs() / RE < 1e-4);
        assert!((edge - eye).normalize().dot((edge - center).normalize()).abs() < 1e-2);
        assert!(r_out > r_in && r_out < r_in * 1.2, "a thin rim: {r_in} .. {r_out}");
        assert!(limb(center + Vec3::Y * RE, center, RE, RE * ATMO).is_none(), "inside the atmosphere: no rim");
    }
}
