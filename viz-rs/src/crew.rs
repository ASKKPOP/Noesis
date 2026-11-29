//! The Grid as the Grid Builder Crew built it (D-V3-46), drawn by Bevy (D-V3-45): the outside of
//! the station — spine and its sections, the hub with its gravity generator, spokes, the twisted
//! wings with one cell per parcel, the exterior city blocks. A port of the outside of the crew's
//! three.js viewer (`/grids/`, scene.js); rooms (interiors) stay in that viewer.
//!
//! Laid out by [`crate::crew_layout`] (the same code as the dashboard's crew-layout.ts). It lives in
//! the same app as the ring station and the district (winit allows one event loop per page): its
//! own camera on render layer 2, its own lights, its world far from the others. A click on a
//! parcel cell tells the page its id ([`crate::scene::Host::crew_pick`]).

use crate::crew_layout::{self, cell_triangles, layout_crew, pick, pick_scene, station_ray, wing_point, CrewLayout, CrewModel, PickScene, SIDE_INSET, V3};
use crate::scene::{basic, hex, lin, points, Blend, Cmd, HostRes, Kit, MainCam};
use bevy::asset::RenderAssetUsages;
use bevy::camera::visibility::RenderLayers;
use bevy::camera::Exposure;
use bevy::core_pipeline::tonemapping::Tonemapping;
use bevy::light::AmbientLight;
use bevy::mesh::{Indices, PrimitiveTopology, TorusMeshBuilder};
use bevy::prelude::*;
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
        Crew { open: false, layout: None, picks: None, ready_in: 0, root: None, cells: Vec::new(), selected: None, rx: 0.42, ry: 0.85, dist: 900.0, dist_goal: 900.0, turn: 0.0, drag: false, last: Vec2::ZERO, down: Vec2::ZERO }
    }
}

#[derive(Component)]
struct CrewTag;
/// The station's root: it turns about the spine.
#[derive(Component)]
struct CrewRoot;
#[derive(Component)]
struct CrewCam;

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
        Tonemapping::None,
        Exposure { ev100: -(1.2f32).log2() },
        AmbientLight { color: hex(0x3a4660), brightness: 0.55 / PI, affects_lightmapped_meshes: true },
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

// ── building the station ───────────────────────────────────────────────────────

fn build(k: &mut Kit, c: &mut Crew, l: &CrewLayout) {
    let root = k.cmd.spawn((Transform::from_translation(ORIGIN), Visibility::default(), RenderLayers::layer(LAYER), CrewTag, CrewRoot)).id();
    c.root = Some(root);
    let station = k.group(Some(root), Transform::from_xyz(-l.xm as f32, 0.0, 0.0));
    let rs = l.rs;
    let hull = || mat(0xc4c8cf, 0.55, 0.42);
    let hull_dark = || mat(0x80868f, 0.6, 0.5);

    // stars and the sun's light (this layer only)
    let mut rng = crate::layout::Rng::new(0x9e3779b9);
    let mut stars = Vec::with_capacity(1500);
    let far = (l.ext * 30.0) as f32;
    for _ in 0..1500 {
        let z = 2.0 * rng.next_f64() - 1.0;
        let t = rng.next_f64() * std::f64::consts::TAU;
        let r = (1.0 - z * z).sqrt();
        stars.push([(far as f64 * r * t.cos()) as f32, (far as f64 * r * t.sin()) as f32, (far as f64 * z) as f32]);
    }
    // (not children of the root: the sky and the sun stay put while the station turns)
    let sky = k.mesh(None, points(stars), basic(0xcfd6e4, 1.0, Blend::Normal, None), Transform::from_translation(ORIGIN));
    k.cmd.entity(sky).insert(CrewTag);
    let sun = Vec3::new(-0.55, 0.62, 0.56).normalize();
    k.cmd.spawn((DirectionalLight { color: hex(0xfff4e6), illuminance: 3.0, shadow_maps_enabled: false, ..default() }, Transform::from_translation(ORIGIN + sun).looking_at(ORIGIN, Vec3::Y), RenderLayers::layer(LAYER), CrewTag));
    k.cmd.spawn((DirectionalLight { color: hex(0x2d5c96), illuminance: 0.6, shadow_maps_enabled: false, ..default() }, Transform::from_translation(ORIGIN - Vec3::Y).looking_at(ORIGIN, Vec3::Z), RenderLayers::layer(LAYER), CrewTag));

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
                }
            }
            "power_plant" => {
                k.mesh(Some(station), Sphere::new((26.0 * rs) as f32).mesh().uv(32, 20), hull_dark(), Transform::from_xyz(x0 as f32, 0.0, 0.0));
                ring_x(k, station, x0, 32.0 * rs, 2.2 * rs, glow(0x6fd8ff, 2.2));
                let r = (7.0 * rs) as f32;
                for q in 0..4 {
                    let a = q as f32 * PI / 2.0 + PI / 4.0;
                    let off = Vec3::new(0.0, r * a.cos(), r * a.sin());
                    rod(k, station, Vec3::new((x0 + 24.0 * rs) as f32, 0.0, 0.0) + off, Vec3::new(x1 as f32, 0.0, 0.0) + off, 0.9, mat(0x9aa1ab, 0.7, 0.38), 8);
                }
            }
            "operations_ring" => {
                ring_x(k, station, xm, 48.0 * rs, 4.5 * rs, hull());
                for q in 0..4 {
                    let a = q as f32 * PI / 2.0;
                    let dir = Vec3::new(0.0, a.cos(), a.sin());
                    let base = Vec3::new(xm as f32, 0.0, 0.0);
                    rod(k, station, base + dir * (6.0 * rs) as f32, base + dir * (44.0 * rs) as f32, 1.5, mat(0x9aa1ab, 0.7, 0.38), 8);
                }
            }
            "government_core" => {
                cyl_x(k, station, x0 + len * 0.35, x0 + len * 0.55, 15.0 * rs, mat(0xd9b46a, 1.0, 0.32), 32);
                k.mesh(Some(station), Sphere::new((23.0 * rs) as f32).mesh().uv(32, 20), hull(), Transform::from_xyz((x0 + len * 0.65) as f32, 0.0, 0.0));
                ring_x(k, station, x0 + len * 0.81, 36.0 * rs, 6.0 * rs, hull_dark());
            }
            _ => cyl_x(k, station, x0, x1, 12.0 * rs, hull(), 32),
        }
    }

    // hub, the gravity generator ring, the hub's stiffening rings
    cyl_x(k, station, l.hub.x0, l.hub.x1, l.hub.r, hull(), 48);
    ring_x(k, station, l.hub.gen_x, l.hub.gen_r, 2.4 * rs, glow(0xb48cff, 1.4));
    for q in 0..=3 {
        ring_x(k, station, l.hub.x0 + (l.hub.x1 - l.hub.x0) * (0.03 + 0.94 * q as f64 / 3.0), l.hub.r * 1.05, 1.6 * rs, hull_dark());
    }

    // wings: inner and outer hull faces, end caps, and side panels set in a little
    for a in &l.wings {
        let ring = |c: usize| -> Vec<Vec3> { a.shell.iter().map(|r| v(r[c])).collect() };
        k.mesh(Some(station), strip(&ring(0), &ring(1)), hull(), Transform::default());
        k.mesh(Some(station), strip(&ring(3), &ring(2)), hull_dark(), Transform::default());
        let n = crew_layout::SHELL_SEG;
        let side = |s: f64, r: f64| -> Vec<Vec3> { (0..=n).map(|i| v(wing_point(a, -1.0 + 2.0 * i as f64 / n as f64, r, s * (a.w / 2.0 - SIDE_INSET)))).collect() };
        for s in [-1.0, 1.0] {
            k.mesh(Some(station), strip(&side(s, a.r_in), &side(s, a.r_out)), mat(0x5d6572, 0.4, 0.5), Transform::default());
        }
        for i in [0, n] {
            let r = a.shell[i];
            k.mesh(Some(station), tri_mesh(&[[r[0], r[1], r[2]], [r[0], r[2], r[3]]], None), mat(0xd9b46a, 1.0, 0.32), Transform::default());
        }
    }

    // parcels: one cell each, in its zone's colour; built ones lit
    c.cells.clear();
    for p in &l.parcels {
        let a = &l.wings[p.wing];
        let glow_c = if p.built { lin(0xffc070, 0.55) } else { lin(p.color, 0.08) };
        let m = StandardMaterial { base_color: hex(p.color), emissive: glow_c, metallic: 0.3, perceptual_roughness: 0.5, cull_mode: None, double_sided: true, ..default() };
        let mh = k.mats.add(m);
        let mesh = k.meshes.add(tri_mesh(&cell_triangles(a, p), None));
        let e = k.cmd.spawn((Mesh3d(mesh), MeshMaterial3d(mh.clone()), Transform::default(), RenderLayers::layer(LAYER))).id();
        k.cmd.entity(station).add_child(e);
        c.cells.push(Cell { mat: mh, glow: glow_c });
    }

    // spokes: shafts from the hub to the wings, with their docking collars
    for s in &l.spokes {
        let (p0, p1) = (v(s.p0), v(s.p1));
        rod(k, station, p0, p1, (s.width / 2.0) as f32, hull(), 24);
        let dir = (p1 - p0).normalize();
        if s.collar > 0.0 {
            for (at, back) in [(p0, 1.0), (p1, -1.0)] {
                rod(k, station, at, at + dir * back * (s.collar / 2.0) as f32, (s.width * 0.8) as f32, mat(0xd9b46a, 1.0, 0.32), 24);
            }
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
}

fn select(c: &mut Crew, mats: &mut Assets<StandardMaterial>, k: Option<usize>) {
    if let Some(old) = c.selected.take() {
        if let Some(cell) = c.cells.get(old) {
            if let Some(mut m) = mats.get_mut(&cell.mat) {
                m.emissive = cell.glow;
            }
        }
    }
    if let Some(k) = k {
        if let Some(cell) = c.cells.get(k) {
            if let Some(mut m) = mats.get_mut(&cell.mat) {
                m.emissive = lin(0x8fe6f2, 1.4);
            }
            c.selected = Some(k);
        }
    }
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
                c.dist = fit * 1.25;
                c.dist_goal = c.dist;
                let mut k = Kit { cmd: &mut cmd, meshes: &mut meshes, mats: &mut mats, images: &mut images, layers: RenderLayers::layer(LAYER) };
                build(&mut k, &mut c, &l);
                CSTATS.with(|s| *s.borrow_mut() = (true, l.wings.len(), l.parcels.len(), l.spokes.len(), l.blocks.len()));
                c.picks = Some(pick_scene(&l));
                c.ready_in = READY_FRAMES;
                // the stars sit at 30 × the station's size: the far plane follows
                let far = ((l.ext * 40.0) as f32).max(40000.0);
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
) {
    if !c.open {
        wheel.clear();
        return;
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
