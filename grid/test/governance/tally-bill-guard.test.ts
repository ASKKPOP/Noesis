/**
 * Regression tests for P-TALLYBILL-01 — non-object bill JSON (`"null"`, primitives, arrays,
 * invalid JSON) must be rejected cleanly without crashing `appendLawTriggered` with
 * `TypeError: Cannot read properties of null`.
 */
import { describe, it, expect, vi } from 'vitest';
import { AuditChain } from '../../src/audit/chain.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { appendProposalTallied, parsePassedBill } from '../../src/governance/appendProposalTallied.js';
import { appendLawTriggered } from '../../src/governance/appendLawTriggered.js';
import type { GovernanceStore } from '../../src/governance/store.js';
import type { Law } from '../../src/logos/types.js';

function makeStore(bodyText: string): GovernanceStore {
    const proposal = {
        proposal_id: 'prop-non-obj-1',
        grid_name: 'genesis',
        proposer_did: 'did:civic:noesis:alice',
        title: 'Test Proposal',
        body_text: bodyText,
        deadline_tick: 10,
        quorum_pct: 1,
        supermajority_pct: 50,
        status: 'open' as const,
        outcome: null,
        tallied_at_tick: null,
        created_at_tick: 1,
    };
    return {
        getProposal: vi.fn(async () => proposal),
        getRevealsForProposal: vi.fn(async () => [{ voter_did: 'did:civic:noesis:alice', choice: 'yes' }]),
        getCommittedDidsForProposal: vi.fn(async () => ['did:civic:noesis:alice']),
        updateProposalTallied: vi.fn(async () => {}),
    } as unknown as GovernanceStore;
}

describe('parsePassedBill + appendProposalTallied + appendLawTriggered (P-TALLYBILL-01)', () => {
    it.each([
        ['null literal', 'null'],
        ['number primitive', '42'],
        ['negative float', '-3.14'],
        ['boolean true', 'true'],
        ['boolean false', 'false'],
        ['string primitive', '"hello"'],
        ['array literal', '[1,2]'],
        ['empty array', '[]'],
        ['invalid json', 'not json'],
        ['empty string', ''],
    ])('parsePassedBill rejects %s (%s) cleanly with null', (_label, raw) => {
        expect(parsePassedBill(raw)).toBeNull();
    });

    it('parsePassedBill accepts valid JSON bill objects', () => {
        const bill = {
            id: 'law-test-1',
            title: 'Fair Trade',
            description: 'No fraud',
            severity: 'minor',
            status: 'active',
            ruleLogic: { action: 'warn', sanction_on_violation: 'none', condition: { type: 'true' } },
        };
        expect(parsePassedBill(JSON.stringify(bill))).toEqual(bill);
    });

    it.each(['null', '42', '[1,2]', '"str"', 'true', 'not json'])(
        'appendProposalTallied rejects body_text=%s without TypeError crash',
        async (raw) => {
            const audit = new AuditChain();
            const logos = new LogosEngine();
            const registry = new NousRegistry();
            registry.spawn(
                { name: 'alice', did: 'did:civic:noesis:alice', publicKey: 'pk-a', region: 'agora' },
                'genesis.local', 0, 0,
            );
            const store = makeStore(raw);

            let caught: unknown = null;
            try {
                await appendProposalTallied(audit, {
                    proposal_id: 'prop-non-obj-1',
                    currentTick: 20,
                    store,
                    registry,
                    logos,
                });
            } catch (err) {
                caught = err;
            }
            expect(caught).toBeInstanceOf(Error);
            expect(caught).not.toBeInstanceOf(TypeError);
            expect((caught as Error).message).toContain('body_text is not valid JSON Law');
        },
    );

    it('appendProposalTallied succeeds for a valid Law JSON object', async () => {
        const audit = new AuditChain();
        const logos = new LogosEngine();
        const registry = new NousRegistry();
        registry.spawn(
            { name: 'alice', did: 'did:civic:noesis:alice', publicKey: 'pk-a', region: 'agora' },
            'genesis.local', 0, 0,
        );
        const validLaw: Law = {
            id: 'law-valid-1',
            title: 'Valid Law',
            description: 'A valid collective law',
            severity: 'minor',
            status: 'active',
            ruleLogic: { action: 'warn', sanction_on_violation: 'none', condition: { type: 'true' } },
        };
        const store = makeStore(JSON.stringify(validLaw));

        await appendProposalTallied(audit, {
            proposal_id: 'prop-non-obj-1',
            currentTick: 20,
            store,
            registry,
            logos,
        });
        expect(logos.getLaw('law-valid-1')).toBeTruthy();
        expect(audit.query({ eventType: 'law.triggered' })).toHaveLength(1);
    });

    it.each([null, 42, 'str', true, [1, 2]])(
        'appendLawTriggered rejects non-object direct input (%p) with domain Error, not TypeError',
        async (bad) => {
            const audit = new AuditChain();
            const logos = new LogosEngine();
            let caught: unknown = null;
            try {
                await appendLawTriggered(audit, {
                    law: bad as unknown as Law,
                    enacted_by: 'collective',
                    currentTick: 5,
                    logos,
                    proposalId: 'prop-direct-1',
                });
            } catch (err) {
                caught = err;
            }
            expect(caught).toBeInstanceOf(Error);
            expect(caught).not.toBeInstanceOf(TypeError);
            expect((caught as Error).message).toContain('bill must be a non-null JSON object');
        },
    );
});
