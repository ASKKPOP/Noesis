/** Shared contract for the release checker and offline runtime fixture adapter. */
export type BrainRuntime = 'rust' | 'python';
export const STAGE0_RUNTIMES: readonly BrainRuntime[] = ['rust', 'python'];
export const STAGE0_MODE = 'configured-autonomy' as const;
const REQUIRED_CASES = ['eligible', 'wrong-role', 'unavailable', 'pause', 'restart', 'retry', 'rollback',
    'alert-delivery', 'expiry', 'reconciliation'] as const;
type StandardCase = typeof REQUIRED_CASES[number];
export type ReadinessCase = StandardCase | 'near-deadline' | 'no-applicable-deadline';

export interface HandlerIdentity {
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
    readonly sourceDigest?: string;
    readonly artifactDigest?: string;
    readonly fixtureRunId?: string;
    readonly outputDigest?: string;
}

/** Runtime integration must supply real registrations and executable fixture runners.
 * A catalog entry, declaration or synthetic test is not a production registration. */
export interface ExecutorRegistration extends HandlerIdentity {
    readonly runFixtures: () => Promise<readonly ReadinessReceipt[]>;
}

export function requiredReadinessCases(deadline: HandlerIdentity['deadline']): readonly ReadinessCase[] {
    return [...REQUIRED_CASES, deadline.kind === 'bounded' ? 'near-deadline' : 'no-applicable-deadline'];
}
