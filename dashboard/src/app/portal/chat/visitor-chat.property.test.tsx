/**
 * P-VISITORCHAT-01 (verification/PROPERTIES.md): while Nous do not answer visitors, the Portal's chat offers
 * no way to write and says so; when they do, it offers the message box. Seed: FC_SEED, else random; printed.
 */
import fc from 'fast-check';
import { cleanup, render } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import ConversationPane from './ConversationPane';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 1000;
console.log(`[visitor chat] seed=${SEED} runs=${RUNS}`);

const messages = fc.array(
    fc.record({ role: fc.constantFrom('nous' as const, 'user' as const, 'system' as const), content: fc.string() }),
    { maxLength: 4 },
).map((ms) => ms.map((m, i) => ({ ...m, id: `m${i}` })));

describe('P-VISITORCHAT-01: the message box is there exactly when Nous answer visitors', () => {
    beforeAll(() => { Element.prototype.scrollIntoView = () => undefined; });

    it('for any conversation, Nous, loading state and error', () => {
        fc.assert(fc.property(
            fc.boolean(), messages, fc.constantFrom(null, 'sophia', 'hermes', 'themis'), fc.boolean(), fc.option(fc.string()),
            (open, ms, nous, loading, error) => {
                const { container } = render(
                    <ConversationPane selectedNousId={nous} messages={ms} isLoading={loading} error={error}
                        onSend={() => undefined} repliesOpen={open} />,
                );
                const box = container.querySelector('textarea');
                const send = container.querySelector('[aria-label="Send message"]');
                const notice = container.querySelector('[role="status"] a[href="/portal/download"]');
                cleanup();
                expect([box !== null, send !== null, notice !== null]).toEqual([open, open, !open]);
            },
        ), { seed: SEED, numRuns: RUNS });
    }, 120_000);
});
