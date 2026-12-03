//! The page's handle on the Bevy scene (wasm-bindgen). One app per page: winit can build
//! its event loop only once, so `start` runs the app the first time and later calls only
//! swap the callbacks (a remount of the React map). `dashboard/src/components/worldmap/
//! orbital-bevy.ts` wraps this into the same `OrbitalHandle` the three.js scene returns.

use crate::scene::{self, Cmd, Host};
use js_sys::{Function, Reflect, Uint8Array};
use std::cell::{Cell, RefCell};
use wasm_bindgen::prelude::*;

#[derive(Default)]
struct Callbacks {
    on_pick: Option<Function>,
    on_focus_label: Option<Function>,
    on_focus_grid: Option<Function>,
    render_sign: Option<Function>,
    render_label: Option<Function>,
    on_ready: Option<Function>,
    on_fatal: Option<Function>,
    on_crew_pick: Option<Function>,
    on_crew_ready: Option<Function>,
    on_crew_grid: Option<Function>,
}

thread_local! {
    static CB: RefCell<Callbacks> = RefCell::new(Callbacks::default());
    static STARTED: Cell<bool> = const { Cell::new(false) };
    static READY: Cell<bool> = const { Cell::new(false) };
    static FATAL: Cell<bool> = const { Cell::new(false) };
}

fn call1(f: &Option<Function>, arg: JsValue) {
    if let Some(f) = f {
        let _ = f.call1(&JsValue::NULL, &arg);
    }
}

struct WebHost;

impl Host for WebHost {
    fn pick(&self, json: Option<&str>) {
        let arg = json.and_then(|j| js_sys::JSON::parse(j).ok()).unwrap_or(JsValue::NULL);
        CB.with(|c| call1(&c.borrow().on_pick, arg));
    }
    fn focus_label(&self, label: &str) {
        CB.with(|c| call1(&c.borrow().on_focus_label, label.into()));
    }
    fn focus_grid(&self, name: &str) {
        CB.with(|c| call1(&c.borrow().on_focus_grid, name.into()));
    }
    fn sign(&self, text: &str, hex: u32) -> (u32, u32, Vec<u8>) {
        CB.with(|c| {
            let Some(f) = c.borrow().render_sign.clone() else { return (1, 1, vec![0; 4]) };
            let Ok(img) = f.call2(&JsValue::NULL, &text.into(), &JsValue::from(hex)) else { return (1, 1, vec![0; 4]) };
            let num = |k: &str| Reflect::get(&img, &k.into()).ok().and_then(|v| v.as_f64()).unwrap_or(1.0) as u32;
            let data = Reflect::get(&img, &"data".into()).map(|d| Uint8Array::new(&d).to_vec()).unwrap_or_default();
            (num("width"), num("height"), data)
        })
    }
    fn label(&self, text: &str, size: u32, css_color: &str) -> (u32, u32, Vec<u8>) {
        CB.with(|c| {
            let Some(f) = c.borrow().render_label.clone() else { return (1, 1, vec![0; 4]) };
            let Ok(img) = f.call3(&JsValue::NULL, &text.into(), &JsValue::from(size), &css_color.into()) else { return (1, 1, vec![0; 4]) };
            let num = |k: &str| Reflect::get(&img, &k.into()).ok().and_then(|v| v.as_f64()).unwrap_or(1.0) as u32;
            let data = Reflect::get(&img, &"data".into()).map(|d| Uint8Array::new(&d).to_vec()).unwrap_or_default();
            (num("width"), num("height"), data)
        })
    }
    fn ready(&self) {
        READY.with(|r| r.set(true));
        CB.with(|c| call1(&c.borrow().on_ready, JsValue::TRUE));
    }
    fn crew_pick(&self, id: Option<&str>) {
        let arg = id.map(JsValue::from).unwrap_or(JsValue::NULL);
        CB.with(|c| call1(&c.borrow().on_crew_pick, arg));
    }
    fn crew_ready(&self, ok: bool) {
        CB.with(|c| call1(&c.borrow().on_crew_ready, JsValue::from(ok)));
    }
    fn crew_grid(&self, name: &str) {
        CB.with(|c| call1(&c.borrow().on_crew_grid, name.into()));
    }
}

/// Start the scene in the canvas matching `selector` (first call), or re-attach the
/// callbacks (later calls). `callbacks` = { onPick, onFocusLabel, onFocusGrid, renderSign, renderLabel, onReady, onFatal, onCrewPick, onCrewReady }.
#[wasm_bindgen]
pub fn start(selector: String, callbacks: JsValue) {
    let get = |k: &str| Reflect::get(&callbacks, &k.into()).ok().and_then(|v| v.dyn_into::<Function>().ok());
    CB.with(|c| {
        *c.borrow_mut() = Callbacks { on_pick: get("onPick"), on_focus_label: get("onFocusLabel"), on_focus_grid: get("onFocusGrid"), render_sign: get("renderSign"), render_label: get("renderLabel"), on_ready: get("onReady"), on_fatal: get("onFatal"), on_crew_pick: get("onCrewPick"), on_crew_ready: get("onCrewReady"), on_crew_grid: get("onCrewGrid") };
    });
    if FATAL.with(|f| f.get()) {
        CB.with(|c| call1(&c.borrow().on_fatal, "the Bevy scene stopped earlier on this page".into()));
        return;
    }
    if STARTED.with(|s| s.replace(true)) {
        scene::push(Cmd::Paused(false));
        if READY.with(|r| r.get()) {
            CB.with(|c| call1(&c.borrow().on_ready, JsValue::TRUE));
        }
        return;
    }
    // A panic stops the app for good: tell the page, so it can put the three.js scene back.
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        prev(info);
        FATAL.with(|f| f.set(true));
        CB.with(|c| {
            if let Ok(c) = c.try_borrow() {
                call1(&c.on_fatal, info.to_string().into());
            }
        });
    }));
    scene::build_app(Box::new(WebHost), Some(selector)).run();
}

#[wasm_bindgen]
pub fn set_parcels(json: String) {
    scene::push(Cmd::Parcels(json));
}
#[wasm_bindgen]
pub fn set_zones(json: String) {
    scene::push(Cmd::Zones(json));
}
#[wasm_bindgen]
pub fn set_objects(json: String) {
    scene::push(Cmd::Objects(json));
}
#[wasm_bindgen]
pub fn focus_grid(name: String) {
    scene::push(Cmd::Focus(name));
}
#[wasm_bindgen]
pub fn pulse(parcel_id: Option<String>) {
    scene::push(Cmd::Pulse(parcel_id));
}
#[wasm_bindgen]
pub fn set_earth(width: u32, height: u32, rgba: Vec<u8>) {
    scene::push(Cmd::Earth(width, height, rgba));
}
/// NASA's city lights at night (equirectangular RGBA8), for the crew view's Earth.
#[wasm_bindgen]
pub fn set_earth_night(width: u32, height: u32, rgba: Vec<u8>) {
    scene::push(Cmd::CrewEarthNight(width, height, rgba));
}
/// Stop drawing (the map was unmounted) or start again.
#[wasm_bindgen]
pub fn set_paused(paused: bool) {
    if paused {
        CB.with(|c| *c.borrow_mut() = Callbacks::default());
    }
    scene::push(Cmd::Paused(paused));
}

/// Counts for checks: `{ parcels, modules, pickables, frames }`.
#[wasm_bindgen]
pub fn stats() -> String {
    scene::STATS.with(|s| {
        let (parcels, modules, pickables, frames) = *s.borrow();
        format!(r#"{{"parcels":{parcels},"modules":{modules},"pickables":{pickables},"frames":{frames}}}"#)
    })
}

/// Open the district level for a zone drawn in `accent` (0xRRGGBB).
#[wasm_bindgen]
pub fn district_open(accent: u32) {
    scene::push(Cmd::DistrictOpen(accent));
}
#[wasm_bindgen]
pub fn district_close() {
    scene::push(Cmd::DistrictClose);
}
/// The district's lots as district-layout.ts places them (JSON array).
#[wasm_bindgen]
pub fn district_lots(json: String) {
    scene::push(Cmd::DistrictLots(json));
}
/// The Nous in the district (JSON array of { did, name, color, asleep }).
#[wasm_bindgen]
pub fn district_nous(json: String) {
    scene::push(Cmd::DistrictNous(json));
}
#[wasm_bindgen]
pub fn district_act(did: String, sign: String) {
    scene::push(Cmd::DistrictAct(did, sign));
}
#[wasm_bindgen]
pub fn district_pulse(lot_id: Option<String>) {
    scene::push(Cmd::DistrictPulse(lot_id));
}
/// `{ open, lots, nous }` — for checks.
#[wasm_bindgen]
pub fn district_stats() -> String {
    crate::district::DSTATS.with(|s| {
        let (open, lots, nous) = *s.borrow();
        format!(r#"{{"open":{open},"lots":{lots},"nous":{nous}}}"#)
    })
}

/// Draw the crew-built Grid (D-V3-46) from its model — the JSON `parseCrewModel` gives in
/// dashboard/src/components/worldmap/crew-layout.ts — and switch to its camera. A click on a
/// parcel calls `onCrewPick(id)` (null for empty space). `onCrewReady(true)` follows once the
/// model is built and drawn; `onCrewReady(false)` if the model is refused.
#[wasm_bindgen]
pub fn set_crew_model(json: String) {
    scene::push(Cmd::CrewModel(json));
}
/// Highlight a parcel of the crew view (its crew id), or none.
#[wasm_bindgen]
pub fn crew_select(id: Option<String>) {
    scene::push(Cmd::CrewSelect(id));
}
/// Ease the crew view's camera to a preset: "overview", "spine", "earth", "wing" or "dock" (the arrival
/// dock, D-V3-48); others: overview.
#[wasm_bindgen]
pub fn crew_camera(name: String) {
    scene::push(Cmd::CrewCamera(name));
}
/// Ease the crew view's camera to a Grid: "genesis" (the overview), "moon" or "mars" (forming
/// Grids, awaiting charter); any other name leaves the camera where it is.
#[wasm_bindgen]
pub fn crew_grid(name: String) {
    scene::push(Cmd::CrewGrid(name));
}
/// Show the crew view's name labels (true) or none (false).
#[wasm_bindgen]
pub fn crew_labels(on: bool) {
    scene::push(Cmd::CrewLabels(on));
}
/// Pan the crew view's camera as a pointer drag of (dx, dy) screen pixels, y down: the map's arrow
/// buttons and keys (dashboard map-pan.ts). The world follows the drag (camera_input::pan_offset).
#[wasm_bindgen]
pub fn crew_pan(dx: f32, dy: f32) {
    scene::push(Cmd::CrewPan(dx, dy));
}
/// Leave the crew view (back to the ring station's camera).
#[wasm_bindgen]
pub fn crew_close() {
    scene::push(Cmd::CrewClose);
}
/// `{ open, wings, parcels, spokes, blocks }` — for checks.
#[wasm_bindgen]
pub fn crew_stats() -> String {
    crate::crew::CSTATS.with(|s| {
        let (open, wings, parcels, spokes, blocks) = *s.borrow();
        format!(r#"{{"open":{open},"wings":{wings},"parcels":{parcels},"spokes":{spokes},"blocks":{blocks}}}"#)
    })
}
