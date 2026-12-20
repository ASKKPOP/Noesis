/** Revision 9 G4 release gate. Readiness is checked separately from the permission switch. */
import { STAGE0_ACTION_POLICY, stage0PolicyViolations, type Stage0PolicyEntry } from './stage0-policy.js';
import { CATALOG } from './index.js';

import { isVerifiedRuntimeReceipt } from './stage0-readiness-evidence.js';
import { requiredReadinessCases, STAGE0_RUNTIMES, STAGE0_MODE, type BrainRuntime, type ExecutorRegistration,
    type HandlerIdentity, type ReadinessCase, type ReadinessReceipt } from './stage0-readiness-contract.js';
export { requiredReadinessCases, STAGE0_MODE, STAGE0_RUNTIMES } from './stage0-readiness-contract.js';
export type { BrainRuntime, ExecutorRegistration, HandlerIdentity, ReadinessCase, ReadinessReceipt } from './stage0-readiness-contract.js';

type OutsideAction = Extract<Stage0PolicyEntry, { classification: 'outside' }>;
const outside = STAGE0_ACTION_POLICY.filter((row): row is OutsideAction => row.classification === 'outside');

export interface ExecutorReadiness {
    readonly runtime: BrainRuntime;
    readonly executorId: string;
    readonly action: string;
    readonly route: string;
    readonly registered: boolean;
    readonly binding?: HandlerIdentity;
    readonly shapeValid: boolean;
    readonly certified: boolean;
    readonly evidence: readonly {readonly case: ReadinessCase; readonly fixture: string; readonly sourceDigest: string; readonly artifactDigest: string; readonly fixtureRunId: string; readonly outputDigest: string}[];
    readonly blockers: readonly string[];
}

export interface ReadinessReport {
    readonly ready: boolean;
    readonly shapeReady: boolean;
    readonly executors: readonly ExecutorReadiness[];
    readonly unexpected: readonly string[];
}

const nonempty = (value: string): boolean => typeof value === 'string' && value.trim().length > 0;

function matchesIdentity(registration: HandlerIdentity, runtime: BrainRuntime, action: OutsideAction): boolean {
    return registration.runtime === runtime && registration.mode === STAGE0_MODE &&
        registration.action === action.name && registration.executorId === action.executor.id &&
        registration.route === action.route && registration.schemaHash === action.schemaHash;
}

function completeBinding(registration: HandlerIdentity): boolean {
    return [registration.handler, registration.role, registration.trigger, registration.receiptCheck,
        registration.deadline?.source].every(nonempty) && ['bounded', 'not-applicable'].includes(registration.deadline?.kind);
}

function receiptMatches(registration: HandlerIdentity, receipt: ReadinessReceipt): boolean {
    return receipt.runtime === registration.runtime && receipt.mode === registration.mode &&
        receipt.executorId === registration.executorId && receipt.action === registration.action &&
        receipt.route === registration.route && receipt.schemaHash === registration.schemaHash &&
        receipt.handler === registration.handler && receipt.role === registration.role &&
        receipt.trigger === registration.trigger && receipt.deadline?.kind === registration.deadline.kind &&
        receipt.deadline?.source === registration.deadline.source && receipt.receiptCheck === registration.receiptCheck &&
        receipt.plannerDisabled === true && receipt.passed === true && nonempty(receipt.fixture);
}

async function checkExecutor(runtime: BrainRuntime, action: OutsideAction, registrations: readonly ExecutorRegistration[]): Promise<ExecutorReadiness> {
    const blockers: string[] = [];
    const evidence: ExecutorReadiness['evidence'][number][] = [];
    const candidates = registrations.filter(row => row.runtime === runtime && row.executorId === action.executor.id);
    if (candidates.length !== 1) {
        blockers.push(candidates.length === 0 ? 'missing actual executor registration' : 'duplicate executor registrations');
    } else {
        const registration = candidates[0]!;
        if (!matchesIdentity(registration, runtime, action)) blockers.push('executor identity or operating mode differs from reviewed action');
        if (!completeBinding(registration)) blockers.push('missing handler, role, trigger, deadline source or receipt check');
        if (typeof registration.runFixtures !== 'function') blockers.push('missing executable fixture runner');
        if (blockers.length === 0) {
            try {
                const receipts = await registration.runFixtures();
                const required = requiredReadinessCases(registration.deadline);
                for (const testCase of required) {
                    const matches = receipts.filter(receipt => receipt.case === testCase);
                    if (matches.length !== 1 || !receiptMatches(registration, matches[0]!)) {
                        blockers.push(`${testCase}: missing, duplicate, failed or mismatched fixture receipt`);
                    } else {
                        const receipt = matches[0]!;
                        if (isVerifiedRuntimeReceipt(receipt) && receipt.sourceDigest && receipt.artifactDigest && receipt.fixtureRunId && receipt.outputDigest) evidence.push({
                            case: testCase, fixture: receipt.fixture, sourceDigest: receipt.sourceDigest,
                            artifactDigest: receipt.artifactDigest, fixtureRunId: receipt.fixtureRunId, outputDigest: receipt.outputDigest,
                        });
                    }
                }
                if (receipts.some(receipt => !required.includes(receipt.case))) blockers.push('unexpected fixture receipt');
            } catch {
                blockers.push('fixture runner did not return usable evidence');
            }
        }
    }
    const shapeValid = blockers.length === 0;
    if (shapeValid) {
        const requiredCount = requiredReadinessCases(candidates[0]!.deadline).length;
        if (evidence.length !== requiredCount || new Set(evidence.map(row => row.fixtureRunId)).size !== requiredCount ||
            new Set(evidence.map(row => row.sourceDigest)).size !== 1 || new Set(evidence.map(row => row.artifactDigest)).size !== 1) {
            blockers.push('missing or inconsistent actual runtime execution evidence');
        }
    }
    const candidate = candidates.length === 1 ? candidates[0] : undefined;
    const binding = candidate && matchesIdentity(candidate, runtime, action) && completeBinding(candidate) ? {
        runtime: candidate.runtime, mode: candidate.mode, executorId: candidate.executorId, action: candidate.action,
        route: candidate.route, schemaHash: candidate.schemaHash, handler: candidate.handler, role: candidate.role,
        trigger: candidate.trigger, deadline: candidate.deadline, receiptCheck: candidate.receiptCheck,
    } : undefined;
    return { runtime, executorId: action.executor.id, action: action.name, route: action.route,
        registered: candidates.length === 1, ...(binding ? { binding } : {}), shapeValid, certified: blockers.length === 0, evidence, blockers };
}

/** P-GOALREADY-01/02. Evaluate actual registered executors for each selected runtime.
 * A pass is only as trustworthy as its runtime adapter and the independently verified fixture runs.
 * The gate does not confer permission or activate the planner. */
export async function evaluateStage0Readiness(
    registrations: readonly ExecutorRegistration[], runtimes: readonly BrainRuntime[] = STAGE0_RUNTIMES,
): Promise<ReadinessReport> {
    const selected = new Set(runtimes);
    const unexpected = registrations.filter(row => !selected.has(row.runtime) ||
        !outside.some(action => action.executor.id === row.executorId)).map(row => `${row.runtime}:${row.executorId}: unreviewed executor registration`);
    if (outside.length !== 34 || new Set(outside.map(row => row.executor.id)).size !== 34) {
        unexpected.push('reviewed independent action inventory differs from Revision 9 (34 expected)');
    }
    unexpected.push(...stage0PolicyViolations(CATALOG));
    if (runtimes.length === 0 || selected.size !== runtimes.length || runtimes.some(runtime => !STAGE0_RUNTIMES.includes(runtime))) {
        unexpected.push('missing, duplicated or unknown target runtime');
    }
    const executors: ExecutorReadiness[] = [];
    for (const runtime of runtimes) {
        for (const action of outside) executors.push(await checkExecutor(runtime, action, registrations));
    }
    const validInventory = unexpected.length === 0 && executors.length > 0;
    return { ready: validInventory && selected.size === STAGE0_RUNTIMES.length && executors.every(row => row.certified),
        shapeReady: validInventory && executors.every(row => row.shapeValid), executors, unexpected };
}

// No runtime has supplied all the actual configured-autonomy registrations and fixture runners.
// Keep this empty until independently verified adapters are linked here. Do not fill from policy rows.
export const STAGE0_RELEASE_REGISTRATIONS: readonly ExecutorRegistration[] = Object.freeze([]);
