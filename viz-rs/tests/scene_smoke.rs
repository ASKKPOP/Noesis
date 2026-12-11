//! Runs the real Bevy scene systems headless (no window, no GPU): catches system-parameter
//! conflicts (Bevy error B0001 only fires when an app runs) and panics in setup or in the
//! command handlers, and checks what the feed builds.
#![cfg(feature = "render")]

use bevy::prelude::*;
use noesis_viz::scene::{self, Cmd, Host};
use serde_json::Value;
use std::cell::RefCell;
use std::rc::Rc;

#[derive(Default)]
struct Seen {
    signs: Vec<String>,
    ready: bool,
    crew_ready: Vec<bool>,
    crew_grids: Vec<String>,
}

struct TestHost(Rc<RefCell<Seen>>);
impl Host for TestHost {
    fn pick(&self, _json: Option<&str>) {}
    fn focus_label(&self, _label: &str) {}
    fn focus_grid(&self, _name: &str) {}
    fn sign(&self, text: &str, _hex: u32) -> (u32, u32, Vec<u8>) {
        self.0.borrow_mut().signs.push(text.into());
        (4, 1, vec![255; 16])
    }
    fn label(&self, text: &str, _size: u32, _css: &str) -> (u32, u32, Vec<u8>) {
        self.0.borrow_mut().signs.push(format!("label:{text}"));
        (3, 1, vec![255; 12])
    }
    fn ready(&self) {
        self.0.borrow_mut().ready = true;
    }
    fn crew_ready(&self, ok: bool) {
        self.0.borrow_mut().crew_ready.push(ok);
    }
    fn crew_grid(&self, name: &str) {
        self.0.borrow_mut().crew_grids.push(name.into());
    }
}

fn headless(seen: Rc<RefCell<Seen>>) -> App {
    let mut app = App::new();
    app.add_plugins((
        MinimalPlugins,
        AssetPlugin::default(),
        TransformPlugin,
        bevy::input::InputPlugin,
        WindowPlugin { primary_window: Some(Window::default()), exit_condition: bevy::window::ExitCondition::DontExit, close_when_requested: false, ..default() },
    ));
    app.init_asset::<Mesh>().init_asset::<StandardMaterial>().init_asset::<Image>();
    scene::install(&mut app, Box::new(TestHost(seen)));
    app
}

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/layout-parity.json")).unwrap()
}

#[test]
fn scene_runs_and_builds_the_feed() {
    let seen = Rc::new(RefCell::new(Seen::default()));
    let mut app = headless(seen.clone());
    for _ in 0..4 {
        app.update();
    }
    assert!(seen.borrow().ready, "ready is reported after a few frames");
    // Before any feed: the core egg and the two forming Grids can be picked.
    assert_eq!(scene::pickable_ids(app.world_mut()), vec!["genesis:government_quarter:0001", "mars:grid:empty", "moon:grid:empty"]);

    let f = fixture();
    let parcels = f["parcels"].to_string();
    let modules = f["layout"].as_array().unwrap().len();
    scene::push(Cmd::Parcels(parcels.clone()));
    app.update();
    app.update();
    assert_eq!(scene::pickable_ids(app.world_mut()).len(), modules + 3, "one pickable module per placed parcel");
    app.update();
    let stats = scene::STATS.with(|s| *s.borrow());
    assert_eq!((stats.0, stats.1), (f["parcels"].as_array().unwrap().len(), modules), "stats: parcels held, modules built");

    // A second feed replaces the modules (no duplicates).
    scene::push(Cmd::Parcels(parcels));
    app.update();
    app.update();
    assert_eq!(scene::pickable_ids(app.world_mut()).len(), modules + 3);

    // Objects, zones, focus, pulses, pause/resume, Earth pixels: none may panic.
    scene::push(Cmd::Objects(r#"[{"object_id":"obj-1","function_type":"energy","physics_spec":{"altitude_km":400}},{"object_id":"obj-2"}]"#.into()));
    scene::push(Cmd::Zones(r#"[{"zone_id":"government_quarter","label":"Senate Hill","kind":"civic"},{"zone_id":"residential","label":"Residential","kind":"home"},{"zone_id":"harbor","label":"Harbor","kind":"business"}]"#.into()));
    scene::push(Cmd::Focus("Moon".into()));
    scene::push(Cmd::Pulse(Some("obj-1".into())));
    scene::push(Cmd::Pulse(None));
    scene::push(Cmd::Earth(2, 1, vec![9; 8]));
    scene::push(Cmd::Paused(true));
    scene::push(Cmd::Paused(false));
    for _ in 0..5 {
        app.update();
    }
    let ids = scene::pickable_ids(app.world_mut());
    assert!(ids.contains(&"obj-1".to_string()) && ids.contains(&"obj-2".to_string()));
    assert!(seen.borrow().signs.iter().any(|s| s == "SENATE HILL"), "a relabelled zone gets a new sign");
    // Zones dropped by the Polis (infrastructure, business, shopping, manufacture) hide their signs.
    let shown = scene::visible_signs(app.world_mut());
    assert!(shown > 0);

    // Bad input is ignored, not fatal.
    scene::push(Cmd::Parcels("not json".into()));
    scene::push(Cmd::Zones("[1,2]".into()));
    scene::push(Cmd::Earth(10, 10, vec![0; 3]));
    app.update();
    assert_eq!(scene::pickable_ids(app.world_mut()).len(), modules + 3 + 2);
}

fn district_lots(f: &Value, zone: &str) -> String {
    f["district"]["zones"].as_array().unwrap().iter().find(|z| z["zone"] == zone).unwrap()["lots"].to_string()
}

fn dstats() -> (bool, usize, usize) {
    noesis_viz::district::DSTATS.with(|s| *s.borrow())
}

fn active_cameras(app: &mut App) -> usize {
    let mut q = app.world_mut().query::<&Camera>();
    q.iter(app.world()).filter(|c| c.is_active).count()
}

#[test]
fn district_opens_draws_and_closes() {
    let seen = Rc::new(RefCell::new(Seen::default()));
    let mut app = headless(seen.clone());
    for _ in 0..3 {
        app.update();
    }
    let f = fixture();
    let harbor = district_lots(&f, "harbor");
    let n = serde_json::from_str::<Vec<Value>>(&harbor).unwrap().len();

    scene::push(Cmd::DistrictOpen(0x3fa6bd));
    scene::push(Cmd::DistrictLots(harbor.clone()));
    scene::push(Cmd::DistrictNous(r#"[{"did":"did:noesis:a1","name":"Hermes","color":16737095,"asleep":false},{"did":"did:noesis:b2","name":"Sophia","color":13434726,"asleep":true}]"#.into()));
    app.update();
    app.update();
    assert_eq!(dstats(), (true, n, 2), "open, every lot placed, two Nous");
    assert_eq!(active_cameras(&mut app), 1, "one camera draws");
    assert!(noesis_viz::district::camera_active(app.world_mut()), "and it is the district's");
    assert!(seen.borrow().signs.iter().any(|s| s == "label:Hermes"), "names are drawn by the page");

    // A Nous acts, a lot flashes, one Nous leaves (it walks off, then is gone).
    scene::push(Cmd::DistrictAct("did:noesis:a1".into(), "⇄".into()));
    scene::push(Cmd::DistrictPulse(Some("x:home".into())));
    scene::push(Cmd::DistrictPulse(Some("not-here".into())));
    scene::push(Cmd::DistrictNous(r#"[{"did":"did:noesis:a1","name":"Hermes","color":16737095,"asleep":false}]"#.into()));
    for _ in 0..400 {
        app.update();
    }
    assert!(seen.borrow().signs.iter().any(|s| s == "label:⇄"));
    // Time in the headless app barely moves, so the leaver may still be walking; it must not have duplicated.
    assert!(dstats().2 <= 2);

    // New lots replace the old ones; bad input is ignored.
    scene::push(Cmd::DistrictLots(district_lots(&f, "residential")));
    scene::push(Cmd::DistrictLots("nope".into()));
    scene::push(Cmd::DistrictNous("[1]".into()));
    app.update();
    app.update();
    let residential = serde_json::from_str::<Vec<Value>>(&district_lots(&f, "residential")).unwrap().len();
    assert_eq!(dstats().1, residential);

    // Closing puts the station's camera back and leaves nothing of the district.
    scene::push(Cmd::DistrictClose);
    app.update();
    app.update();
    assert_eq!(dstats(), (false, 0, 0));
    assert_eq!(active_cameras(&mut app), 1, "one camera draws");
    assert!(!noesis_viz::district::camera_active(app.world_mut()), "and it is the station's");
    // Reopening works, and district commands while closed do nothing.
    scene::push(Cmd::DistrictLots(harbor.clone()));
    app.update();
    assert_eq!(dstats().1, 0);
    scene::push(Cmd::DistrictOpen(0x5a84c4));
    scene::push(Cmd::DistrictLots(harbor));
    app.update();
    app.update();
    assert_eq!(dstats(), (true, n, 0));
}

/// Directional lights that draw (WebGL2 draws only one: regression, the crew sun was dropped for the station's).
fn lit_suns(app: &mut App) -> usize {
    let mut q = app.world_mut().query::<(&DirectionalLight, &Visibility)>();
    q.iter(app.world()).filter(|(_, v)| **v != Visibility::Hidden).count()
}

/// Crew-view meshes (render layer 2) and how many of their materials could still glint in the sun.
fn crew_shine(app: &mut App) -> (usize, usize) {
    let crew = bevy::camera::visibility::RenderLayers::layer(2);
    let mut q = app.world_mut().query::<(&MeshMaterial3d<StandardMaterial>, &bevy::camera::visibility::RenderLayers)>();
    let handles: Vec<_> = q.iter(app.world()).filter(|(_, l)| **l == crew).map(|(m, _)| m.0.clone()).collect();
    let mats = app.world().resource::<Assets<StandardMaterial>>();
    let shiny = handles
        .iter()
        .filter_map(|h| mats.get(h))
        .filter(|m| !m.unlit && (m.reflectance > 0.0 || m.metallic > 0.0 || m.perceptual_roughness < 1.0))
        .count();
    (handles.len(), shiny)
}

fn cstats() -> (bool, usize, usize, usize, usize) {
    noesis_viz::crew::CSTATS.with(|s| *s.borrow())
}

fn crew_genesis() -> String {
    let f: Value = serde_json::from_str(include_str!("../fixtures/crew-parity.json")).unwrap();
    f["genesis"]["model"].to_string()
}

#[test]
fn crew_grid_opens_draws_picks_and_closes() {
    let seen = Rc::new(RefCell::new(Seen::default()));
    let mut app = headless(seen.clone());
    for _ in 0..3 {
        app.update();
    }
    // A refused model keeps the crew view closed and says so (the page then falls back).
    scene::push(Cmd::CrewModel("not json".into()));
    app.update();
    assert!(!noesis_viz::crew::camera_active(app.world_mut()));
    assert_eq!(seen.borrow().crew_ready, vec![false]);

    scene::push(Cmd::CrewModel(crew_genesis()));
    for _ in 0..3 {
        app.update();
    }
    assert_eq!(cstats(), (true, 6, 52, 12, 2291), "open: 6 wings, a cell per parcel, 12 spokes, every block");
    assert_eq!(lit_suns(&mut app), 1, "one directional light draws (WebGL2's limit): the crew view's sun");
    let (lit, shiny) = crew_shine(&mut app);
    assert!(lit > 0, "the crew view draws lit surfaces");
    assert_eq!(shiny, 0, "no specular shine: every crew surface is matte (operator 2026-12-10)");
    assert_eq!(noesis_viz::crew::labels(app.world_mut()), 11, "a label per spine section (4), the hub, and each wing (6)");
    // camera presets: known names are taken; anything else is the overview
    for (name, want) in [("spine", "spine"), ("earth", "earth"), ("wing", "wing"), ("wing:C", "wing:C"), ("wing:Z", "overview"), ("wing:", "overview"), ("dock", "dock"), ("nowhere", "overview"), ("overview", "overview")] {
        scene::push(Cmd::CrewCamera(name.into()));
        app.update();
        assert_eq!(noesis_viz::crew::camera_preset(app.world_mut()), want);
    }
    // labels on / off, from the page
    for _ in 0..3 {
        app.update();
    }
    let shown = noesis_viz::crew::labels_shown(app.world_mut());
    eprintln!("[scene_smoke] crew labels shown at the overview: {shown} of 11");
    assert!(shown >= 1 && shown <= 11, "the top label shows, crowded ones may not ({shown})");
    scene::push(Cmd::CrewLabels(false));
    app.update();
    app.update();
    assert_eq!(noesis_viz::crew::labels_shown(app.world_mut()), 0, "Labels off: none");
    scene::push(Cmd::CrewLabels(true));
    app.update();
    app.update();
    assert_eq!(noesis_viz::crew::labels_shown(app.world_mut()), shown, "on again: the same ones (a still camera does not flicker)");
    // P-MAPCTL-03 in the app: the map's arrows (crew_pan) end a preset's ease, move the view one step
    // sideways (← looks left, ↑ looks up), and the opposite arrow comes back
    scene::push(Cmd::CrewPan(0.0, 0.0));
    app.update();
    assert!(noesis_viz::crew::camera_goal(app.world_mut()).is_none(), "an arrow ends the preset's ease");
    let (az, el, dist, t0) = noesis_viz::crew::camera_view(app.world_mut());
    for (dx, dy, on_up, sign) in [(40.0, 0.0, false, -1.0f32), (-40.0, 0.0, false, 1.0), (0.0, 40.0, true, 1.0), (0.0, -40.0, true, -1.0)] {
        scene::push(Cmd::CrewPan(dx, dy));
        app.update();
        let (az2, el2, dist2, t1) = noesis_viz::crew::camera_view(app.world_mut());
        // only the viewer's slow idle drift turns it (0.02 rad/s)
        assert!((el2, dist2) == (el, dist) && (az2 - az).abs() < 0.01, "an arrow neither turns nor zooms");
        let (dir, right, up) = noesis_viz::camera_input::screen_axes(az2, el2);
        let (dir, axis) = (Vec3::from(dir), Vec3::from(if on_up { up } else { right }));
        let step = t1 - t0;
        assert!(step.dot(dir).abs() < 1e-3 * step.length().max(1.0), "sideways only: {step:?}");
        assert!(step.dot(axis) * sign > 0.0, "({dx}, {dy}) moves the view its way: {step:?}");
        scene::push(Cmd::CrewPan(-dx, -dy));
        app.update();
        let back = noesis_viz::crew::camera_view(app.world_mut()).3;
        assert!(back.distance(t0) < 1e-3 * dist, "the opposite arrow comes back: {back:?} vs {t0:?}");
    }
    assert_eq!(noesis_viz::crew::detail_meshes(app.world_mut()), 14,"the structure detail: one merged mesh per (primitive, finish) in use");
    assert_eq!(active_cameras(&mut app), 1, "one camera draws");
    assert!(noesis_viz::crew::camera_active(app.world_mut()), "and it is the crew view's");
    // Ready is reported only after the crew view was built and drew (not the ring scene's first frame).
    assert_eq!(seen.borrow().crew_ready, vec![false, true]);
    // A click on the side of a parcel picks that parcel (the side faces the camera there).
    for id in ["A-01-d1", "B-04-d1", "F-04-d1"] {
        assert_eq!(noesis_viz::crew::pick_through(app.world_mut(), id).as_deref(), Some(id));
    }

    // The click path on the real, turned root: world ray → root inverse → +xm → nearest hit.
    noesis_viz::crew::set_turn(app.world_mut(), 1.1);
    app.update();
    app.update();
    let f: Value = serde_json::from_str(include_str!("../fixtures/crew-parity.json")).unwrap();
    let cell = &f["genesis"]["layout"]["parcels"][0];
    let corner = |k: usize| -> [f64; 3] { let c = &cell["corners"][k]; [c[0].as_f64().unwrap(), c[1].as_f64().unwrap(), c[2].as_f64().unwrap()] };
    // the middle of the cell's +x side: corners 4..7 are the +W/2 face
    let mid = (4..8).map(corner).fold([0.0; 3], |a, c| [a[0] + c[0] / 4.0, a[1] + c[1] / 4.0, a[2] + c[2] / 4.0]);
    let at = noesis_viz::crew::station_to_world(app.world_mut(), mid).unwrap();
    let side_dir = noesis_viz::crew::station_to_world(app.world_mut(), [mid[0] + 1.0, mid[1], mid[2]]).unwrap() - at;
    let from = at + side_dir.normalize() * 60.0;
    assert_eq!(noesis_viz::crew::pick_world_ray(app.world_mut(), from, (at - from).normalize()).as_deref(), Some("A-01-d1"));
    // the same parcel from the far side of the station: the hub is in the way
    let far = noesis_viz::crew::station_to_world(app.world_mut(), [mid[0], -3.0 * mid[1], -3.0 * mid[2]]).unwrap();
    assert_eq!(noesis_viz::crew::pick_world_ray(app.world_mut(), far, (at - far).normalize()), None);

    // The Genesis with its plant modules (crew plan C): a cell per room, the 12 P rooms among them, and a
    // click on a module's side picks the room of that deck.
    let plant: Value = serde_json::from_str(include_str!("../fixtures/crew-parity.json")).unwrap();
    scene::push(Cmd::CrewModel(plant["genesisPlant"]["model"].to_string()));
    for _ in 0..3 {
        app.update();
    }
    let rooms = plant["genesisPlant"]["model"]["parcels"].as_array().unwrap().len();
    assert_eq!(cstats().2, rooms, "a cell per room, the plant's 12 included");
    for id in ["P-01-d1", "P-02-d2", "P-03-d3", "P-04-d1", "A-01-d1"] {
        assert_eq!(noesis_viz::crew::pick_through(app.world_mut(), id).as_deref(), Some(id));
    }

    // A second model replaces the first (no duplicates), and closing puts the ring station back.
    scene::push(Cmd::CrewModel(crew_genesis()));
    app.update();
    app.update();
    assert_eq!(cstats().2, 52);
    scene::push(Cmd::CrewClose);
    app.update();
    app.update();
    assert_eq!(cstats(), (false, 0, 0, 0, 0));
    assert_eq!(active_cameras(&mut app), 1);
    assert!(!noesis_viz::crew::camera_active(app.world_mut()), "the station's camera draws again");
    assert_eq!(lit_suns(&mut app), 1, "and the station's sun is back");
}

/// The Moon and Mars Grids on the crew view (forming, awaiting charter): drawn far above the station,
/// outside the overview's frame, reached by the page's Grid buttons; a click on one is never a parcel.
#[test]
fn crew_view_shows_the_forming_grids() {
    use noesis_viz::crew::{self, ORIGIN};
    use noesis_viz::crew_grids::{Click, GridTarget};
    let seen = Rc::new(RefCell::new(Seen::default()));
    let mut app = headless(seen.clone());
    for _ in 0..3 {
        app.update();
    }
    scene::push(Cmd::CrewModel(crew_genesis()));
    for _ in 0..3 {
        app.update();
    }
    let forming = crew::forming(app.world_mut());
    assert_eq!(forming.iter().map(|f| f.grid).collect::<Vec<_>>(), vec![GridTarget::Moon, GridTarget::Mars]);
    {
        let signs = &seen.borrow().signs;
        for s in ["MOON GRID", "MARS GRID"] {
            assert!(signs.iter().any(|t| t == s), "sign {s}");
        }
        assert_eq!(signs.iter().filter(|t| *t == "FORMING · AWAITING CHARTER").count(), 2);
        assert!(!signs.iter().any(|t| t.contains("BUILT")), "nothing says built");
    }
    assert_eq!(crew::forming_signs_shown(app.world_mut()), 4);
    scene::push(Cmd::CrewLabels(false));
    app.update();
    app.update();
    assert_eq!(crew::forming_signs_shown(app.world_mut()), 0, "Labels off: their signs too");
    scene::push(Cmd::CrewLabels(true));
    app.update();
    app.update();
    assert_eq!(crew::forming_signs_shown(app.world_mut()), 4);

    // The Genesis overview is unchanged: at every azimuth the slow drift reaches, on a wide and a phone
    // screen, no forming Grid, sign or corridor dash is inside its frame.
    let model: noesis_viz::crew_layout::CrewModel = serde_json::from_str(&crew_genesis()).unwrap();
    let l = noesis_viz::crew_layout::layout_crew(&model);
    let ext = l.ext as f32;
    let (az0, el, dist, at, _) = crew::preset(&l, "overview");
    let target = ORIGIN + Vec3::new((at[0] - l.xm) as f32, at[1] as f32, at[2] as f32);
    let mut pts: Vec<(Vec3, f32)> = forming.iter().map(|f| (f.centre, f.radius)).collect();
    for f in &forming {
        pts.push((f.centre + Vec3::Y * f.radius, 0.0)); // the signs, above each skeleton
    }
    pts.extend(crew::forming_corridor(ext).into_iter().map(|p| (p, 0.0)));
    let tan_v = (42.0f32.to_radians() / 2.0).tan();
    for aspect in [16.0f32 / 9.0, 0.46] {
        let dk = dist * (1.3 / aspect).max(1.0);
        for i in 0..72 {
            let az = az0 + i as f32 / 72.0 * std::f32::consts::TAU;
            let eye = target + Vec3::new(dk * el.cos() * az.sin(), dk * el.sin(), dk * el.cos() * az.cos());
            let rot = Transform::from_translation(eye).looking_at(target, Vec3::Y).rotation.inverse();
            for &(p, r) in &pts {
                let q = rot * (p - eye); // camera space: looking down −z
                let depth = -q.z;
                let pad = r / q.length().max(1e-3) * 1.5;
                let inside = depth > 0.0 && (q.y / depth).abs() < tan_v + pad && (q.x / depth).abs() < tan_v * aspect + pad;
                assert!(!inside, "aspect {aspect}, az {az}: {p:?} (r {r}) is in the overview's frame");
            }
        }
    }
    // Never in front of Genesis in a Genesis view: the camera stays within 10 extents (the wheel's limit) of a
    // target at most an extent and a half from the station's centre; every forming Grid lies beyond that.
    for f in &forming {
        assert!(f.centre.distance(ORIGIN) - f.radius > 11.5 * ext, "{:?} too near", f.grid);
    }
    // seen from Genesis, the Moon does not hide Mars (both can be seen and clicked)
    let (m, r) = (&forming[0], &forming[1]);
    let sep = (m.centre - ORIGIN).angle_between(r.centre - ORIGIN);
    let ang = |f: &crew::Forming| (f.radius / f.centre.distance(ORIGIN)).asin();
    assert!(sep > ang(m) + ang(r), "Moon and Mars overlap as seen from Genesis");

    // The page's Grid buttons: only genesis, moon or mars move the camera; anything else leaves it.
    for (name, want) in [("moon", "moon"), ("venus", "moon"), ("Moon", "moon"), ("mars", "mars"), ("", "mars"), ("genesis", "overview")] {
        scene::push(Cmd::CrewGrid(name.into()));
        app.update();
        assert_eq!(crew::camera_preset(app.world_mut()), want, "after {name:?}");
    }
    scene::push(Cmd::CrewGrid("mars".into()));
    app.update();
    assert_eq!(crew::aim(app.world_mut()), GridTarget::Mars);
    // a name that is not a Grid does not touch the camera at all (not even to re-aim it after a drag)
    crew::drop_goal(app.world_mut());
    for name in ["venus", "MARS", "overview"] {
        scene::push(Cmd::CrewGrid(name.into()));
        app.update();
        assert!(crew::camera_goal(app.world_mut()).is_none(), "{name:?} moved the camera");
    }
    scene::push(Cmd::CrewGrid("moon".into()));
    app.update();
    assert!(crew::camera_goal(app.world_mut()).is_some());
    // a Genesis preset brings the camera back to Genesis
    scene::push(Cmd::CrewCamera("spine".into()));
    app.update();
    assert_eq!(crew::aim(app.world_mut()), GridTarget::Genesis);

    // Clicks: straight at a forming Grid from Genesis's side is that Grid; a parcel's side click stays the parcel.
    for f in &forming {
        let from = ORIGIN + (f.centre - ORIGIN).normalize() * 2.0 * ext;
        assert_eq!(crew::click_world_ray(app.world_mut(), from, (f.centre - from).normalize()), Click::Grid(f.grid));
        // the same Grid, but through Genesis: meant for Genesis
        let behind = ORIGIN - (f.centre - ORIGIN).normalize() * 4.0 * ext;
        assert_ne!(crew::click_world_ray(app.world_mut(), behind, (f.centre - behind).normalize()), Click::Grid(f.grid));
    }
    for id in ["A-01-d1", "B-04-d1"] {
        assert_eq!(crew::pick_through(app.world_mut(), id).as_deref(), Some(id));
    }
    assert!(seen.borrow().crew_grids.is_empty(), "no click was made, so the page heard of none");
}

/// The operations ring's tube holds the Civic Center (builder model/src/hall.ts: centre circle 48 × RS,
/// tube radius 9 × RS; Genesis RS = 1). The outline's ring must be that thick, at the middle of its section.
#[test]
fn operations_ring_tube_is_thick_enough_for_the_civic_center() {
    use noesis_viz::crew_layout::{layout_crew, pick_scene, CrewModel, Occluder};
    let model: CrewModel = serde_json::from_str(&crew_genesis()).unwrap();
    let scene = pick_scene(&layout_crew(&model));
    let ring: Vec<f64> = scene
        .occluders
        .iter()
        .filter_map(|o| match o {
            Occluder::Capsule(a, b, r) if (a[0] - 325.0).abs() < 1e-9 && (b[0] - 325.0).abs() < 1e-9 && ((a[1] * a[1] + a[2] * a[2]).sqrt() - 48.0).abs() < 1e-6 => Some(*r),
            _ => None,
        })
        .collect();
    assert!(ring.len() >= 8, "the ring's outline has {} pieces", ring.len());
    assert!(ring.iter().all(|r| (*r - 9.0).abs() < 1e-9), "ring tube radii {ring:?}");
    // the Civic Center's room: floor 49.4 m from the axis, 4.5 m high, 14 m wide, 26 m long; all inside the tube
    let far = (49.4f64 * 49.4 + 13.0 * 13.0).sqrt() - 48.0;
    assert!((7.0f64 * 7.0 + far * far).sqrt() <= 9.0 - 1.0 && (7.0f64 * 7.0 + (48.0 - 44.9) * (48.0 - 44.9)).sqrt() <= 9.0 - 1.0);
}

/// D-V3-48: the "dock" preset looks at the spine's +x end (the arrival dock and the Immigration Center),
/// from the dock's side, closer than the overview.
#[test]
fn dock_preset_faces_the_arrival_end() {
    let model: noesis_viz::crew_layout::CrewModel = serde_json::from_str(&crew_genesis()).unwrap();
    let l = noesis_viz::crew_layout::layout_crew(&model);
    let (az, _el, dist, at, follow) = noesis_viz::crew::preset(&l, "dock");
    let (_, _, overview_dist, _, _) = noesis_viz::crew::preset(&l, "overview");
    assert_eq!(at, [l.x1, 0.0, 0.0], "the target is the spine's +x end");
    assert!(l.x1 > l.xm, "the +x end lies past the station's middle");
    assert!(az.sin() > 0.9, "the camera sits on the +x side (az {az})");
    assert!(dist < overview_dist && dist > 0.0, "closer than the overview ({dist} vs {overview_dist})");
    assert!(!follow);
}

/// Operator 2026-12-09 ("add close presets for every wing"): "wing:<id>" looks at that wing and follows it, as
/// near as "wing" is to the first; a name that is no wing of this Grid is the overview. Generated names, 1,000 cases.
#[test]
fn every_wing_has_a_close_preset() {
    use proptest::prelude::*;
    let model: noesis_viz::crew_layout::CrewModel = serde_json::from_str(&crew_genesis()).unwrap();
    let l = noesis_viz::crew_layout::layout_crew(&model);
    let overview = noesis_viz::crew::preset(&l, "overview");
    assert_eq!(l.wings.len(), 6);
    assert_eq!(noesis_viz::crew::preset(&l, "wing"), noesis_viz::crew::preset(&l, &format!("wing:{}", l.wings[0].id)), "\"wing\" is the first wing");
    for (i, w) in l.wings.iter().enumerate() {
        let (az, el, dist, at, follow) = noesis_viz::crew::preset(&l, &format!("wing:{}", w.id));
        assert_eq!(at, noesis_viz::crew::wing_center(&l, i), "wing {} is looked at", w.id);
        assert!(follow && dist >= 120.0 && dist < overview.2, "wing {}: followed, nearer than the overview", w.id);
        assert_eq!((az, el), (0.7, 0.2));
        for (j, o) in l.wings.iter().enumerate() {
            assert!(i == j || noesis_viz::crew::wing_center(&l, j) != at, "wings {} and {} share a target", w.id, o.id);
        }
    }
    let ids: Vec<String> = l.wings.iter().map(|w| w.id.clone()).collect();
    let mut runner = proptest::test_runner::TestRunner::new(ProptestConfig::with_cases(1000));
    runner
        .run(&prop_oneof![".*", "wing:.*", "[A-Fa-f]", "wing[A-F]", "wing: ?[A-F] ?"], |name| {
            let wing = name.strip_prefix("wing:").is_some_and(|id| ids.iter().any(|w| w == id)) || name == "wing";
            let fixed = matches!(name.as_str(), "spine" | "earth" | "dock");
            prop_assert_eq!(noesis_viz::crew::wing_index(&l, &name).is_some(), wing);
            if !wing && !fixed {
                prop_assert_eq!(noesis_viz::crew::preset(&l, &name), overview);
            }
            Ok(())
        })
        .unwrap();
}
