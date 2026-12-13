'use client';

import Link from 'next/link';
import { InsideGridNotice } from '@/components/immigration/InsideGridNotice';
import { isImmigrationRequiredError, throwIfRefused } from '@/lib/immigration-refusal';
import { useCallback, useRef, useState } from 'react';
import { useHumanAuthStore } from '@/lib/stores/human-auth-store';
import { LockKeyhole } from 'lucide-react';
import type { Input } from './energy';
import Editor from './Editor';
import { Changes, Comparison, WeeklyReview, type ReviewMode, type Schedule } from './Comparison';
import styles from './board.module.css';

type Summary = { id: string; owner: boolean; nousDid: string; savedAt: string; revisionId: string };
type Index = { boards: Summary[]; nous: string[] };
type Revision = Input & { savedAt: string; revisionId: string; authorDid: string; hash: string };
type Detail = { board: Summary; revisions: Revision[]; readers: string[]; schedule: Schedule };
type Update = { did: string; grant: boolean } | { enabled: boolean; revisionId: string; mode?: ReviewMode };

async function request<T>(signal: AbortSignal, path: string, body?: object): Promise<T> {
    const api = (process.env.NEXT_PUBLIC_GRID_ORIGIN ?? '') + '/api/v1/portal/project-boards';
    const response = await fetch(api + path, {
        credentials: 'include', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    await throwIfRefused(response);
    if (!response.ok) throw response.status;
    return response.json();
}

export default function ProjectBoard() {
    const did = useHumanAuthStore(state => state.currentUser?.did);
    return <SessionBoard key={did ?? 'guest'} />;
}

function SessionBoard() {
    const active = useRef<AbortController | null>(null);
    const [index, setIndex] = useState<Index>();
    const [detail, setDetail] = useState<Detail>();
    const [revision, setRevision] = useState(0);
    const [editing, setEditing] = useState(false);
    const [refused, setRefused] = useState(false);
    const [stale, setStale] = useState(false);
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState('');
    const [reader, setReader] = useState('');

    const load = useCallback(async (id?: string, save?: object, update?: Update, ownerRefresh = false) => {
        active.current?.abort();
        active.current = new AbortController();
        const { signal } = active.current;
        setBusy(true);
        setStale(false);
        setRefused(false);
        setError('');
        try {
            if (save) id = (await request<{ id: string }>(signal, '', save)).id;
            if (update) await request(signal, '/' + id + ('enabled' in update ? '/schedule' : '/readers'), update);
            const list = await request<Index>(signal, '');
            const target = id ?? list.boards[0]?.id;
            const data = target ? await request<Detail>(signal, '/' + target) : undefined;
            if (signal.aborted) return;
            setIndex(list);
            setDetail(data);
            setRevision(0);
            setEditing(false);
            setReader('');
        } catch (status) {
            if (signal.aborted) return;
            if (isImmigrationRequiredError(status)) {
                setIndex(undefined);
                setDetail(undefined);
                setReader('');
                setRefused(true);
            } else if (ownerRefresh && (status instanceof TypeError || (status instanceof DOMException && status.name === 'TimeoutError'))) {
                setStale(true);
                setError('Offline. This view is read only until you reload.');
            } else if ((status === 409 || status === 400) && update && 'enabled' in update) {
                setStale(true);
                setError('Schedule unchanged. Reload to review the latest revision.');
            } else if (status === 409) setError('A newer revision exists. Copy your draft before reloading.');
            else if (status === 400) setError(update ? 'Check the human DID.' : 'Check the source URL, series and hourly data.');
            else if (save && status !== 401 && status !== 403 && status !== 404) {
                setError('Save unconfirmed. Copy your draft, then reload to check the latest revision before retrying.');
            } else {
                setIndex(undefined);
                setDetail(undefined);
                setReader('');
                setError(status === 401 ? 'Sign in to view your projects.'
                    : status === 403 || status === 404 ? 'Access unavailable. Refresh your board list.'
                    : 'Offline or unavailable. Reload to check the latest saved revision.');
            }
        } finally {
            if (!signal.aborted) setBusy(false);
        }
    }, []);

    const mount = useCallback((node: HTMLDivElement | null) => {
        if (!node) return;
        void load();
        return () => active.current?.abort();
    }, [load]);

    const board = detail?.board;
    const selected = detail?.revisions[revision];
    const previous = detail?.revisions[revision + 1];
    const editor = editing || !board;
    return <div ref={mount} className={styles.board}>
        <div className={styles.row}>
            <span className={styles.tag}><LockKeyhole size={14} aria-hidden /> Private project</span>
            <Link href="/portal/dashboard">Dashboard</Link>
        </div>
        <h1>Energy demand</h1>
        <p>Did the peak hour move? Compare two consecutive weeks in UTC.</p>
        {refused && <InsideGridNotice onAdmitted={() => void load()} />}
        {busy && <p role="status">Syncing boards…</p>}
        {error && <div role="alert">{error} <button disabled={busy} onClick={() => load(board?.id)}>Reload</button></div>}
        {stale && selected && <p>Last saved snapshot · {selected.savedAt}</p>}
        {index && <fieldset disabled={busy || stale}>
            {!!index.boards.length && <div className={styles.row}>
                <select aria-label="Project board" value={board?.id ?? ''} onChange={e => load(e.target.value)}>
                    {!board && <option value="">New board</option>}
                    {index.boards.map(item => <option key={item.id} value={item.id}>
                        {item.owner ? 'Mine' : 'Shared'} · {item.savedAt.slice(0, 10)} · {item.id.slice(-8)}
                    </option>)}
                </select>
                {board && <button onClick={() => { setDetail(undefined); setEditing(false); }}>New board</button>}
            </div>}
            {board && detail && selected && <>
                <p>{board.owner ? 'You own this board' : 'Read only'} · {board.nousDid || 'Human only'}</p>
                {!editor && <>
                    <div className={styles.row}>
                        <label>Revision history
                            <select value={revision} onChange={e => setRevision(Number(e.target.value))}>
                                {detail.revisions.map((r, i) => <option key={r.revisionId} value={i}>
                                    {i ? 'Earlier' : 'Latest'} · v{detail.revisions.length - i} · {r.savedAt}
                                </option>)}
                            </select>
                        </label>
                        <button onClick={() => load(board.id, undefined, undefined, board.owner)}>Refresh</button>
                        {board.owner && !revision && <button className={styles.primary} onClick={() => setEditing(true)}>New revision</button>}
                    </div>
                    <Comparison data={selected} />
                    {!revision && detail.schedule && <WeeklyReview data={selected} schedule={detail.schedule}
                        canEnableNous={board.owner && !!index?.nous.includes(board.nousDid)}
                        onChange={board.owner ? (enabled, mode) => load(board.id, undefined, {
                            enabled, mode, revisionId: selected.revisionId,
                        }) : undefined} />}
                    {previous && <Changes old={previous} current={selected} />}
                    <details><summary>Revision record</summary>
                        <p>Saved by {selected.authorDid} · {selected.savedAt}</p>
                        <p>Revision ID · {selected.revisionId}</p>
                        <p>Hash · {selected.hash}</p>
                    </details>
                    {board.owner && <section className={styles.panel}>
                        <h2>Readers</h2>
                        <p>Granted readers can see all past and future revisions. Revoking blocks their next read.</p>
                        {detail.readers.map(did => <div className={styles.row} key={did}>
                            {did}<button aria-label={'Revoke ' + did} onClick={() => load(board.id, undefined, { did, grant: false })}>Revoke</button>
                        </div>)}
                        <form className={styles.row} autoComplete="off" onSubmit={e => {
                            e.preventDefault();
                            void load(board.id, undefined, { did: reader.trim(), grant: true });
                        }}>
                            <label>Human DID<input required value={reader} onChange={e => setReader(e.target.value)} /></label>
                            <button disabled={!reader.trim()}>Grant read access</button>
                        </form>
                    </section>}
                </>}
            </>}
            {editor && <Editor key={board?.id ?? 'new'} latest={detail?.revisions[0]} nous={index.nous}
                onCancel={board ? () => setEditing(false) : index.boards.length ? () => load() : undefined}
                onSave={(input, nousDid) => load(board?.id, {
                    ...input, id: board?.id, nousDid: board?.nousDid ?? nousDid, parentId: board?.revisionId ?? null,
                })} />}
        </fieldset>}
    </div>;
}
