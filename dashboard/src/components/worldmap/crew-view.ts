/**
 * Which renderer draws the outside of the crew-built Grid (D-V3-45/46), as a pure step function:
 * Bevy (viz-rs, WASM) once it has mounted, the crew's three.js viewer (the iframe) before that,
 * while a room is open, and for good once Bevy has failed on the page. A click on a parcel in Bevy
 * asks the viewer to open that room only when the viewer listed it as one it can enter.
 *
 * The store (lib/stores/grid-station-store.ts) feeds it events and acts on what it returns.
 * Properties P-CREWVIEW-01…02 (verification/PROPERTIES.md).
 */

export type Renderer = 'starting' | 'bevy' | 'three';

export type OutsideState = {
    renderer: Renderer;
    /** The parcel last clicked in Bevy, if any. */
    picked: string | null;
    /** The room open in the viewer (the map's `inside`), and the rooms it can enter. */
    inside: string | null;
    enterable: readonly string[];
};

export const INITIAL_OUTSIDE: OutsideState = { renderer: 'starting', picked: null, inside: null, enterable: [] };

export type OutsideEvent =
    /** Bevy has drawn its first frames in the page. */
    | { type: 'mounted' }
    /** Bevy cannot run here, or stopped (no WebGL2, the bundle did not load, no frame in time, a panic).
     *  Not sent for a mount that lost to a newer one or whose box has left the page. */
    | { type: 'failed' }
    /** The view's box left the page (the map was unmounted). */
    | { type: 'detached' }
    /** The map's state changed (from the viewer's messages). */
    | { type: 'map'; inside: string | null; enterable: readonly string[] }
    /** A click in Bevy: a parcel's crew id, or empty space. */
    | { type: 'pick'; id: string | null };

/** P-CREWVIEW-01/02: the next state, and the room to ask the viewer to open (or null). */
export function outsideStep(s: OutsideState, e: OutsideEvent): { s: OutsideState; open: string | null } {
    switch (e.type) {
        case 'mounted':
            return { s: s.renderer === 'starting' ? { ...s, renderer: 'bevy' } : s, open: null };
        case 'failed':
            return { s: { ...s, renderer: 'three', picked: null }, open: null };
        case 'detached':
            return { s: s.renderer === 'bevy' ? { ...s, renderer: 'starting', picked: null } : s, open: null };
        case 'map': // a room opening ends the pick that led to it
            return { s: { ...s, inside: e.inside, enterable: e.enterable, picked: e.inside === null ? s.picked : null }, open: null };
        case 'pick': {
            if (!bevyShown(s)) return { s, open: null }; // a click on a hidden canvas is no click
            const open = e.id !== null && s.enterable.includes(e.id) ? e.id : null;
            return { s: { ...s, picked: e.id }, open };
        }
    }
}

/** Bevy's canvas shows exactly when Bevy is mounted and no room is open; otherwise the viewer does. */
export const bevyShown = (s: OutsideState): boolean => s.renderer === 'bevy' && s.inside === null;
