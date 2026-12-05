/**
 * A Nous' own proposal and ballot must reach the Grid through the runner main.ts really builds —
 * the one behind POST /api/v1/brain/actions. governance-nous-runner.test.ts wires governanceDeps by
 * hand, so it stayed green while production dropped every one (governance.dispatch.not_wired).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createGridApp } from '../../src/main.js';
import { GENESIS_CONFIG } from '../../src/genesis/presets.js';
import { GridCoordinator } from '../../src/integration/grid-coordinator.js';
import type { NousRunner } from '../../src/integration/nous-runner.js';
import { computeCommitHash } from '../../src/governance/commit-reveal.js';
import type { BrainAction } from '../../src/integration/types.js';

const NONCE = 'ab'.repeat(16);

async function bootedRunner() {
    const runners: NousRunner[] = [];
    const add = GridCoordinator.prototype.addRunner;
    vi.spyOn(GridCoordinator.prototype, 'addRunner').mockImplementation(function (this: GridCoordinator, r: NousRunner) {
        runners.push(r);
        add.call(this, r);
    });
    const app = await createGridApp({ genesisConfig: GENESIS_CONFIG, port: 0 });
    return { app, runner: runners[0]! };
}

const act = (action_type: string, metadata: Record<string, unknown>) =>
    ({ action_type, channel: '', text: '', metadata }) as unknown as BrainAction;

describe('the runner main.ts builds', () => {
    afterEach(() => vi.restoreAllMocks());

    it('records a Nous proposal and its ballot', async () => {
        const { app, runner } = await bootedRunner();
        const { audit, governanceStore } = app.launcher;

        await runner.executeActions([act('propose', { body_text: 'Open a second library.', deadline_tick: 500 })], 1);
        const opened = audit.query({ eventType: 'proposal.opened' });
        expect(opened).toHaveLength(1);

        const proposalId = opened[0]!.payload['proposal_id'] as string;
        const commit_hash = computeCommitHash('yes', NONCE, runner.nousDid);
        await runner.executeActions([act('vote_commit', { proposal_id: proposalId, commit_hash })], 2);

        expect(audit.query({ eventType: 'ballot.committed' })).toHaveLength(1);
        expect(await governanceStore.getCommittedDidsForProposal(proposalId)).toEqual([runner.nousDid]);
        await app.server.close();
    });
});
