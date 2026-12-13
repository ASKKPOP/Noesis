import fc from 'fast-check';
import { expect, it } from 'vitest';
import { formatDraft, freshDraft, STARTERS } from './genesis-starters';

const seed = Number(process.env.PBT_SEED ?? 61001);
const numRuns = Number(process.env.PBT_RUNS ?? 1000);
const fields = ['title', 'question', 'plan', 'schedule', 'timezone', 'finish'] as const;

it('P-START-01 has five complete starter plans with distinct public sources and a local handoff', () => {
    expect(STARTERS.map(starter => starter.id)).toEqual(['game', 'ai', 'energy', 'biotechnology', 'economy']);
    const sources = STARTERS.map(starter => new URL(starter.source.url));
    expect(new Set(sources.map(url => url.hostname)).size).toBe(5);
    expect(sources.every(url => url.protocol === 'https:' && !url.username && !url.password)).toBe(true);
    for (const starter of STARTERS) {
        const draft = freshDraft(starter);
        expect(fields.every(field => draft[field].trim().length > 0)).toBe(true);
        expect(['/portal/projects', '/portal/library', '/portal/help/workshop']).toContain(starter.href);
        expect(draft.schedule).toMatch(/Monday[\s\S]+Wednesday[\s\S]+Friday/);
    }
});

it('P-START-01 preserves edited fields in order, keeping all draft content inert in Markdown', () => {
    const choice = fc.constantFrom(...STARTERS);
    const input = fc.oneof(fc.string(), fc.constantFrom(
        '# Injected\n[Unexpected](https://untrusted.example)',
        '</code>\r<img src="https://untrusted.example/pixel">',
        '```\r\n[unexpected]: javascript:alert(1)',
        '<https://untrusted.example>\u2028# Injected',
        '\tIndented line\n\n- markdown\n',
    ));
    fc.assert(fc.property(choice, fc.tuple(input, input, input, input, input, input), (starter, values) => {
        const draft = freshDraft(starter);
        const baseline = freshDraft(starter);
        fields.forEach((field, index) => { draft[field] = values[index]; });
        expect(freshDraft(starter)).toEqual(baseline);
        expect(draft).not.toBe(baseline);

        const rendered = formatDraft(draft, starter);
        const trustedLink = `[${starter.source.title}](${starter.source.url})`;
        const controls = rendered.split('\n').filter(line => line.length && !line.startsWith('    '));
        expect(controls).toEqual([
            '# Genesis goal draft', '## Title', '## Question', '## Plan', '## Schedule', '## Time zone', '## Finish',
            '## Public source', trustedLink,
        ]);
        expect(rendered.split('\n').filter(line => line.startsWith('    ')).map(line => line.slice(4)))
            .toEqual(values.flatMap(value => value.split(/\r\n|[\n\r\u0085\u2028\u2029]/u)));
    }), { seed, numRuns });
});
