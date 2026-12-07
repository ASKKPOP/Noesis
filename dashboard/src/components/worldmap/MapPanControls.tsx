'use client';

/**
 * The map's arrow pad (map-pan.ts, P-MAPCTL-03/04): four buttons over the view. A press pans one step; holding
 * repeats until let go. The arrow keys are the store's (grid-station-store.ts), on the same hold.
 */

import { type PanDir } from './map-pan';

const LABEL: Record<PanDir, string> = { left: 'Move the map left', right: 'Move the map right', up: 'Move the map up', down: 'Move the map down' };
const GLYPH: Record<PanDir, string> = { left: '←', right: '→', up: '↑', down: '↓' };
const AREA: Record<PanDir, string> = { up: 'u', left: 'l', right: 'r', down: 'd' };

/** `inline`: in the map's side panel (a browser) rather than over the view (the Nous app, which has its own panel). */
export default function MapPanControls({ onPress, onRelease, onStep, inline = false }: { onPress: (dir: PanDir) => void; onRelease: (dir: PanDir) => void; onStep: (dir: PanDir) => void; inline?: boolean }): React.ReactElement {
    const button = (d: PanDir): React.ReactElement => (
        <button
            key={d}
            type="button"
            aria-label={LABEL[d]}
            title={LABEL[d]}
            data-testid={`pan-${d}`}
            style={{ ...S.btn, gridArea: AREA[d] }}
            onPointerDown={(e) => {
                if (e.button > 0) return; // the primary button, a touch or a pen only
                e.preventDefault();
                e.currentTarget.setPointerCapture?.(e.pointerId);
                onPress(d);
            }}
            onPointerUp={() => onRelease(d)}
            onPointerCancel={() => onRelease(d)}
            onLostPointerCapture={() => onRelease(d)}
            // Enter or Space on a focused button: a click with no pointer (detail 0) is one step
            onClick={(e) => { if (e.detail === 0) onStep(d); }}
            onContextMenu={(e) => e.preventDefault()}
        >
            {GLYPH[d]}
        </button>
    );

    return (
        <div role="group" aria-label="Map navigation" data-testid="map-pan" data-inline={inline || undefined} style={inline ? { ...S.pad, ...S.inline } : S.pad}>
            {(['up', 'left', 'right', 'down'] as const).map(button)}
        </div>
    );
}

const S: Record<string, React.CSSProperties> = {
    pad: {
        position: 'absolute',
        right: 'max(12px, env(safe-area-inset-right, 0px))',
        bottom: 'max(12px, env(safe-area-inset-bottom, 0px))',
        zIndex: 5,
        display: 'grid',
        gridTemplateAreas: '". u ." "l . r" ". d ."',
        gridTemplateColumns: 'repeat(3, 44px)',
        gridTemplateRows: 'repeat(3, 44px)',
        gap: 4,
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
    },
    inline: { position: 'static', margin: '8px 0 4px' },
    btn: {
        width: 44,
        height: 44,
        padding: 0,
        borderRadius: 10,
        border: '1px solid #2b3650',
        background: 'rgba(18, 26, 43, 0.82)',
        color: '#e8ecf4',
        font: '600 20px/1 "DM Sans", "Inter Tight", sans-serif',
        cursor: 'pointer',
        touchAction: 'none',
        WebkitTapHighlightColor: 'transparent',
    },
};
