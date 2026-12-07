/**
 * Arrow navigation on the world map (operator 2026-12-02: "left move, right move, top and bottom move").
 * The arrow buttons over the view and the keyboard's arrow keys pan the camera one step per press; holding
 * one repeats the step. A step is a drag of PAN_STEP_PX screen pixels — the crew viewer's own arrow-key step
 * (scene.js PAN_KEY_PX) — handed to whichever renderer draws: Bevy (`crew_pan`, viz-rs camera_input.rs
 * pan_offset) or the crew's three.js viewer (`controls.panBy`). Both take (dx, dy) as a pointer drag
 * (y down), so ← looks further left (the world slides right), ↑ looks further up.
 *
 * P-MAPCTL-03  an arrow moves the view one fixed step its way: ← and → only across the screen, ↑ and ↓
 *              only up and down it, opposite arrows undo each other, and nothing else is an arrow.
 * P-MAPCTL-04  holding an arrow repeats it: one step at the press, then one every PAN_REPEAT_MS once
 *              PAN_DELAY_MS have passed; none after the release (or the window losing focus); pressing
 *              another arrow takes over from the first.
 */

export const PAN_DIRS = ['left', 'right', 'up', 'down'] as const;
export type PanDir = (typeof PAN_DIRS)[number];

/** One press, as a pointer drag in screen pixels. */
export const PAN_STEP_PX = 40;
/** Holding: the wait before repeating, then the time between repeats. */
export const PAN_DELAY_MS = 350;
export const PAN_REPEAT_MS = 70;

/** The drag (dx, dy; y down) one step in `dir` stands for: the world follows the drag, the view goes the other way. */
export function panDrag(dir: PanDir): readonly [number, number] {
    switch (dir) {
        case 'left': return [PAN_STEP_PX, 0];
        case 'right': return [-PAN_STEP_PX, 0];
        case 'up': return [0, PAN_STEP_PX];
        case 'down': return [0, -PAN_STEP_PX];
    }
}

/** The arrow a key is (KeyboardEvent.key), or null. */
export function keyDir(key: unknown): PanDir | null {
    switch (key) {
        case 'ArrowLeft': return 'left';
        case 'ArrowRight': return 'right';
        case 'ArrowUp': return 'up';
        case 'ArrowDown': return 'down';
        default: return null;
    }
}

/**
 * Whether a key press belongs to the map: not with Ctrl, Alt or Meta held (the browser's own shortcuts),
 * and not while typing (an input, a text area, a select, editable text).
 */
export function mapOwnsKey(e: { ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean; target?: unknown }): boolean {
    if (e.ctrlKey || e.altKey || e.metaKey) return false;
    const t = e.target as { tagName?: unknown; isContentEditable?: unknown } | null | undefined;
    if (t && typeof t === 'object') {
        if (t.isContentEditable === true) return false;
        const tag = typeof t.tagName === 'string' ? t.tagName.toUpperCase() : '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;
    }
    return true;
}

/** Steps taken after holding an arrow for `ms` (the press itself is the first). */
export function stepsAfter(ms: number): number {
    if (!(ms >= 0)) return 0;
    if (!Number.isFinite(ms)) return 1;
    return ms < PAN_DELAY_MS ? 1 : 2 + Math.floor((ms - PAN_DELAY_MS) / PAN_REPEAT_MS);
}

/** Runs `f` once after `ms`; returns the cancel. */
export type Schedule = (f: () => void, ms: number) => () => void;

/**
 * The repeat's clock. A hold-to-repeat needs one (pointers send nothing while held still); this is that clock,
 * not a wait for some other event, and every call is cancelled on release.
 */
export const realClock: Schedule = (f, ms) => {
    const id = globalThis.setTimeout(f, ms);
    return () => globalThis.clearTimeout(id);
};

/**
 * The hold-to-repeat of one map (P-MAPCTL-04): at most one arrow is held and at most one timer is set;
 * `release` (pointer up, key up, the window losing focus, the controls leaving the page) clears it.
 */
export class PanHold {
    private held: PanDir | null = null;
    private cancel: (() => void) | null = null;

    constructor(
        private readonly step: (dir: PanDir) => void,
        private readonly schedule: Schedule = realClock,
    ) {}

    /** The arrow held now, if any. */
    get current(): PanDir | null {
        return this.held;
    }

    press(dir: PanDir): void {
        this.release();
        this.held = dir;
        this.step(dir);
        this.cancel = this.schedule(this.tick, PAN_DELAY_MS);
    }

    /** Let go of `dir` (or of whatever is held, with no argument); letting go of another arrow changes nothing. */
    release(dir?: PanDir): void {
        if (dir !== undefined && dir !== this.held) return;
        this.cancel?.();
        this.cancel = null;
        this.held = null;
    }

    private tick = (): void => {
        const dir = this.held;
        if (dir === null) { this.cancel = null; return; }
        this.step(dir);
        this.cancel = this.schedule(this.tick, PAN_REPEAT_MS);
    };
}
