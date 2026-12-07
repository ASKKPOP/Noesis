'use client';

/**
 * The form both Brain-key cards share: Nous ID, the key code the owner sent, and a note on how the
 * administrator knows the code is theirs. The caller owns the state and the submit.
 */
import type { FormEvent } from 'react';
import { Button } from '@/components/system';

export interface KeyFormProps {
    /** Prefix for the fields' accessible names ('' or 'First Brain: '). */
    prefix: string;
    codeLabel: string;
    did: string; code: string; note: string;
    setDid: (v: string) => void; setCode: (v: string) => void; setNote: (v: string) => void;
    ready: boolean; busy: boolean;
    submitLabel: string;
    onSubmit: () => void;
}

const fieldClass = 'mt-1 block w-full rounded-md border bg-white px-2.5 py-1.5 text-sm';
const fieldStyle = { borderColor: 'var(--sys-border)', color: 'var(--sys-text)' };
const labelClass = 'block text-xs font-medium';
const labelStyle = { color: 'var(--sys-text-2)' };

export function KeyForm(p: KeyFormProps) {
    const first = p.prefix !== '';
    function submit(e: FormEvent) {
        e.preventDefault();
        if (p.ready) p.onSubmit();
    }
    return (
        <form onSubmit={submit} className="flex flex-col gap-3.5">
            <label className={labelClass} style={labelStyle}>Nous ID
                <input aria-label={`${p.prefix}Nous ID`} value={p.did} onChange={(e) => p.setDid(e.target.value)}
                    placeholder="did:noesis:nous:…" className={`${fieldClass} sys-mono`} style={fieldStyle} />
            </label>
            <label className={labelClass} style={labelStyle}>{p.codeLabel}
                <input aria-label={first ? `${p.prefix}key code` : 'Key code'} value={p.code} onChange={(e) => p.setCode(e.target.value)}
                    spellCheck={false} className={`${fieldClass} sys-mono`} style={fieldStyle} />
            </label>
            <label className={labelClass} style={labelStyle}>Note (who asked, and how you know the code is theirs)
                <textarea aria-label={first ? `${p.prefix}note` : 'Note'} value={p.note} maxLength={500} rows={2}
                    onChange={(e) => p.setNote(e.target.value)} className={fieldClass} style={fieldStyle} />
            </label>
            <div><Button type="submit" disabled={!p.ready}>{p.busy ? 'Allowing…' : p.submitLabel}</Button></div>
        </form>
    );
}
