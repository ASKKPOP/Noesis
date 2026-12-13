import { useCallback, useRef, useState } from 'react';
import { csv, example, hour, parseCsv, type Input } from './energy';
import { historical } from './eia-sample';
import { Comparison } from './Comparison';
import styles from './board.module.css';

type Props = {
    latest?: Input;
    nous: string[];
    onSave: (input: Input, nousDid: string) => void;
    onCancel?: () => void;
};

type EiaDraft = Omit<Input, 'nextQuestion'> & { isSimulation: false };
type EiaRequest = { status: 'idle' | 'loading' | 'failed' } | { status: 'ready'; data: EiaDraft };

function readEiaDraft(raw: unknown): EiaDraft {
    const data = raw as Partial<EiaDraft> | null;
    if (!data || typeof data.series !== 'string' || !data.series.trim() || data.series.length > 120
        || typeof data.sourceUrl !== 'string' || new URL(data.sourceUrl).origin !== 'https://www.eia.gov'
        || typeof data.startUtc !== 'string' || data.isSimulation !== false
        || !Array.isArray(data.values) || data.values.length !== 336
        || data.values.some(value => value !== null && (typeof value !== 'number'
            || !Number.isFinite(value) || value < 0 || value > 1e9))) throw Error('Invalid EIA readings');
    const hours = parseCsv(csv({ startUtc: data.startUtc, values: data.values }));
    return { series: data.series, sourceUrl: data.sourceUrl, isSimulation: false, ...hours };
}

const sample = example(false);
const sampleCsv = csv(sample);
const completeCsv = csv(example(true));

export default function Editor({ latest, nous, onSave, onCancel }: Props) {
    const [series, setSeries] = useState(latest?.series ?? '');
    const [sourceUrl, setSource] = useState(latest?.sourceUrl ?? '');
    const [nextQuestion, setQuestion] = useState(latest?.nextQuestion ?? '');
    const [isSimulation, setSimulation] = useState(latest?.isSimulation ?? true);
    const [text, setText] = useState(latest ? csv(latest) : '');
    const [nousDid, setNous] = useState('');
    const [eia, setEia] = useState<EiaRequest>({ status: 'idle' });
    const active = useRef<AbortController | null>(null);
    const editorRef = useCallback(() => () => active.current?.abort(), []);
    const synthetic = sourceUrl === sample.sourceUrl || text === sampleCsv || text === completeCsv;
    let preview: Input | undefined;
    let problem = '';
    try {
        preview = { series, sourceUrl, nextQuestion, isSimulation: synthetic || isSimulation, ...parseCsv(text) };
    } catch (error) {
        problem = (error as Error).message;
    }

    function loadReadings(data: Omit<Input, 'nextQuestion'>) {
        setSeries(data.series);
        setSource(data.sourceUrl);
        setSimulation(data.isSimulation);
        setText(csv(data));
    }

    function loadExample(data: Input) {
        loadReadings(data);
        setQuestion(data.nextQuestion);
    }

    async function fetchEia() {
        if (active.current) return;
        const request = new AbortController();
        active.current = request;
        setEia({ status: 'loading' });
        try {
            const response = await fetch('/api/energy/eia', {
                signal: AbortSignal.any([request.signal, AbortSignal.timeout(45_000)]),
            });
            if (!response.ok) throw Error('EIA unavailable');
            const data = readEiaDraft(await response.json());
            if (!request.signal.aborted) setEia({ status: 'ready', data });
        } catch {
            if (!request.signal.aborted) setEia({ status: 'failed' });
        } finally {
            active.current = null;
        }
    }

    return <form ref={editorRef} className={styles.panel} autoComplete="off" onSubmit={event => {
        event.preventDefault();
        if (preview) onSave(preview, nousDid);
    }}>
        <div className={styles.row}>
            <h2>{latest ? 'New revision' : 'New board'} · Draft</h2>
            <button type="button" disabled={eia.status === 'loading'} onClick={fetchEia}>Fetch latest EIA readings</button>
            {!latest && <>
                <button type="button" onClick={() => loadExample(historical)}>Load EIA data</button>
                <button type="button" onClick={() => loadExample(sample)}>Load simulated example</button>
            </>}
        </div>
        {eia.status === 'loading' && <p role="status">Fetching EIA readings…</p>}
        {eia.status === 'failed' && <p role="alert">Could not load EIA readings. Your draft is still here.</p>}
        {eia.status === 'ready' && <div className={styles.row} role="status">
            <span>{eia.data.startUtc.slice(0, 10)} through {hour(eia.data.startUtc, 335).slice(0, 10)} UTC</span>
            <button type="button" onClick={() => {
                loadReadings(eia.data);
                setEia({ status: 'idle' });
            }}>Use EIA readings</button>
        </div>}
        {!latest && <label>Share with a sponsored Nous
            <select value={nousDid} onChange={e => setNous(e.target.value)}>
                <option value="">No Nous · Human only</option>
                {nous.map(did => <option key={did}>{did}</option>)}
            </select>
        </label>}
        <label>Series<input required maxLength={120} value={series} onChange={e => setSeries(e.target.value)} /></label>
        <label>Public HTTPS source URL<input type="url" pattern="https://.+" required value={sourceUrl}
            placeholder="https://…" onChange={e => setSource(e.target.value)} /></label>
        <p>Use a public reference without credentials or tokens. Fetch latest EIA readings uses the official EIA feed.</p>
        <label className={styles.row}><input type="checkbox" checked={synthetic || isSimulation} disabled={synthetic}
            onChange={e => setSimulation(e.target.checked)} /> Simulated data</label>
        <label>Hourly readings · Paste CSV
            <span>336 consecutive UTC hours from midnight. Use rows like 2026-01-05T00:00:00Z,540 and leave MW blank for gaps.</span>
            <textarea required spellCheck={false} rows={5} value={text} onChange={e => setText(e.target.value)} />
        </label>
        {text && problem && <p role="alert">{problem}</p>}
        <label>Next question<textarea rows={2} maxLength={500} value={nextQuestion}
            onChange={e => setQuestion(e.target.value)} /></label>
        {text === sampleCsv && <>
            <p>Week 2 appears to peak at 15:00 UTC. Try adding the missing 19:00 reading to test that impression.</p>
            <button type="button" onClick={() => setText(completeCsv)}>Fill simulated gap · 560 MW</button>
        </>}
        {preview && <Comparison data={preview} />}
        <div className={styles.row}>
            <button className={styles.primary} disabled={!preview}>{latest ? 'Save revision' : 'Create private board'}</button>
            {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
        </div>
    </form>;
}
