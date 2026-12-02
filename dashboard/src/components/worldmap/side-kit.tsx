/**
 * The map side panel's parts, drawn like the Nous app's Chat panel: plain section titles over a
 * divider, rows with a label on the left and the value on the right (with a status dot), and a
 * stacked bar with its legend.
 */

import { colour, percent, shares } from './side-bar';

export const INK = { text: '#e8ecf4', dim: '#8d96aa', line: '#1f2738', ok: '#4fae7a', warn: '#c96442', off: '#4a5263' };

export function Section({ title, children, testId }: { title: string; children: React.ReactNode; testId?: string }): React.ReactElement {
    return (
        <section style={K.section} data-testid={testId}>
            <h2 style={K.title}>{title}</h2>
            {children}
        </section>
    );
}

export function Row({ label, value, dot, title }: { label: React.ReactNode; value?: React.ReactNode; dot?: string; title?: string }): React.ReactElement {
    return (
        <div style={K.row} title={title}>
            <span style={K.label}>{label}</span>
            {value !== undefined && <span style={K.value}>{value}</span>}
            {dot && <span style={{ ...K.dot, background: dot }} aria-hidden />}
        </div>
    );
}

/** A stacked bar of `parts`, and, unless `legend` is false, one legend row per part. */
export function Bar({ parts, legend = true, label }: { parts: { name: string; value: number }[]; legend?: boolean; label: string }): React.ReactElement {
    const s = shares(parts.map((p) => p.value));
    return (
        <>
            <div style={K.bar} role="img" aria-label={label}>
                {parts.map((p, i) => (s[i] > 0 ? <span key={p.name} style={{ flex: `${s[i]} 0 0`, minWidth: 3, background: colour(i) }} /> : null))}
            </div>
            {legend && parts.map((p, i) => (
                <div key={p.name} style={K.legend}>
                    <span style={{ ...K.swatch, background: colour(i) }} aria-hidden />
                    <span style={K.label}>{p.name}</span>
                    <span style={K.num}>{p.value}</span>
                    <span style={K.pct}>{percent(s[i])}</span>
                </div>
            ))}
        </>
    );
}

const K: Record<string, React.CSSProperties> = {
    section: { borderTop: `1px solid ${INK.line}`, padding: '14px 0 4px' },
    title: { fontSize: 14, fontWeight: 600, margin: '0 0 10px', color: INK.text },
    row: { display: 'flex', alignItems: 'baseline', gap: 8, fontSize: 13, padding: '3px 0' },
    label: { color: INK.text, flex: '1 1 auto', minWidth: 0 },
    value: { color: INK.dim, textAlign: 'right', flex: '0 1 auto', minWidth: 0, overflowWrap: 'anywhere' },
    dot: { width: 7, height: 7, borderRadius: '50%', flex: '0 0 7px', alignSelf: 'center' },
    bar: { display: 'flex', gap: 2, height: 6, borderRadius: 3, overflow: 'hidden', background: INK.line, margin: '8px 0 10px' },
    legend: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, padding: '2px 0' },
    swatch: { width: 10, height: 10, borderRadius: 2, flex: '0 0 10px' },
    num: { color: INK.dim, fontVariantNumeric: 'tabular-nums', minWidth: 32, textAlign: 'right' },
    pct: { color: INK.dim, fontVariantNumeric: 'tabular-nums', minWidth: 48, textAlign: 'right' },
};
