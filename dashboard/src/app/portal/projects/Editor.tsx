import { useState } from 'react';
import { csv, example, parseCsv, type Input } from './energy';
import { historical } from './eia-sample';
import { Comparison } from './Comparison';
import styles from './board.module.css';

type Props = {
    latest?: Input;
    nous: string[];
    onSave: (input: Input, nousDid: string) => void;
    onCancel?: () => void;
};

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
    const synthetic = sourceUrl === sample.sourceUrl || text === sampleCsv || text === completeCsv;
    let preview: Input | undefined;
    let problem = '';
    try {
        preview = { series, sourceUrl, nextQuestion, isSimulation: synthetic || isSimulation, ...parseCsv(text) };
    } catch (error) {
        problem = (error as Error).message;
    }

    function loadExample(data: Input) {
        setSeries(data.series);
        setSource(data.sourceUrl);
        setSimulation(data.isSimulation);
        setQuestion(data.nextQuestion);
        setText(csv(data));
    }

    return <form className={styles.panel} autoComplete="off" onSubmit={event => {
        event.preventDefault();
        if (preview) onSave(preview, nousDid);
    }}>
        <div className={styles.row}>
            <h2>{latest ? 'New revision' : 'New board'} · Draft</h2>
            {!latest && <>
                <button type="button" onClick={() => loadExample(historical)}>Load EIA data</button>
                <button type="button" onClick={() => loadExample(sample)}>Load simulated example</button>
            </>}
        </div>
        {!latest && <label>Share with a sponsored Nous
            <select value={nousDid} onChange={e => setNous(e.target.value)}>
                <option value="">No Nous · Human only</option>
                {nous.map(did => <option key={did}>{did}</option>)}
            </select>
        </label>}
        <label>Series<input required maxLength={120} value={series} onChange={e => setSeries(e.target.value)} /></label>
        <label>Public HTTPS source URL<input type="url" pattern="https://.+" required value={sourceUrl}
            placeholder="https://…" onChange={e => setSource(e.target.value)} /></label>
        <p>Use a public reference without credentials or tokens. The board never fetches this URL.</p>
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
