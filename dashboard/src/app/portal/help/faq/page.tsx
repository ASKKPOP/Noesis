'use client';

import { useState } from 'react';
import Link from 'next/link';
import { faq } from '@/lib/help-content';

export default function FaqPage() {
  const [query, setQuery] = useState('');
  const q = query.toLowerCase();

  const filtered = faq.map(cat => ({
    ...cat,
    items: cat.items.filter(
      item => item.q.toLowerCase().includes(q) || item.a.toLowerCase().includes(q)
    ),
  })).filter(cat => cat.items.length > 0);

  return (
    <div style={{ padding: '36px 40px', maxWidth: 720 }}>
      {/* Breadcrumb */}
      <div style={{ fontFamily: 'var(--mono-portal)', fontSize: 10, color: 'var(--muted)', marginBottom: 24, letterSpacing: '0.06em' }}>
        <Link href="/portal/help" style={{ color: 'var(--bronze)', textDecoration: 'none' }}>Help</Link>
        {' / FAQ'}
      </div>

      {/* Heading */}
      <h1 style={{ fontFamily: 'var(--serif)', fontSize: 30, fontWeight: 600, color: 'var(--ink)', marginBottom: 6, letterSpacing: '0.01em', lineHeight: 1.15 }}>
        Frequently Asked Questions
      </h1>
      <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)', marginBottom: 28, lineHeight: 1.5 }}>
        {faq.reduce((n, c) => n + c.items.length, 0)} answers across {faq.length} categories.
      </p>

      {/* Search */}
      <input
        type="search"
        value={query}
        onChange={e => setQuery(e.target.value)}
        placeholder="Filter questions..."
        style={{
          width: '100%', boxSizing: 'border-box', marginBottom: 28,
          padding: '9px 14px', borderRadius: 4, border: '1px solid var(--rule)',
          background: 'var(--parchment)', color: 'var(--ink)',
          fontFamily: 'var(--sans-portal)', fontSize: 13,
          outline: 'none',
        }}
      />

      {/* Category accordion sections */}
      {filtered.map(cat => (
        <section key={cat.category} style={{ marginBottom: 28 }}>
          <div style={{ fontFamily: 'var(--mono-portal)', fontSize: 9, fontWeight: 600, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 10 }}>
            {cat.category}
          </div>
          <div style={{ background: 'var(--parchment)', border: '1px solid var(--rule)', borderRadius: 6, overflow: 'hidden' }}>
            {cat.items.map((item, i) => (
              <details
                key={item.q}
                style={{ borderBottom: i < cat.items.length - 1 ? '1px solid var(--rule)' : 'none' }}
              >
                <summary style={{
                  padding: '14px 20px', listStyle: 'none', cursor: 'pointer',
                  fontFamily: 'var(--sans-portal)', fontSize: 13, fontWeight: 600,
                  color: 'var(--ink)', letterSpacing: '0.01em',
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                }}>
                  {item.q}
                  <span style={{ fontFamily: 'var(--mono-portal)', fontSize: 14, color: 'var(--muted)', flexShrink: 0, marginLeft: 12 }}>+</span>
                </summary>
                <div style={{ padding: '0 20px 14px', fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>
                  {item.a}
                </div>
              </details>
            ))}
          </div>
        </section>
      ))}

      {filtered.length === 0 && (
        <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)', textAlign: 'center', padding: '32px 0' }}>
          No results for &ldquo;{query}&rdquo;. Try a different search or{' '}
          <Link href="/portal/help/contact" style={{ color: 'var(--bronze)', textDecoration: 'none' }}>contact support</Link>.
        </p>
      )}
    </div>
  );
}
