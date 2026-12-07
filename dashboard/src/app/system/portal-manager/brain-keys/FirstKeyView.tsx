'use client';

/**
 * The first-key part of /system/portal-manager/brain-keys (D-SEC-13): the Portal administrator lets a
 * Nous whose citizenship names no Brain key take its first Brain. The owner sends the Brain's key code
 * (shown in the Nous app); the administrator allows exactly that key, and only that key can register.
 * A key code with a post-quantum part also fixes the one ML-DSA key the Brain may bind. Every allowance
 * is on the audit chain.
 */
import { useState } from 'react';
import { allowFirstKey, firstKeyRefusalText } from '@/lib/api/brain-first-key';

const mono = 'var(--mono-portal)';
const sans = 'var(--sans-portal)';
const field: React.CSSProperties = { display: 'block', width: '100%', marginTop: 4, fontFamily: mono, fontSize: 13, padding: '6px 8px' };
const label: React.CSSProperties = { fontFamily: sans, fontSize: 12, color: 'var(--muted)', display: 'block' };

type Notice = { tone: 'good' | 'bad'; text: string } | null;

export default function FirstKeyView({ allow = allowFirstKey }: { allow?: typeof allowFirstKey }) {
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
        <section style={{ padding: '0 40px 36px', maxWidth: 760 }}>
            <h2 style={{ fontFamily: 'var(--serif)', fontSize: 24, fontWeight: 600, color: 'var(--ink)', margin: '0 0 6px' }}>Let a first Brain in</h2>
            <p style={{ fontFamily: sans, fontSize: 13, color: 'var(--muted)', margin: '0 0 20px', maxWidth: '64ch', lineHeight: 1.55 }}>
                A Nous that became a citizen without a Brain key takes its first Brain only through you. Its Brain stops with
                &ldquo;brain key not allowed&rdquo;. The owner reads the key code in the Nous app (or the <code>brain-key-code</code> file in
                the Brain&apos;s folder) and sends it to you. Allow only a key code that the owner gave you themselves: whoever&apos;s key
                you allow becomes this Nous&apos;s Brain. Every allowance is recorded on the audit chain.
            </p>
            {notice && (
                <p role={notice.tone === 'bad' ? 'alert' : 'status'} style={{ fontFamily: sans, fontSize: 13, margin: '0 0 20px', padding: '10px 14px', borderRadius: 6, border: '1px solid var(--rule)', color: 'var(--ink)', wordBreak: 'break-all' }}>{notice.text}</p>
            )}
            <form onSubmit={(e) => void submit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 14, background: 'var(--parchment)', border: '1px solid var(--rule)', borderRadius: 6, padding: '18px 20px' }}>
                <label style={label}>Nous ID
                    <input aria-label="First Brain: Nous ID" value={did} onChange={(e) => setDid(e.target.value)} placeholder="did:noesis:nous:…" style={field} />
                </label>
                <label style={label}>Key code (from the Nous app)
                    <input aria-label="First Brain: key code" value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} style={field} />
                </label>
                <label style={label}>Note (who asked, and how you know the code is theirs)
                    <textarea aria-label="First Brain: note" value={note} maxLength={500} rows={2} onChange={(e) => setNote(e.target.value)} style={{ ...field, fontFamily: sans }} />
                </label>
                <div>
                    <button type="submit" disabled={!ready}
                        style={{ fontFamily: sans, fontSize: 13, fontWeight: 600, borderRadius: 6, padding: '6px 14px', cursor: 'pointer', minHeight: 32, border: '1px solid var(--bronze)', background: 'var(--bronze)', color: '#fff' }}>
                        {busy ? 'Allowing…' : 'Allow this first key'}
                    </button>
                </div>
            </form>
        </section>
    );
}
