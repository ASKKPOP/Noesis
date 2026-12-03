'use client';

/**
 * The Immigration Center panel (D-V3-48): the map's first stop inside a Grid. Its info wall and search
 * terminal are open to anyone (B4); "Show your DID" sends the signed-in Portal session to the border (B2)
 * and the answer is shown in plain words — never a sanction's reason. The inside opens on the map only
 * while the border says visitor or citizen (border-state.ts, P-IMMMAP-01); a pass that ends brings the
 * person back here.
 */

import { useMemo, useSyncExternalStore } from 'react';
import type { BorderStore, BorderSnapshot } from '@/lib/stores/border-store';
import type { InsideLoad } from '@/lib/stores/grid-station-store';
import type { BorderState, RefusalReason } from './border-state';
import { pickLang, translator, type Key, type Lang, type Translate } from './map-i18n';
import { Bar, INK, Row } from './side-kit';

const LANG_KEY = 'noesis.map.lang'; // the orbital map's saved language (OrbitalStation3D)
const SERVER: BorderSnapshot = { state: { at: 'center', note: 'none' }, info: { kind: 'idle' }, search: { kind: 'idle' } };

const REFUSAL_TEXT: Record<RefusalReason, Key> = {
    unknown_did: 'refusedUnknown',
    frozen: 'refusedNotNow', // never which sanction, nor that there is one
    exiled: 'refusedNotNow',
    foreign_unconfirmed: 'refusedForeign',
    not_permitted: 'refusedPrivate',
    lookup_failed: 'refusedLookup',
    bad_proof: 'refusedProof',
};

export function startLang(): Lang {
    let saved: string | null = null;
    try { saved = window.localStorage.getItem(LANG_KEY); } catch { /* storage blocked */ }
    return pickLang(saved, typeof navigator === 'undefined' ? [] : navigator.languages ?? []);
}

/** The status line for a border state ('' when there is nothing to say). */
export function statusText(s: BorderState, t: Translate, grid: string, lang: Lang): string {
    switch (s.at) {
        case 'center':
            return s.note === 'expired' ? t('borderExpired') : s.note === 'error' ? t('borderError') : '';
        case 'checking':
            return t('borderChecking');
        case 'signin':
            return t('borderSignIn');
        case 'refused':
            return t(REFUSAL_TEXT[s.reason], { grid });
        case 'visitor':
            return s.expiresAt === null
                ? t('borderVisitorHeld')
                : t('borderVisitor', { time: new Date(s.expiresAt).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }) });
        case 'citizen':
            return t('borderCitizen');
    }
}

export default function BorderPanel({ store, grid, inside }: { store: BorderStore; grid: string; inside: InsideLoad }): React.ReactElement {
    const { state, info, search } = useSyncExternalStore(store.subscribe, store.getSnapshot, () => SERVER);
    const lang = useMemo(startLang, []);
    const t = useMemo(() => translator(lang), [lang]);
    const name = info.kind === 'ok' ? info.data.grid : grid;
    const status = statusText(state, t, name, lang);
    const canShow = state.at === 'center' || state.at === 'refused' || state.at === 'signin';
    const passed = state.at === 'visitor' || state.at === 'citizen';

    const dot = passed ? INK.ok : state.at === 'refused' ? INK.warn : INK.off;

    return (
        <section style={S.box} aria-label={t('borderTitle')} data-testid="border-panel" data-border={state.at}>
            <div style={S.head}>
                <h2 style={S.h2}>{t('borderTitle')}</h2>
                <span style={{ ...S.dot, background: dot }} aria-hidden />
            </div>
            {!passed && <p style={S.p}>{t('borderIntro', { grid: name })}</p>}

            <h3 style={S.h3}>{t('borderInfo')}</h3>
            {info.kind === 'failed' && <p style={S.meta}>{t('borderInfoFailed')}</p>}
            {info.kind === 'ok' && (
                <div data-testid="border-info">
                    {info.data.description && <p style={S.p}>{info.data.description}</p>}
                    {info.data.polis && <Row label={t('borderPolis')} value={info.data.polis} />}
                    <Row label={t('borderNous')} value={info.data.nousCount} />
                    <div style={S.label}>{t('borderLaws')}</div>
                    <p style={S.text}>{info.data.laws.length ? info.data.laws.join(' · ') : t('borderNoLaws')}</p>
                    <div style={S.label}>{t('borderZones')}</div>
                    <div style={S.chips}>{info.data.zones.map((z) => <span key={z} style={S.chip}>{z}</span>)}</div>
                    <div style={S.label}>{t('borderLand')}</div>
                    <Bar
                        legend={false}
                        label={t('borderLandCounts', { parcels: info.data.land.parcels, built: info.data.land.built, forSale: info.data.land.forSale })}
                        parts={[
                            { name: 'built', value: info.data.land.built },
                            { name: 'empty', value: Math.max(0, info.data.land.parcels - info.data.land.built) },
                        ]}
                    />
                    <p style={S.text}>{t('borderLandCounts', { parcels: info.data.land.parcels, built: info.data.land.built, forSale: info.data.land.forSale })}</p>
                    {info.data.visibility === 'private' && <p style={S.text}>{t('borderPrivate')}</p>}
                </div>
            )}

            <h3 style={S.h3}>{t('borderSearch')}</h3>
            <form
                role="search"
                onSubmit={(e) => { e.preventDefault(); store.search(String(new FormData(e.currentTarget).get('q') ?? '')); }}
            >
                <input name="q" type="search" maxLength={80} placeholder={t('borderSearchHint')} aria-label={t('borderSearchHint')} style={S.input} />
            </form>
            {search.kind === 'failed' && <p style={S.meta}>{t('borderSearchFailed')}</p>}
            {search.kind === 'ok' && (
                search.data.laws.length + search.data.zones.length + search.data.nous.length === 0
                    ? <p style={S.meta}>{t('borderSearchNone', { q: search.data.q })}</p>
                    : (
                        <ul style={S.ul} data-testid="border-search">
                            {search.data.laws.map((x) => <li key={`l:${x}`}>{t('borderLaws')}: {x}</li>)}
                            {search.data.zones.map((x) => <li key={`z:${x}`}>{t('borderZones')}: {x}</li>)}
                            {search.data.nous.map((x) => <li key={`n:${x}`}>Nous: {x}</li>)}
                        </ul>
                    )
            )}

            {canShow && <button type="button" style={S.btn} onClick={store.show}>{t('borderShow')}</button>}
            {status && <p style={S.status} role="status" data-testid="border-status">{status}</p>}
            {!passed && <p style={S.meta}>{t('roomsAfterBorder')}</p>}
            {passed && inside === 'unreadable' && <p style={S.meta} role="status">{t('roomsUnreadable')}</p>}
            {state.at === 'signin' && <p style={S.meta}><a href="/portal/auth" style={S.a}>{t('borderSignInLink')}</a></p>}
            {state.at === 'visitor' && (
                <p style={S.meta}>
                    {t('borderJoin')}{' '}
                    {grid === 'genesis' && <a href="/apply/genesis" style={S.a}>{t('borderJoinLink', { grid: name })}</a>}
                </p>
            )}
        </section>
    );
}

const S: Record<string, React.CSSProperties> = {
    box: { borderTop: `1px solid ${INK.line}`, padding: '14px 0 6px', margin: '10px 0 0' },
    head: { display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 6px' },
    h2: { fontSize: 14, fontWeight: 600, margin: 0, flex: '1 1 auto' },
    dot: { width: 8, height: 8, borderRadius: '50%' },
    h3: { fontSize: 13, fontWeight: 600, color: INK.text, margin: '14px 0 6px' },
    label: { fontSize: 13, color: INK.text, margin: '8px 0 2px' },
    p: { fontSize: 13, margin: '4px 0', color: INK.dim },
    text: { fontSize: 13, margin: '2px 0', color: INK.dim },
    meta: { fontSize: 12.5, color: INK.dim, margin: '6px 0' },
    status: { fontSize: 13, margin: '8px 0', color: INK.text },
    chips: { display: 'flex', flexWrap: 'wrap', gap: 4, margin: '2px 0' },
    chip: { fontSize: 12, padding: '1px 8px', borderRadius: 10, border: `1px solid ${INK.line}`, color: INK.dim },
    ul: { margin: '4px 0', paddingLeft: 18, fontSize: 12.5 },
    input: { font: 'inherit', fontSize: 12.5, width: '100%', boxSizing: 'border-box', padding: '6px 9px', borderRadius: 8, border: `1px solid ${INK.line}`, background: '#121a2b', color: INK.text },
    btn: { font: 'inherit', fontSize: 13, marginTop: 10, padding: '6px 12px', borderRadius: 8, border: '1px solid #6fc3dd', background: '#10303a', color: INK.text, cursor: 'pointer' },
    a: { color: '#6fc3dd' },
};
