'use client';

/**
 * DistrictView — the district level of the Grid Station View (D-V3-44): one zone as a
 * city along the inside of its ring, drawn from the Grid's own lots. Opens over the
 * station view and closes back to it.
 */
import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { ParcelFeedEntry } from './OrbitalGenesisMap';
import { districtCounts, layoutDistrict } from './district-layout';
import { mountDistrict, type DistrictHandle, type DistrictNous } from './district-scene';
import { mountBevyDistrict, rendererChoice } from './orbital-bevy';
import type { Translate } from './map-i18n';

declare global {
    interface Window {
        __districtScene?: DistrictHandle;
    }
}

export interface DistrictViewProps {
    zoneId: string;
    zoneLabel: string;
    /** The zone's colour, as 0xRRGGBB. */
    color: number;
    parcels: readonly ParcelFeedEntry[];
    /** The Nous standing in this district now. */
    residents: readonly DistrictNous[];
    t: Translate;
    onClose(): void;
    /** Hands the parent the way to flash a lot when the scene feed reports an event. */
    onHandle(handle: DistrictHandle | null): void;
}

const getNull = (): null => null;

export default function DistrictView({ zoneId, zoneLabel, color, parcels, residents, t, onClose, onHandle }: DistrictViewProps): React.ReactElement {
    const handleRef = useRef<DistrictHandle | null>(null);
    const appliedKeyRef = useRef('');
    const lots = layoutDistrict(parcels, zoneId);
    const counts = districtCounts(lots);

    // Redraw when the Grid's lots or residents change (a purchase, a new building, someone entering).
    const signature = lots.map((l) => `${l.id}:${l.kind}:${l.condition}:${l.occupied ? 1 : 0}`).join('|');
    const who = residents.map((n) => `${n.did}:${n.asleep ? 1 : 0}`).join('|');
    const sceneKey = `${zoneId}\0${signature}\0${who}`;

    // The latest lots, Nous, colour, and handle callback, so a scene that takes over (Bevy stopped) starts current.
    const now = useRef({ lots, residents, color, sceneKey });
    now.current = { lots, residents, color, sceneKey };
    const onHandleRef = useRef(onHandle);
    onHandleRef.current = onHandle;

    const mountCanvas = useCallback((canvas: HTMLCanvasElement | null) => {
        if (!canvas) return;
        const overlay = canvas.parentElement;
        if (!overlay) return;
        const accent = now.current.color;
        let stopped = false;
        let inner: DistrictHandle | null = null;
        const attach = (next: DistrictHandle): void => {
            if (stopped) {
                next.dispose();
                return;
            }
            inner = next;
            handleRef.current = next;
            onHandleRef.current(next);
            window.__districtScene = next; // for inspection, like __forestScene
            next.setLots(now.current.lots);
            next.setNous(now.current.residents);
            appliedKeyRef.current = now.current.sceneKey;
        };
        // Bevy when it draws the station (option C, D-V3-45); three.js otherwise, or if Bevy stops.
        const bevy = rendererChoice(window.location.search) === 'three'
            ? null
            : mountBevyDistrict(overlay, canvas, accent, () => {
                  if (!stopped) attach(mountDistrict(canvas, accent));
              });
        attach(bevy ?? mountDistrict(canvas, accent));
        return () => {
            stopped = true;
            onHandleRef.current(null);
            handleRef.current = null;
            inner?.dispose();
        };
    }, []);

    const syncScene = useCallback((): (() => void) => {
        const h = handleRef.current;
        if (h && appliedKeyRef.current !== sceneKey) {
            appliedKeyRef.current = sceneKey;
            h.setLots(now.current.lots);
            h.setNous(now.current.residents);
        }
        return () => {};
    }, [sceneKey]);
    useSyncExternalStore(syncScene, getNull, getNull);

    const mono = '"DM Sans", "Inter Tight", sans-serif';
    return (
        <div role="region" aria-label={t('districtOf', { zone: zoneLabel })} style={{ position: 'fixed', inset: 0, zIndex: 11, background: '#020610' }}>
            <div key={`${zoneId}:${color}`} style={{ position: 'absolute', inset: 0 }}>
                <canvas ref={mountCanvas} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />
            </div>
            <div style={{ position: 'absolute', top: 18, left: 22, fontFamily: mono, color: '#f5f0ea' }}>
                <button
                    onClick={onClose}
                    style={{ fontFamily: mono, fontSize: 10.5, border: '1px solid rgba(255,255,255,.16)', cursor: 'pointer', borderRadius: 999, padding: '5px 12px', background: 'rgba(255,255,255,.04)', color: '#f5f0ea' }}
                >{t('backToStation')}</button>
                <div style={{ fontSize: 20, marginTop: 12, letterSpacing: '.04em' }}>{t('districtOf', { zone: zoneLabel })}</div>
                <div style={{ fontSize: 11, color: '#8a93a6', marginTop: 4 }}>{t('districtCounts', { lots: counts.lots, buildings: counts.buildings, occupied: counts.occupied })} · <b style={{ color: '#f5f0ea' }}>{t('districtNous', { n: residents.length })}</b></div>
            </div>
            <div style={{ position: 'absolute', bottom: 18, left: 22, fontFamily: mono, fontSize: 10.5, color: '#8a93a6', lineHeight: 1.7 }}>
                {t('districtHint')}<br />{t('districtRoofs')}
            </div>
        </div>
    );
}
