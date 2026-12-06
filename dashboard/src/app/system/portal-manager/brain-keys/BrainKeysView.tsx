'use client';

/**
 * The Brain keys view for /system/portal-manager/brain-keys (D-PQC-08): the Portal administrator lets
 * a Brain that lost its ML-DSA token key back in. The owner sends the Brain's new key code (shown in
 * the Nous app); the administrator allows exactly that key, and the Brain's next start binds it. The
 * old key stays bound until then, so nothing opens in between. Every allowance is on the audit chain.
 */
import { useState } from 'react';
import Link from 'next/link';
import { allowPqRebind, rebindRefusalText } from '@/lib/api/brain-pq-rebind';

const mono = 'var(--mono-portal)';
const sans = 'var(--sans-portal)';
const field: React.CSSProperties = { display: 'block', width: '100%', marginTop: 4, fontFamily: mono, fontSize: 13, padding: '6px 8px' };
const label: React.CSSProperties = { fontFamily: sans, fontSize: 12, color: 'var(--muted)', display: 'block' };

type Notice = { tone: 'good' | 'bad'; text: string } | null;

export default function BrainKeysView({ allow = allowPqRebind }: { allow?: typeof allowPqRebind }) {
    const [did, setDid] = useState('');
    const [code, setCode] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<Notice>(null);
    const ready = did.trim() !== '' && code.trim() !== '' && note.trim() !== '' && !busy;

    async function submit(e: React.FormEvent) {
        e.preventDefault();
        if (!ready) return;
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
        <div style={{ padding: '36px 40px', maxWidth: 760 }}>
            <div style={{ fontFamily: mono, fontSize: 9, fontWeight: 600, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 8 }}>Portal Manager · Brain keys</div>
            <h1 style={{ fontFamily: 'var(--serif)', fontSize: 32, fontWeight: 600, color: 'var(--ink)', margin: '0 0 6px' }}>Let a Brain back in</h1>
            <p style={{ fontFamily: sans, fontSize: 13, color: 'var(--muted)', margin: '0 0 28px', maxWidth: '64ch', lineHeight: 1.55 }}>
                A Brain that lost its post-quantum token key stops with &ldquo;key already bound&rdquo;. Its owner reads the new key code in
                the Nous app and sends it to you. Allow only a key code that the owner gave you themselves: whoever&apos;s key you allow can
                act as this Nous. The old key stays bound until the Brain binds the new one, and every allowance is recorded on the audit
                chain. <Link href="/system/portal-manager" style={{ color: 'var(--bronze)' }}>Back to Portal Manager</Link>
            </p>
            {notice && (
                <p role={notice.tone === 'bad' ? 'alert' : 'status'} style={{ fontFamily: sans, fontSize: 13, margin: '0 0 20px', padding: '10px 14px', borderRadius: 6, border: '1px solid var(--rule)', color: 'var(--ink)', wordBreak: 'break-all' }}>{notice.text}</p>
            )}
            <form onSubmit={(e) => void submit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 14, background: 'var(--parchment)', border: '1px solid var(--rule)', borderRadius: 6, padding: '18px 20px' }}>
                <label style={label}>Nous ID
                    <input aria-label="Nous ID" value={did} onChange={(e) => setDid(e.target.value)} placeholder="did:noesis:nous:…" style={field} />
                </label>
                <label style={label}>New key code (from the Nous app)
                    <input aria-label="Key code" value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} style={field} />
                </label>
                <label style={label}>Note (who asked, and how you know the code is theirs)
                    <textarea aria-label="Note" value={note} maxLength={500} rows={2} onChange={(e) => setNote(e.target.value)} style={{ ...field, fontFamily: sans }} />
                </label>
                <div>
                    <button type="submit" disabled={!ready}
                        style={{ fontFamily: sans, fontSize: 13, fontWeight: 600, borderRadius: 6, padding: '6px 14px', cursor: 'pointer', minHeight: 32, border: '1px solid var(--bronze)', background: 'var(--bronze)', color: '#fff' }}>
                        {busy ? 'Allowing…' : 'Allow this key'}
                    </button>
                </div>
            </form>
        </div>
    );
}
