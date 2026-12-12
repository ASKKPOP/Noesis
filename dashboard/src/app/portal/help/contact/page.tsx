'use client';

/**
 * /portal/help/contact — Contact Support (audit 2026-12-10 C5 & C7):
 * - Includes the "Brain key" subject so owners have a direct channel to send their Brain key code.
 * - Reads existing tickets via SWR (zero `useEffect`s).
 * - Clicking any ticket opens its full thread (`GET /api/v1/portal/support/tickets/:id`) inline so
 *   support replies show on the Portal help page as well as in Inbox and Nous for Mac.
 */
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import useSWR from 'swr';
import { supportSubjects, type SupportSubject } from '@/lib/help-content';

interface Ticket {
    id: string;
    subject: string;
    status: 'open' | 'closed';
    created_at?: string;
    created_at_ms?: number;
    reply_count?: number;
}

interface TicketReply {
    id: string;
    author: 'operator' | 'user';
    body: string;
    created_at_ms: number;
}

interface TicketThread {
    ticket: { id: string; subject: string; message: string; status: 'open' | 'closed' };
    replies: TicketReply[];
}

function initialSubject(param: string | null): SupportSubject {
    return (supportSubjects as readonly string[]).includes(param ?? '') ? (param as SupportSubject) : 'Bug Report';
}

function formatTicketDate(t: Ticket): string {
    if (typeof t.created_at_ms === 'number') return new Date(t.created_at_ms).toLocaleDateString();
    if (t.created_at) return new Date(t.created_at).toLocaleDateString();
    return '';
}

export default function ContactPage() {
    return (
        <Suspense fallback={null}>
            <ContactSupportView />
        </Suspense>
    );
}

function ContactSupportView() {
    const askedSubject = useSearchParams()?.get('subject') ?? null;
    const [subject, setSubject] = useState<SupportSubject>(() => initialSubject(askedSubject));
    const [message, setMessage] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState<string | null>(null);
    const [successId, setSuccessId] = useState<string | null>(null);
    const [openId, setOpenId] = useState<string | null>(null);
    const [threads, setThreads] = useState<Record<string, TicketThread | 'loading' | 'error'>>({});

    const { data, isLoading, mutate } = useSWR<{ tickets: Ticket[] }>(
        '/api/v1/portal/support/tickets',
        (url: string) =>
            fetch(url, { credentials: 'include' })
                .then((r) => (r.ok ? r.json() : { tickets: [] }))
                .catch(() => ({ tickets: [] })),
        { revalidateOnFocus: false, shouldRetryOnError: false },
    );
    const tickets = data?.tickets ?? [];

    async function toggleThread(id: string) {
        if (openId === id) {
            setOpenId(null);
            return;
        }
        setOpenId(id);
        if (threads[id] && threads[id] !== 'error') return;
        setThreads((prev) => ({ ...prev, [id]: 'loading' }));
        try {
            const r = await fetch(`/api/v1/portal/support/tickets/${encodeURIComponent(id)}`, { credentials: 'include' });
            if (!r.ok) {
                setThreads((prev) => ({ ...prev, [id]: 'error' }));
                return;
            }
            const body = (await r.json()) as TicketThread;
            setThreads((prev) => ({ ...prev, [id]: body }));
        } catch {
            setThreads((prev) => ({ ...prev, [id]: 'error' }));
        }
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setSubmitError(null);
        if (message.trim().length === 0) {
            setSubmitError('Please enter a message.');
            return;
        }
        if (message.trim().length > 1000) {
            setSubmitError('Message must be 1000 characters or fewer.');
            return;
        }
        setSubmitting(true);
        try {
            const res = await fetch('/api/v1/portal/support/tickets', {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ subject, message: message.trim() }),
            });
            const body = (await res.json()) as { id?: string; error?: string };
            if (!res.ok) {
                setSubmitError(body.error ?? 'Submission failed. Please try again.');
                return;
            }
            setSuccessId(body.id ?? null);
            setMessage('');
            await mutate();
        } catch {
            setSubmitError('Network error. Please check your connection and try again.');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div style={{ padding: '36px 40px', maxWidth: 680 }}>
            <div style={{ fontFamily: 'var(--mono-portal)', fontSize: 10, color: 'var(--muted)', marginBottom: 24, letterSpacing: '0.06em' }}>
                <Link href="/portal/help" style={{ color: 'var(--bronze)', textDecoration: 'none' }}>Help</Link>
                {' / Contact Support'}
            </div>

            <h1 style={{ fontFamily: 'var(--serif)', fontSize: 30, fontWeight: 600, color: 'var(--ink)', marginBottom: 6, letterSpacing: '0.01em', lineHeight: 1.15 }}>
                Contact Support
            </h1>
            <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)', marginBottom: 28, lineHeight: 1.5 }}>
                Report a bug, send a Brain key code, request a feature, or get help with your account. Select any ticket below to read replies.
            </p>

            {successId && (
                <div style={{
                    background: 'var(--parchment)', border: '1px solid var(--bronze)', borderRadius: 4,
                    padding: '12px 18px', marginBottom: 24,
                    fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--bronze)',
                }}>
                    Ticket submitted — ID: <span style={{ fontFamily: 'var(--mono-portal)', fontSize: 11 }}>{successId}</span>. Replies appear below and in your Inbox.
                </div>
            )}

            <form onSubmit={handleSubmit} style={{ marginBottom: 40 }}>
                <div style={{ marginBottom: 16 }}>
                    <label htmlFor="support-subject" style={{ display: 'block', fontFamily: 'var(--mono-portal)', fontSize: 9, fontWeight: 600, letterSpacing: '0.12em', color: 'var(--muted)', textTransform: 'uppercase', marginBottom: 6 }}>
                        Subject
                    </label>
                    <select
                        id="support-subject"
                        aria-label="Subject"
                        value={subject}
                        onChange={(e) => setSubject(e.target.value as SupportSubject)}
                        style={{
                            width: '100%', padding: '9px 12px', borderRadius: 4,
                            border: '1px solid var(--rule)', background: 'var(--parchment)',
                            color: 'var(--ink)', fontFamily: 'var(--sans-portal)', fontSize: 13,
                        }}
                    >
                        {supportSubjects.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                </div>

                <div style={{ marginBottom: 16 }}>
                    <label htmlFor="support-message" style={{ display: 'block', fontFamily: 'var(--mono-portal)', fontSize: 9, fontWeight: 600, letterSpacing: '0.12em', color: 'var(--muted)', textTransform: 'uppercase', marginBottom: 6 }}>
                        Message
                    </label>
                    <textarea
                        id="support-message"
                        aria-label="Message"
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        maxLength={1000}
                        rows={6}
                        placeholder={subject === 'Brain key' ? 'Include your Nous ID (did:noesis:nous:…) and the public Brain key code shown in Nous for Mac…' : 'Describe the issue or request in detail...'}
                        style={{
                            width: '100%', boxSizing: 'border-box', padding: '10px 14px', borderRadius: 4,
                            border: '1px solid var(--rule)', background: 'var(--parchment)',
                            color: 'var(--ink)', fontFamily: 'var(--sans-portal)', fontSize: 13,
                            lineHeight: 1.6, resize: 'vertical',
                        }}
                    />
                    <div style={{ fontFamily: 'var(--mono-portal)', fontSize: 10, color: 'var(--muted)', marginTop: 4, textAlign: 'right', letterSpacing: '0.04em' }}>
                        {message.length}/1000
                    </div>
                </div>

                {submitError && (
                    <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: '#c0392b', marginBottom: 12 }}>
                        {submitError}
                    </p>
                )}

                <button
                    type="submit"
                    disabled={submitting}
                    style={{
                        padding: '10px 24px', borderRadius: 4, border: 'none', cursor: submitting ? 'not-allowed' : 'pointer',
                        background: submitting ? 'var(--muted)' : 'var(--bronze)',
                        color: 'var(--parchment)', fontFamily: 'var(--mono-portal)', fontSize: 11,
                        fontWeight: 600, letterSpacing: '0.1em', textTransform: 'uppercase',
                    }}
                >
                    {submitting ? 'Submitting...' : 'Submit Ticket'}
                </button>
            </form>

            <div>
                <div style={{ fontFamily: 'var(--mono-portal)', fontSize: 9, fontWeight: 600, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 12 }}>
                    Your Tickets
                </div>
                {isLoading ? (
                    <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)' }}>Loading...</p>
                ) : tickets.length === 0 ? (
                    <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)' }}>No tickets yet.</p>
                ) : (
                    <div style={{ background: 'var(--parchment)', border: '1px solid var(--rule)', borderRadius: 6, overflow: 'hidden' }}>
                        {tickets.map((t, i) => {
                            const expanded = openId === t.id;
                            const thread = threads[t.id];
                            return (
                                <div key={t.id} style={{ borderBottom: i < tickets.length - 1 ? '1px solid var(--rule)' : 'none' }}>
                                    <button
                                        type="button"
                                        aria-expanded={expanded}
                                        data-testid={`ticket-row-${t.id}`}
                                        onClick={() => void toggleThread(t.id)}
                                        style={{
                                            width: '100%', display: 'flex', alignItems: 'center', gap: 16, padding: '12px 20px',
                                            background: 'transparent', border: 'none', textAlign: 'left', cursor: 'pointer',
                                        }}
                                    >
                                        <span style={{
                                            fontFamily: 'var(--mono-portal)', fontSize: 9, fontWeight: 600,
                                            letterSpacing: '0.08em', textTransform: 'uppercase',
                                            color: t.status === 'open' ? 'var(--bronze)' : 'var(--muted)',
                                            background: 'var(--parchment-2, var(--parchment))',
                                            border: '1px solid var(--rule)', borderRadius: 2, padding: '2px 6px',
                                            flexShrink: 0,
                                        }}>
                                            {t.status}
                                        </span>
                                        <span style={{ flex: 1, fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--ink)' }}>
                                            {t.subject}
                                        </span>
                                        <span style={{ fontFamily: 'var(--mono-portal)', fontSize: 10, color: 'var(--muted)', letterSpacing: '0.04em', flexShrink: 0 }}>
                                            {formatTicketDate(t)}
                                        </span>
                                    </button>
                                    {expanded && (
                                        <div data-testid={`ticket-thread-${t.id}`} style={{ padding: '0 20px 16px 20px', fontFamily: 'var(--sans-portal)', fontSize: 13 }}>
                                            {thread === 'loading' && <p style={{ color: 'var(--muted)', margin: 0 }}>Loading thread…</p>}
                                            {thread === 'error' && <p style={{ color: '#c0392b', margin: 0 }}>Could not load this ticket thread.</p>}
                                            {thread && thread !== 'loading' && thread !== 'error' && (
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                                    <div style={{ padding: '10px 12px', borderRadius: 4, border: '1px solid var(--rule)' }}>
                                                        <div style={{ fontSize: 10, fontFamily: 'var(--mono-portal)', color: 'var(--muted)', marginBottom: 4 }}>YOU</div>
                                                        <div style={{ color: 'var(--ink)', whiteSpace: 'pre-wrap' }}>{thread.ticket.message}</div>
                                                    </div>
                                                    {thread.replies.length === 0 ? (
                                                        <p style={{ color: 'var(--muted)', fontSize: 12, margin: 0 }}>No replies yet.</p>
                                                    ) : (
                                                        thread.replies.map((r) => (
                                                            <div key={r.id} style={{ padding: '10px 12px', borderRadius: 4, border: '1px solid var(--rule)' }}>
                                                                <div style={{ fontSize: 10, fontFamily: 'var(--mono-portal)', color: r.author === 'operator' ? 'var(--bronze)' : 'var(--muted)', marginBottom: 4 }}>
                                                                    {r.author === 'operator' ? 'SUPPORT' : 'YOU'}
                                                                </div>
                                                                <div style={{ color: 'var(--ink)', whiteSpace: 'pre-wrap' }}>{r.body}</div>
                                                            </div>
                                                        ))
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
