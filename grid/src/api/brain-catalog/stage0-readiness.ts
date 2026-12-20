/** Revision 9 G4 release gate. Readiness is checked separately from the permission switch. */
import { STAGE0_ACTION_POLICY, stage0PolicyViolations, type Stage0PolicyEntry } from './stage0-policy.js';
import { CATALOG } from './index.js';

export type BrainRuntime = 'rust' | 'python';
export const STAGE0_RUNTIMES: readonly BrainRuntime[] = ['rust', 'python'];
export const STAGE0_MODE = 'configured-autonomy' as const;
const REQUIRED_CASES = ['eligible', 'wrong-role', 'unavailable', 'pause', 'restart', 'retry', 'rollback',
    'alert-delivery', 'expiry', 'reconciliation'] as const;
type StandardCase = typeof REQUIRED_CASES[number];
export type ReadinessCase = StandardCase | 'near-deadline' | 'no-applicable-deadline';

type OutsideAction = Extract<Stage0PolicyEntry, { classification: 'outside' }>;
const outside = STAGE0_ACTION_POLICY.filter((row): row is OutsideAction => row.classification === 'outside');

interface HandlerIdentity {
    readonly runtime: BrainRuntime;
    readonly mode: typeof STAGE0_MODE;
    readonly executorId: string;
    readonly action: string;
    readonly route: string;
    readonly schemaHash: string;
    readonly handler: string;
    readonly role: string;
    readonly trigger: string;
    readonly deadline: { readonly kind: 'bounded' | 'not-applicable'; readonly source: string };
    readonly receiptCheck: string;
}

/** Produced by a fixture runner after exercising this actual registered handler. */
export interface ReadinessReceipt extends HandlerIdentity {
    readonly case: ReadinessCase;
    readonly plannerDisabled: boolean;
    readonly fixture: string;
    readonly passed: boolean;
}

/** Runtime integration must supply real registrations and executable fixture runners.
 * A catalog entry, declaration or synthetic test is not a production registration. */
export interface ExecutorRegistration extends HandlerIdentity {
    readonly runFixtures: () => Promise<readonly ReadinessReceipt[]>;
}

export interface ExecutorReadiness {
    readonly runtime: BrainRuntime;
    readonly executorId: string;
    readonly action: string;
    readonly route: string;
    readonly blockers: readonly string[];
}

export interface ReadinessReport {
    readonly ready: boolean;
    readonly executors: readonly ExecutorReadiness[];
    readonly unexpected: readonly string[];
}

export function requiredReadinessCases(deadline: HandlerIdentity['deadline']): readonly ReadinessCase[] {
    return [...REQUIRED_CASES, deadline.kind === 'bounded' ? 'near-deadline' : 'no-applicable-deadline'];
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
                    }
                }
                if (receipts.some(receipt => !required.includes(receipt.case))) blockers.push('unexpected fixture receipt');
            } catch {
                blockers.push('fixture runner did not return usable evidence');
            }
        }
    }
    return { runtime, executorId: action.executor.id, action: action.name, route: action.route, blockers };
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
    return { ready: unexpected.length === 0 && executors.length > 0 && executors.every(row => row.blockers.length === 0), executors, unexpected };
}

// No runtime has supplied all the actual configured-autonomy registrations and fixture runners.
// Keep this empty until independently verified adapters are linked here. Do not fill from policy rows.
export const STAGE0_RELEASE_REGISTRATIONS: readonly ExecutorRegistration[] = Object.freeze([]);
