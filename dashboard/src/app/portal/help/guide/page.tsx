'use client';
import { useId } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { STEP_DONE, steps, type HelpProgress } from '@/lib/help-content';

export default function GuidePage() {
  const instanceId = useId();
  const { data: progress = null, isLoading: loading } = useSWR<HelpProgress | null>(
    ['portal-help-guide-progress', instanceId],
    async () => {
      try {
        const r = await fetch('/api/v1/portal/human/me/progress', { credentials: 'include' });
        return r.ok ? ((await r.json()) as HelpProgress) : null;
      } catch {
        return null;
      }
    },
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );

  const completedCount = progress
    ? steps.filter(s => STEP_DONE[s.mark](progress)).length
    : 0;

  return (
    <div style={{ padding: '36px 40px', maxWidth: 680 }}>
      {/* Breadcrumb */}
      <div style={{ fontFamily: 'var(--mono-portal)', fontSize: 10, color: 'var(--muted)', marginBottom: 24, letterSpacing: '0.06em' }}>
        <Link href="/portal/help" style={{ color: 'var(--bronze)', textDecoration: 'none' }}>Help</Link>
        {' / Getting Started'}
      </div>

      {/* Heading */}
      <h1 style={{ fontFamily: 'var(--serif)', fontSize: 30, fontWeight: 600, color: 'var(--ink)', marginBottom: 6, letterSpacing: '0.01em', lineHeight: 1.15 }}>
        Getting Started
      </h1>
      <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)', marginBottom: 28, lineHeight: 1.5 }}>
        {loading
          ? 'Loading your progress...'
          : progress
            ? `${completedCount} of ${steps.length} steps complete.`
            : `${steps.length} steps to explore the Grid.`}
      </p>

      {/* Step list */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {steps.map((step) => {
          const isDone = progress ? STEP_DONE[step.mark](progress) : false;
          return (
            <div
              key={step.n}
              style={{
                background: 'var(--parchment)',
                border: `1px solid ${isDone ? 'var(--bronze)' : 'var(--rule)'}`,
                borderRadius: 6,
                padding: '16px 20px',
                display: 'flex',
                gap: 16,
                alignItems: 'flex-start',
                opacity: loading ? 0.6 : 1,
              }}
            >
              {/* Step number / checkmark */}
              <div style={{
                width: 28, height: 28, borderRadius: '50%', flexShrink: 0,
                background: isDone ? 'var(--bronze)' : 'var(--parchment-2, var(--parchment))',
                border: `1px solid ${isDone ? 'var(--bronze)' : 'var(--rule)'}`,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontFamily: 'var(--mono-portal)', fontSize: 11, fontWeight: 600,
                color: isDone ? 'var(--parchment)' : 'var(--muted)',
              }}>
                {isDone ? '✓' : step.n}
              </div>

              {/* Content */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 14, fontWeight: 600, color: 'var(--ink)', marginBottom: 4, letterSpacing: '0.01em' }}>
                  {step.title}
                  {isDone && (
                    <span style={{ marginLeft: 8, fontFamily: 'var(--mono-portal)', fontSize: 9, letterSpacing: '0.1em', color: 'var(--bronze)', background: 'var(--parchment-2, var(--parchment))', border: '1px solid var(--bronze)', borderRadius: 2, padding: '2px 5px' }}>
                      DONE
                    </span>
                  )}
                </p>
                <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)', lineHeight: 1.5, marginBottom: 10 }}>
                  {step.desc}
                </p>
                <Link
                  href={step.href}
                  style={{
                    fontFamily: 'var(--mono-portal)', fontSize: 10, fontWeight: 600,
                    letterSpacing: '0.08em', color: isDone ? 'var(--muted)' : 'var(--bronze)',
                    textDecoration: 'none',
                  }}
                >
                  {step.cta} →
                </Link>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
