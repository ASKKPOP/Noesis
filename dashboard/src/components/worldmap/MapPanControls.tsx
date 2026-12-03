'use client';

/**
 * The map's arrow pad (map-pan.ts, P-MAPCTL-03/04): four buttons over the view, and the keyboard's arrow
 * keys anywhere on the page except while typing. A press pans one step; holding repeats until let go.
 */

import { useEffect, useMemo } from 'react';
import { keyDir, mapOwnsKey, PanHold, type PanDir } from './map-pan';

const LABEL: Record<PanDir, string> = { left: 'Move the map left', right: 'Move the map right', up: 'Move the map up', down: 'Move the map down' };
const GLYPH: Record<PanDir, string> = { left: '←', right: '→', up: '↑', down: '↓' };
const AREA: Record<PanDir, string> = { up: 'u', left: 'l', right: 'r', down: 'd' };

export default function MapPanControls({ onPan }: { onPan: (dir: PanDir) => void }): React.ReactElement {
    const hold = useMemo(() => new PanHold((d) => onPan(d)), [onPan]);

    useEffect(() => {
        const down = (e: KeyboardEvent): void => {
            const d = keyDir(e.key);
            if (d === null || !mapOwnsKey(e)) return;
            e.preventDefault(); // the page does not scroll
            if (!e.repeat || hold.current !== d) hold.press(d); // the pad repeats on its own clock, not the keyboard's
        };
        const up = (e: KeyboardEvent): void => {
            const d = keyDir(e.key);
            if (d !== null) hold.release(d);
        };
        const off = (): void => hold.release();
        const hidden = (): void => { if (document.hidden) hold.release(); };
        window.addEventListener('keydown', down);
        window.addEventListener('keyup', up);
        window.addEventListener('blur', off);
        document.addEventListener('visibilitychange', hidden);
        return () => {
            window.removeEventListener('keydown', down);
            window.removeEventListener('keyup', up);
            window.removeEventListener('blur', off);
            document.removeEventListener('visibilitychange', hidden);
            hold.release();
        };
    }, [hold]);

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
                hold.press(d);
            }}
            onPointerUp={() => hold.release(d)}
            onPointerCancel={() => hold.release(d)}
            onLostPointerCapture={() => hold.release(d)}
            // Enter or Space on a focused button: a click with no pointer (detail 0) is one step
            onClick={(e) => { if (e.detail === 0) onPan(d); }}
            onContextMenu={(e) => e.preventDefault()}
        >
            {GLYPH[d]}
        </button>
    );

    return (
        <div role="group" aria-label="Map navigation" data-testid="map-pan" style={S.pad}>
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
    btn: {
        width: 44,
        height: 44,
        padding: 0,
        borderRadius: 10,
        border: '1px solid #2b3650',
        background: 'rgba(18, 26, 43, 0.82)',
        color: '#e8ecf4',
        font: '600 20px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        cursor: 'pointer',
        touchAction: 'none',
        WebkitTapHighlightColor: 'transparent',
    },
};
