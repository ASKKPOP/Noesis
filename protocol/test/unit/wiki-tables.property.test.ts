/**
 * Property-based tests for scripts/lib/wiki-tables.mjs, the table rule of scripts/check-wiki.mjs.
 * P-WIKITBL-01…03, verification/PROPERTIES.md. Replay a run with PBT_SEED; PBT_RUNS sets the case count.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
// @ts-expect-error — a plain .mjs script with no type declarations
import { findOverflowRows, splitCells } from '../../../scripts/lib/wiki-tables.mjs';

const seed = Number(process.env.PBT_SEED ?? Date.now() % 2 ** 31);
const numRuns = Number(process.env.PBT_RUNS ?? 1_000);
console.log(`wiki-tables properties: PBT_SEED=${seed} PBT_RUNS=${numRuns}`);
const params = { seed, numRuns };

const join = (parts: fc.Arbitrary<string>, maxLength: number) =>
    fc.array(parts, { maxLength }).map((a) => a.join(''));

/** Any row text, weighted to the characters the splitter reads. */
const anyRow = join(fc.oneof(fc.constantFrom('|', '`', '``', '\\', ' ', 'a', '-'), fc.string({ unit: 'binary', maxLength: 3 })), 40);

const plain = join(fc.constantFrom('a', 'Z', ' ', '·', '…', 'é', '*', '.', '-'), 8);
/** A backtick code span whose pipes must not split. */
const codeSpan = fc
    .tuple(fc.integer({ min: 1, max: 3 }), join(fc.constantFrom('a', '|', ' ', '>'), 6))
    // The `y`s keep two spans apart: touching backtick runs are one longer run, not two spans.
    .map(([n, body]) => `y${'`'.repeat(n)}x${body}x${'`'.repeat(n)}y`);
/** One cell: plain text, `\|` and code spans. Never empty, so every joined line stays a row. */
const cell = join(fc.oneof(plain, fc.constant('\\|'), codeSpan), 4).map((s) => `c${s}c`);

const line = (cells: string[]) => `| ${cells.join(' | ')} |`;

describe('wiki table rows', () => {
    it('P-WIKITBL-01 splitting loses nothing: the cells joined by pipes are the row', () => {
        fc.assert(fc.property(anyRow, (row) => {
            expect(splitCells(row).join('|')).toBe(row);
        }), params);
    });

    it('P-WIKITBL-02 only a pipe outside a code span and without a backslash splits', () => {
        fc.assert(fc.property(fc.array(cell, { minLength: 1, maxLength: 8 }), (cells) => {
            expect(splitCells(cells.join('|'))).toEqual(cells);
        }), params);
    });

    // Counterexample of PBT_SEED=1: touching runs `` and ` read as ```, so the pipe is outside code, as in MkDocs.
    it('P-WIKITBL-02 regression: touching backtick runs are one run', () => {
        expect(splitCells('c``xx```x|x`c|cc')).toEqual(['c``xx```x', 'x`c', 'cc']);
    });

    it('P-WIKITBL-03 a row is reported exactly when it has more cells than its header', () => {
        const table = fc.record({
            header: fc.array(cell, { minLength: 2, maxLength: 4 }),
            rows: fc.array(fc.array(cell, { minLength: 1, maxLength: 6 }), { maxLength: 5 }),
            fenced: fc.boolean(),
            indent: fc.constantFrom('', '    ', '> '),
        });
        fc.assert(fc.property(fc.array(table, { maxLength: 3 }), (tables) => {
            const page: string[] = ['# t', ''];
            const expected: { line: number; columns: number; cells: number }[] = [];
            for (const t of tables) {
                if (t.fenced) page.push('```text');
                page.push(t.indent + line(t.header), t.indent + line(t.header.map(() => '---')));
                for (const r of t.rows) {
                    page.push(t.indent + line(r));
                    if (!t.fenced && r.length > t.header.length) {
                        expected.push({ line: page.length, columns: t.header.length, cells: r.length });
                    }
                }
                if (t.fenced) page.push('```');
                page.push('');
            }
            expect(findOverflowRows(page.join('\n'))).toEqual(expected);
        }), params);
    });

    it('P-WIKITBL-03 regression: the shape that lost D-MIND-13 its status text', () => {
        const page = '| ID | Decision |\n|----|----|\n| D-1 | text | BUILT |\n| D-2 | `a|b` text |';
        expect(findOverflowRows(page)).toEqual([{ line: 3, columns: 2, cells: 3 }]);
    });
});
