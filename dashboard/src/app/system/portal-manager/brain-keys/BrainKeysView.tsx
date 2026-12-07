'use client';

/**
 * The Brain keys view for /system/portal-manager/brain-keys (D-PQC-08): the Portal administrator lets
 * a Brain that lost its ML-DSA token key back in. The owner sends the Brain's new key code (shown in
 * the Nous app); the administrator allows exactly that key, and the Brain's next start binds it. The
 * old key stays bound until then, so nothing opens in between. Every allowance is on the audit chain.
 */
import { useState } from 'react';
import { Card, Notice as NoticeBox } from '@/components/system';
import { KeyForm } from './KeyForm';
import { allowPqRebind, rebindRefusalText } from '@/lib/api/brain-pq-rebind';

type Notice = { tone: 'good' | 'bad'; text: string } | null;

export default function BrainKeysView({ allow = allowPqRebind }: { allow?: typeof allowPqRebind }) {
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
            setNotice({ tone: 'good', text: `Allowed. The Brain binds key ${r.data.new_kid} at its next start; until then key ${r.data.old_kid} stays bound.` });
            setCode('');
            setNote('');
        } else {
            setNotice({ tone: 'bad', text: rebindRefusalText(r.code) });
        }
    }

    return (
        <Card title="Let a Brain back in">
            <p className="mb-4 max-w-[64ch] text-sm leading-relaxed" style={{ color: 'var(--sys-text-2)' }}>
                A Brain that lost its post-quantum key stops with &ldquo;key already bound&rdquo;. Its owner reads the new key code in
                the Nous app and sends it to you. Allow only a key code that the owner gave you themselves: whoever&apos;s key you allow can
                act as this Nous. The old key stays bound until the Brain binds the new one, and every allowance is recorded on the audit chain.
            </p>
            {notice && <NoticeBox tone={notice.tone}>{notice.text}</NoticeBox>}
            <KeyForm prefix="" codeLabel="New key code (from the Nous app)" did={did} code={code} note={note}
                setDid={setDid} setCode={setCode} setNote={setNote} ready={ready} busy={busy}
                submitLabel="Allow this key" onSubmit={() => void submit()} />
        </Card>
    );
}
