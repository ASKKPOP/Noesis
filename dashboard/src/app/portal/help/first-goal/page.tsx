'use client';

import { useState } from 'react';
import Link from 'next/link';
import { formatDraft, freshDraft, STARTERS, type Starter } from '@/lib/genesis-starters';
import styles from './starter.module.css';

type Draft = ReturnType<typeof freshDraft>;

const topicLabels: Record<Starter['id'], string> = {
    game: '3D game',
    ai: 'AI',
    energy: 'Energy',
    biotechnology: 'Biotechnology',
    economy: 'Economy',
};

const destinationLabels: Record<Starter['id'], string> = {
    game: 'Play the workshop puzzle',
    ai: 'Open research library',
    energy: 'Open Projects',
    biotechnology: 'Open research library',
    economy: 'Open research library',
};

export default function FirstGoalPage() {
    const [starterId, setStarterId] = useState<Starter['id']>('game');
    const [copyNotice, setCopyNotice] = useState('');
    const [drafts, setDrafts] = useState<Partial<Record<Starter['id'], Draft>>>({});
    const starter = STARTERS.find(item => item.id === starterId) ?? STARTERS[0];
    const draft = drafts[starter.id] ?? freshDraft(starter);

    function edit(field: keyof Draft, value: string) {
        setDrafts(previous => ({
            ...previous,
            [starter.id]: { ...(previous[starter.id] ?? freshDraft(starter)), [field]: value },
        }));
    }

    async function copyDraft() {
        try {
            await navigator.clipboard.writeText(formatDraft(draft, starter).toWellFormed());
            setCopyNotice('Draft copied to the clipboard.');
        } catch {
            setCopyNotice('Clipboard unavailable. Use Download draft.');
        }
    }

    function download() {
        const markdown = formatDraft(draft, starter).toWellFormed();
        const link = document.createElement('a');
        link.href = `data:text/markdown;charset=utf-8,${encodeURIComponent(markdown)}`;
        link.download = `genesis-${starter.id}-goal.md`;
        document.body.append(link);
        link.click();
        link.remove();
    }

    return (
        <div className={styles.page}>
            <header className={styles.header}>
                <h1>Plan your first goal</h1>
                <p>Choose a Genesis starter, tailor the plan and download a draft to keep.</p>
                <p>This editor keeps changes for the current page. Proposed times are for planning.</p>
            </header>
            <label className={styles.picker}>
                Starter template
                <select value={starter.id} onChange={event => setStarterId(event.target.value as Starter['id'])}>
                    {STARTERS.map(item => (
                        <option key={item.id} value={item.id}>{topicLabels[item.id]}</option>
                    ))}
                </select>
            </label>
            <form className={styles.form} onSubmit={event => {
                event.preventDefault();
                download();
            }}>
                <label>
                    Title
                    <input maxLength={160} value={draft.title} onChange={event => edit('title', event.target.value)} />
                </label>
                <label>
                    Question
                    <textarea rows={2} maxLength={800} value={draft.question} onChange={event => edit('question', event.target.value)} />
                </label>
                <div className={styles.columns}>
                    <label>
                        Plan
                        <textarea rows={7} maxLength={4000} value={draft.plan} onChange={event => edit('plan', event.target.value)} />
                    </label>
                    <label>
                        Schedule
                        <textarea rows={7} maxLength={4000} value={draft.schedule} onChange={event => edit('schedule', event.target.value)} />
                    </label>
                </div>
                <label>
                    Time zone
                    <input maxLength={80} value={draft.timezone} onChange={event => edit('timezone', event.target.value)} />
                </label>
                <label>
                    Finish when
                    <textarea rows={3} maxLength={800} value={draft.finish} onChange={event => edit('finish', event.target.value)} />
                </label>
                <p className={styles.source}>Suggested source <a href={starter.source.url}>{starter.source.title}</a></p>
                <div className={styles.actions}>
                    <button type="submit">Download draft</button>
                    <button type="button" onClick={copyDraft}>Copy draft</button>
                    <Link href={starter.href} prefetch={false}>{destinationLabels[starter.id]}</Link>
                </div>
                {copyNotice && <p role="status">{copyNotice}</p>}
            </form>
        </div>
    );
}
