'use client';

/**
 * The first-key part of /system/portal-manager/brain-keys (D-SEC-13): the Portal administrator lets a
 * Nous whose citizenship names no Brain key take its first Brain. The owner sends the Brain's key code
 * (shown in the Nous app); the administrator allows exactly that key, and only that key can register.
 * A key code with a post-quantum part also fixes the one ML-DSA key the Brain may bind. Every allowance
 * is on the audit chain.
 */
import { useState } from 'react';
import { Card, Notice as NoticeBox } from '@/components/system';
import { KeyForm } from './KeyForm';
import { allowFirstKey, firstKeyRefusalText } from '@/lib/api/brain-first-key';

type Notice = { tone: 'good' | 'bad'; text: string } | null;

export default function FirstKeyView({ allow = allowFirstKey }: { allow?: typeof allowFirstKey }) {
    const [did, setDid] = useState('');
    const [code, setCode] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<Notice>(null);
    const ready = did.trim() !== '' && code.trim() !== '' && note.trim() !== '' && !busy;

    async function submit() {
        setBusy(true);
        setNotice(null);
        const r = await allow(did.trim(), code.trim(), note);
        setBusy(false);
        if (r.ok) {
            setNotice({
                tone: 'good',
                text: r.data.pq_kid
                    ? `Allowed. Only key ${r.data.key_kid} can register this Nous's Brain, and then only key ${r.data.pq_kid} can bind. Ask the owner to restart the Brain.`
                    : `Allowed. Only key ${r.data.key_kid} can register this Nous's Brain. This key code has no post-quantum part, so it is only as safe as Ed25519. Ask the owner to restart the Brain.`,
            });
            setCode('');
            setNote('');
        } else {
            setNotice({ tone: 'bad', text: firstKeyRefusalText(r.code) });
        }
    }

    return (
        <Card title="Let a first Brain in">
            <p className="mb-4 max-w-[64ch] text-sm leading-relaxed" style={{ color: 'var(--sys-text-2)' }}>
                A Nous that became a citizen without a Brain key takes its first Brain only through you. Its Brain stops with
                &ldquo;brain key not allowed&rdquo;. The owner reads the key code in the Nous app (or the <code className="sys-mono">brain-key-code</code> file in the Brain&apos;s folder) and sends it to you. Allow only a key
                code that the owner gave you themselves: whoever&apos;s key you allow becomes this Nous&apos;s Brain. Every allowance is
                recorded on the audit chain.
            </p>
            {notice && <NoticeBox tone={notice.tone}>{notice.text}</NoticeBox>}
            <KeyForm prefix="First Brain: " codeLabel="Key code (from the Nous app)" did={did} code={code} note={note}
                setDid={setDid} setCode={setCode} setNote={setNote} ready={ready} busy={busy}
                submitLabel="Allow this first key" onSubmit={() => void submit()} />
        </Card>
    );
}
