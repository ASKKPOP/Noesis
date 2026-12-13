import { useState } from 'react';
import { csv, hour, summarize, type Input } from './energy';
import { historical } from './eia-sample';
import styles from './board.module.css';

function stamp(start: string, i: number) {
    return hour(start, i).slice(0, 16).replace('T', ' ') + ' UTC';
}

export function Comparison({ data }: { data: Input }) {
    const { values, startUtc } = data;
    const exactSample = startUtc === historical.startUtc && data.series === historical.series
        && data.sourceUrl === historical.sourceUrl && values.every((mw, i) => mw === historical.values[i]);
    const { counts, peaks: [a, b] } = summarize(values);
    const shift = a === null || b === null ? null : b % 24 - a % 24;
    const top = Math.max(1, ...values.map(v => v ?? 0));
    const gaps = values.flatMap((v, i) => v === null ? [stamp(startUtc, i)] : []);
    return <section className={styles.panel}>
        <div className={styles.row}>
            <strong className={styles.tag}>{data.isSimulation ? 'Simulation' : exactSample ? 'Historical EIA sample' : 'User supplied'}</strong>
            <span>{data.series}</span>
        </div>
        <h2>{shift === null ? 'Peak comparison pending' : shift === 0 ? 'Same peak hour'
            : `Week 2 peaked ${Math.abs(shift)} hour${Math.abs(shift) === 1 ? '' : 's'} ${shift > 0 ? 'later' : 'earlier'}`}</h2>
        <div className={styles.weeks}>
            {[a, b].map((peak, w) => {
                const week = values.slice(w * 168, (w + 1) * 168);
                const line = week.map((v, i) => v === null ? '' :
                    `${i && week[i - 1] !== null ? 'L' : 'M'}${i} ${(52 - 48 * v / top).toFixed(2)}`).join('');
                return <div key={w}>
                    <div>Week {w + 1} · {counts[w]}/168 hours</div>
                    <svg viewBox="-2 0 171 55" aria-hidden="true">
                        {[0, 24, 48, 72, 96, 120, 144, 167].map(x =>
                            <path key={x} d={`M${x} 0V52`} stroke="var(--rule)" />)}
                        <path d={line} fill="none" stroke="var(--terracotta)" />
                        {week.map((v, i) => v === null ?
                            <path key={i} d={`M${i} 0V52`} stroke="var(--bronze)" /> : null)}
                        {peak !== null && <circle cx={peak % 168} cy={52 - 48 * values[peak]! / top} r="2" fill="var(--ink)" />}
                    </svg>
                    {peak === null ? <strong>{168 - counts[w]} missing</strong> :
                        <><strong>{values[peak]} MW</strong> · {stamp(startUtc, peak)}</>}
                </div>;
            })}
        </div>
        <p>Hourly demand from {stamp(startUtc, 0)} through {stamp(startUtc, 335)}. Ties use the first maximum.</p>
        {gaps.length > 0 && <p>Missing readings · {gaps.join(', ')}</p>}
        {data.nextQuestion && <p><strong>Next question</strong> · {data.nextQuestion}</p>}
        <p>Source · {data.sourceUrl === 'https://example.org/energy' ? 'Generated example · synthetic hourly readings'
            : /^https:\/\/[^@\s/]+(?:\/|$)/i.test(data.sourceUrl)
                ? <a href={data.sourceUrl} target="_blank" rel="noopener noreferrer">{data.sourceUrl} ↗</a>
                : data.sourceUrl}</p>
        <details><summary>Hourly readings</summary><pre>{csv(data)}</pre></details>
    </section>;
}

export function Changes({ old, current }: { old: Input; current: Input }) {
    const changed = current.values.flatMap((mw, i) =>
        mw === old.values[i] ? [] : [`${stamp(current.startUtc, i)} · ${old.values[i] ?? 'missing'} → ${mw ?? 'missing'} MW`]);
    return <details>
        <summary>Changes since previous revision</summary>
        {old.startUtc !== current.startUtc ? <p>Window changed · {old.startUtc} → {current.startUtc}</p> :
            <><p>{changed.length} hourly readings changed</p><pre>{changed.join('\n')}</pre></>}
        {old.series !== current.series && <p>Series · {old.series} → {current.series}</p>}
        {old.sourceUrl !== current.sourceUrl && <p>Source · {old.sourceUrl} → {current.sourceUrl}</p>}
        {old.isSimulation !== current.isSimulation && <p>Simulation {current.isSimulation ? 'enabled' : 'disabled'}</p>}
        {old.nextQuestion !== current.nextQuestion && <p>Question · {old.nextQuestion} → {current.nextQuestion}</p>}
    </details>;
}

type ReviewMode = 'saved' | 'nous_eia';

export type ScheduleChange =
    | { enabled: false; scheduleRevision?: string | null }
    | { enabled: true; endDate: string; mode?: ReviewMode; scheduleRevision: string | null };

export type Schedule = {
    mode?: ReviewMode;
    enabled: boolean;
    endDate?: string | null;
    scheduleRevision?: string | null;
    nextRun: string | null;
    lastRun: string | null;
    result: { revisionId: string; isSimulation: boolean; peaks: (number | null)[]; counts: number[] } | null;
};

export function WeeklyReview({ data, schedule, canEnableNous, onChange }: {
    data: Input & { revisionId: string };
    schedule: Schedule;
    canEnableNous: boolean;
    onChange?: (change: ScheduleChange) => void;
}) {
    const [endDate, setEndDate] = useState('');
    const today = new Date().toISOString().slice(0, 10);
    const canStart = endDate.length === 10 && endDate >= today;
    const { enabled, nextRun, lastRun, result, scheduleRevision } = schedule;
    const canSetEndDate = schedule.endDate !== undefined && scheduleRevision !== undefined;
    const [a, b] = result?.peaks ?? [null, null];
    const shift = a === null || b === null ? null : b % 24 - a % 24;
    return <section className={styles.panel}>
        <div className={styles.row}>
            <h2>Weekly review</h2>
            <strong className={styles.tag}>{enabled ? 'Active' : 'Off'}</strong>
            {enabled && onChange && <button type="button" onClick={() => onChange({ enabled: false, scheduleRevision })}>
                Pause weekly review
            </button>}
        </div>
        {!enabled && onChange && (!canSetEndDate
            ? <p>This Grid needs an update before you can start a weekly review.</p>
            : <div className={styles.row}>
                <label>Final date (UTC)
                    <input type="date" required min={today} value={endDate} onChange={e => setEndDate(e.target.value)} />
                </label>
                <button type="button" disabled={!canStart} onClick={() => onChange({ enabled: true, endDate, scheduleRevision })}>
                    Start weekly review
                </button>
                {canEnableNous && <button type="button" disabled={!canStart}
                    onClick={() => onChange({ enabled: true, mode: 'nous_eia', endDate, scheduleRevision })}>
                    Start Nous EIA research
                </button>}
            </div>)}
        {schedule.mode === 'nous_eia' ? <p>The assigned Nous fetches EIA readings when due and can save a new revision.
            Keep the updated Brain online with Automatic mode and Allow public research enabled.</p> :
            <p>The Grid compares weekday peaks on the latest saved revision on activation and every seven days in UTC.</p>}
        {enabled && schedule.mode === 'nous_eia' && onChange && !canEnableNous &&
            <p>The assigned Nous needs an active registration and pairing before it can save a result.</p>}
        {!enabled && onChange && canSetEndDate && canEnableNous && <p>Starting Nous EIA research lets this project's assigned Nous save
            a revision from the public EIA feed every seven days. Its Brain needs Automatic mode and Allow public research.</p>}
        {(lastRun || enabled || schedule.endDate) && <div className={styles.row}>
            {schedule.endDate && <span>Final date · {schedule.endDate} UTC</span>}
            {nextRun && <span>Next run · {stamp(nextRun, 0)}</span>}
            {lastRun && <span>Last run · {stamp(lastRun, 0)}</span>}
            {enabled && <span>Use Refresh to see the latest result.</span>}
        </div>}
        {result && (result.revisionId !== data.revisionId
            ? <p>The last review used an earlier revision. The current revision has no review yet.</p>
            : <>
                <strong>{result.isSimulation ? 'Simulation · Weekdays' : 'Weekdays'} · {shift === null
                    ? 'Peak comparison pending' : shift === 0 ? 'Same weekday peak hour'
                        : `Weekday peak moved ${Math.abs(shift)} hour${Math.abs(shift) === 1 ? '' : 's'} ${shift > 0 ? 'later' : 'earlier'}`}</strong>
                <div className={styles.weeks}>
                    {result.peaks.map((peak, w) => <div key={w}>
                        <div>Week {w + 1} · {result.counts[w]}/120 weekday hours</div>
                        {peak !== null && <span>{data.values[peak]} MW · {stamp(data.startUtc, peak)}</span>}
                    </div>)}
                </div>
            </>)}
    </section>;
}
