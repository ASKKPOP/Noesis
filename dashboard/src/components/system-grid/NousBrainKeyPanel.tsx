'use client';

/**
 * Unified "Brain key" panel (audit 2026-12-10 C5, P-BRAINKEYUI-01): reads the Nous's current Brain
 * token and first-key allowance from `GET /api/v1/grid-manager/brain-keys`, shows the standing to any
 * system user, and gives a tier-5 administrator one single form that automatically calls
 * `allowFirstKey` (when no Brain has registered yet) or `allowPqRebind` (when a Brain with an ML-DSA
 * key lost its post-quantum key). Owners send their key code via a Support ticket with subject
 * "Brain key".
 */
import { useState, type FormEvent } from 'react';
import { Button, Card, Notice, StatusTag } from '@/components/system';
import { useSystemData } from '@/lib/use-system-data';
import { formatDateTime } from '@/lib/system-format';
import { oversightPath, type BrainKeysResponse } from '@/lib/grid-oversight';
import { BRAIN_KEY_NOTE_MAX, canSubmitBrainKey, classifyBrainKey } from '@/lib/brain-key-decision';
import { allowFirstKey, firstKeyRefusalText } from '@/lib/api/brain-first-key';
import { allowPqRebind, rebindRefusalText } from '@/lib/api/brain-pq-rebind';

export interface NousBrainKeyPanelProps {
    /** Fixed Nous DID (on `/system/grid/nous/[did]`). Omit on `/system/portal-manager/brain-keys` where the admin picks or types one. */
    fixedDid?: string;
    selectedDid?: string;
    onSelectDid?: (did: string) => void;
    canManage: boolean;
    /** Optional pre-loaded `brain-keys` data when parent already fetched the full list. */
    preloaded?: BrainKeysResponse | null;
    onChanged?: () => void;
}

export function NousBrainKeyPanel({
    fixedDid,
    selectedDid,
    onSelectDid,
    canManage,
    preloaded,
    onChanged,
}: NousBrainKeyPanelProps) {
    const [typedDid, setTypedDid] = useState('');
    const did = (fixedDid ?? selectedDid ?? typedDid).trim();
    const shouldFetch = preloaded === undefined && did.length > 0;
    const { data: fetched, mutate } = useSystemData<BrainKeysResponse>(
        shouldFetch ? oversightPath('brain-keys', { q: did }) : null,
    );
    const data = preloaded !== undefined ? preloaded : fetched?.ok ? fetched.data : null;

    const [code, setCode] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);

    const kase = classifyBrainKey(did, data);
    const ready = canManage && !busy && canSubmitBrainKey(kase.action, did, code, note);

    async function submit(e: FormEvent) {
        e.preventDefault();
        if (!ready) return;
        setBusy(true);
        setNotice(null);
        if (kase.action === 'first_key') {
            const r = await allowFirstKey(did, code.trim(), note);
            setBusy(false);
            if (r.ok) {
                setNotice({
                    tone: 'good',
                    text: r.data.pq_kid
                        ? `Allowed first key ${r.data.key_kid} (and post-quantum key ${r.data.pq_kid}) for ${r.data.brain_did}. Ask the owner to restart the Brain.`
                        : `Allowed first key ${r.data.key_kid} for ${r.data.brain_did}. Ask the owner to restart the Brain.`,
                });
                setCode('');
                setNote('');
                await mutate();
                onChanged?.();
            } else {
                setNotice({ tone: 'bad', text: firstKeyRefusalText(r.code) });
            }
            return;
        }
        if (kase.action === 'pq_rebind') {
            const r = await allowPqRebind(did, code.trim(), note);
            setBusy(false);
            if (r.ok) {
                setNotice({
                    tone: 'good',
                    text: `Allowed new post-quantum key ${r.data.new_kid} (replacing ${r.data.old_kid}) for ${r.data.brain_did}. Ask the owner to restart the Brain.`,
                });
                setCode('');
                setNote('');
                await mutate();
                onChanged?.();
            } else {
                setNotice({ tone: 'bad', text: rebindRefusalText(r.code) });
            }
        }
    }

    const badge = (() => {
        if (!did) return null;
        switch (kase.action) {
            case 'first_key':
                return <StatusTag tone={kase.pendingFirstKey ? 'info' : 'neutral'}>{kase.pendingFirstKey ? 'First key allowed (waiting)' : 'No Brain registered yet'}</StatusTag>;
            case 'pq_rebind':
                return <StatusTag tone={kase.rebindWaiting ? 'warn' : 'good'}>{kase.rebindWaiting ? 'PQ rebind waiting' : 'ML-DSA key bound'}</StatusTag>;
            case 'self_binds_pq':
                return <StatusTag tone="info">Registered (no ML-DSA key yet)</StatusTag>;
            case 'revoked':
                return <StatusTag tone="bad">Revoked</StatusTag>;
        }
    })();

    return (
        <Card title="Brain key" actions={badge}>
            <p className="mb-3 max-w-[64ch] text-sm leading-relaxed" style={{ color: 'var(--sys-text-2)' }}>
                Owners send their public Brain key code in a Support ticket with subject <strong>Brain key</strong>.
                This panel checks the Nous&apos;s current key record and picks the right action automatically (first Brain registration or post-quantum key replacement).
            </p>

            {did && (
                <div className="mb-3 text-xs" style={{ color: 'var(--sys-text-2)' }} data-testid="brain-key-standing">
                    {kase.action === 'first_key' && (
                        kase.pendingFirstKey
                            ? `A first-key allowance is waiting for ${did}${kase.pqPinned ? ' (ML-DSA pinned)' : ''}. Submitting a new code replaces it.`
                            : `No Brain token is registered for ${did} yet. Allowing a key code lets its first Brain register.`
                    )}
                    {kase.action === 'pq_rebind' && (
                        `Registered${kase.issuedAtMs ? ` ${formatDateTime(kase.issuedAtMs)}` : ''} · ML-DSA bound${kase.hasKemKey ? ' · ML-KEM bound' : ''}${kase.rebindWaiting ? ' · a replacement ML-DSA key is already allowed and waiting for restart' : ''}. Allowing a key code lets it replace a lost ML-DSA key.`
                    )}
                    {kase.action === 'self_binds_pq' && (
                        `This Brain is registered${kase.issuedAtMs ? ` (${formatDateTime(kase.issuedAtMs)})` : ''} and has no ML-DSA key bound yet — it binds its post-quantum key automatically on start, so nothing needs to be allowed.`
                    )}
                    {kase.action === 'revoked' && (
                        `This Brain's token is revoked${kase.revokedAtTick !== null ? ` (tick ${kase.revokedAtTick.toLocaleString()})` : ''}. Key allowances are disabled.`
                    )}
                </div>
            )}

            {notice && <div className="mb-3"><Notice tone={notice.tone}>{notice.text}</Notice></div>}

            {canManage && (
                <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
                    {fixedDid === undefined && (
                        <label className="block text-xs font-medium" style={{ color: 'var(--sys-text-2)' }}>
                            Nous ID
                            <input
                                aria-label="Nous ID"
                                value={selectedDid ?? typedDid}
                                onChange={(e) => (onSelectDid ? onSelectDid(e.target.value) : setTypedDid(e.target.value))}
                                placeholder="did:noesis:nous:…"
                                className="sys-mono mt-1 block w-full rounded-md border bg-white px-2.5 py-1.5 text-sm"
                                style={{ borderColor: 'var(--sys-border)', color: 'var(--sys-text)' }}
                            />
                        </label>
                    )}
                    {(kase.action === 'first_key' || kase.action === 'pq_rebind') && (
                        <>
                            <label className="block text-xs font-medium" style={{ color: 'var(--sys-text-2)' }}>
                                Key code (from the owner&apos;s Brain key support ticket)
                                <input
                                    aria-label="Key code"
                                    value={code}
                                    onChange={(e) => setCode(e.target.value)}
                                    spellCheck={false}
                                    className="sys-mono mt-1 block w-full rounded-md border bg-white px-2.5 py-1.5 text-sm"
                                    style={{ borderColor: 'var(--sys-border)', color: 'var(--sys-text)' }}
                                />
                            </label>
                            <label className="block text-xs font-medium" style={{ color: 'var(--sys-text-2)' }}>
                                Note (ticket or verification reference)
                                <textarea
                                    aria-label="Note"
                                    value={note}
                                    maxLength={BRAIN_KEY_NOTE_MAX}
                                    rows={2}
                                    onChange={(e) => setNote(e.target.value)}
                                    className="mt-1 block w-full rounded-md border bg-white px-2.5 py-1.5 text-sm"
                                    style={{ borderColor: 'var(--sys-border)', color: 'var(--sys-text)' }}
                                />
                            </label>
                            <div>
                                <Button type="submit" disabled={!ready}>
                                    {busy
                                        ? 'Allowing…'
                                        : kase.action === 'first_key'
                                            ? 'Allow first Brain key'
                                            : 'Allow replacement ML-DSA key'}
                                </Button>
                            </div>
                        </>
                    )}
                </form>
            )}
        </Card>
    );
}
