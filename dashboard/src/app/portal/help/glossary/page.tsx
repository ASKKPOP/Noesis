/**
 * Glossary — /portal/help/glossary
 * Full Noēsis term reference with anchor IDs, letter jump nav, and cross-references.
 * Server component — no 'use client'.
 */

import { glossary } from '@/lib/help-content';

export default function GlossaryPage() {
  const letters = [...new Set(glossary.map(t => t.term[0]!.toUpperCase()))].sort();

  return (
    <div style={{ padding: '36px 40px', maxWidth: 760 }}>
      {/* Breadcrumb */}
      <div style={{ fontFamily: 'var(--mono-portal)', fontSize: 10, color: 'var(--muted)', marginBottom: 24, letterSpacing: '0.06em' }}>
        <a href="/portal/help" style={{ color: 'var(--bronze)', textDecoration: 'none' }}>Help</a>
        {' / Glossary'}
      </div>

      {/* Heading */}
      <h1 style={{ fontFamily: 'var(--serif)', fontSize: 30, fontWeight: 600, color: 'var(--ink)', marginBottom: 6, letterSpacing: '0.01em', lineHeight: 1.15 }}>Glossary</h1>
      <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)', marginBottom: 24, lineHeight: 1.5 }}>
        {glossary.length} terms from the Noēsis universe — definitions, relationships, and lore.
      </p>

      {/* Letter jump nav */}
      <div id="jump-nav" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 28 }}>
        {letters.map(letter => (
          <a
            key={letter}
            href={`#letter-${letter}`}
            style={{
              fontFamily: 'var(--mono-portal)', fontSize: 11, fontWeight: 600,
              color: 'var(--bronze)', textDecoration: 'none',
              background: 'var(--parchment)', border: '1px solid var(--rule)',
              borderRadius: 3, padding: '3px 8px',
            }}
          >
            {letter}
          </a>
        ))}
      </div>

      {/* Term list — grouped by first letter */}
      {letters.map(letter => {
        const group = glossary.filter(t => t.term[0]!.toUpperCase() === letter);
        return (
          <div key={letter} id={`letter-${letter}`} style={{ marginBottom: 32 }}>
            <div style={{
              fontFamily: 'var(--mono-portal)', fontSize: 9, fontWeight: 600,
              letterSpacing: '0.14em', textTransform: 'uppercase',
              color: 'var(--muted)', marginBottom: 10,
            }}>
              — {letter} —
            </div>
            <div style={{ background: 'var(--parchment)', border: '1px solid var(--rule)', borderRadius: 6, overflow: 'hidden' }}>
              <dl>
                {group.map((t, i) => (
                  <div
                    key={t.slug}
                    id={t.slug}
                    style={{
                      padding: '14px 22px',
                      borderBottom: i < group.length - 1 ? '1px solid var(--rule)' : 'none',
                    }}
                  >
                    <dt style={{
                      fontFamily: 'var(--mono-portal)', fontSize: 12, fontWeight: 600,
                      color: 'var(--bronze)', marginBottom: 5, letterSpacing: '0.02em',
                    }}>
                      {t.term}
                    </dt>
                    <dd style={{
                      fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--ink)',
                      lineHeight: 1.6, opacity: 0.85, marginBottom: t.related?.length ? 8 : 0,
                    }}>
                      {t.def}
                    </dd>
                    {t.related && t.related.length > 0 && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontFamily: 'var(--mono-portal)', fontSize: 9, color: 'var(--muted)', letterSpacing: '0.08em', alignSelf: 'center' }}>SEE ALSO:</span>
                        {t.related.map(slug => {
                          const linked = glossary.find(x => x.slug === slug);
                          return linked ? (
                            <a
                              key={slug}
                              href={`#${slug}`}
                              style={{
                                fontFamily: 'var(--mono-portal)', fontSize: 10,
                                color: 'var(--bronze)', textDecoration: 'none',
                                background: 'var(--parchment-2, var(--parchment))',
                                border: '1px solid var(--rule)',
                                borderRadius: 3, padding: '2px 6px',
                              }}
                            >
                              {linked.term}
                            </a>
                          ) : null;
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </dl>
            </div>
          </div>
        );
      })}
    </div>
  );
}
