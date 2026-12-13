/**
 * Property-based tests for Portal sign-in hand-off confirmation gate & system-host block
 * (P-HANDOFF-01, P-HANDOFF-02).
 *
 * Stateful sequences exercising the real `resolveHandoffParam` + `createHandoffStore`.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolveHandoffParam, type HandoffResult } from '../handoff';
import { createHandoffStore } from './handoff-store';

const SEED = Number(process.env.PBT_SEED ?? 20261213);
const NUM_RUNS = 1_000;
console.log(`[P-HANDOFF-01..02] seed=${SEED} numRuns=${NUM_RUNS}`);

const VALID_ID = 'A'.repeat(20) + 'b9_-' + 'z'.repeat(19);
const RESULTS: readonly HandoffResult[] = ['done', 'already', 'unknown', 'unauthorized', 'error'];

type Action =
    | 'subscribe'
    | 'resolveSignedIn'
    | 'confirm'
    | 'cancel'
    | 'afterSignIn'
    | 'resolveComplete';

const ACTION_ARB: fc.Arbitrary<Action> = fc.constantFrom(
    'subscribe',
    'resolveSignedIn',
    'confirm',
    'cancel',
    'afterSignIn',
    'resolveComplete',
);

const BASE64URL_CHAR = fc.constantFrom(
    ...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'.split(''),
);
const VALID_ID_ARB = fc.array(BASE64URL_CHAR, { minLength: 43, maxLength: 43 }).map((cs) => cs.join(''));

async function flushMicrotasks(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
}

describe('P-HANDOFF-01..02 stateful properties', () => {
    it('P-HANDOFF-01: already-signed-in visits NEVER auto-complete without explicit confirm; cancel aborts permanently; at-most-once completion', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.boolean(),
                fc.boolean(),
                fc.constantFrom(...RESULTS),
                fc.array(ACTION_ARB, { minLength: 1, maxLength: 16 }),
                async (hasValidParam, signedInOnLoad, result, actions) => {
                    const search = hasValidParam ? `?handoff=${VALID_ID}` : '?next=%2Fportal';
                    const handoff = resolveHandoffParam(search, false);

                    const signedInDeferred: { resolve: ((yes: boolean) => void) | null } = { resolve: null };
                    const completeDeferred: { resolve: ((r: HandoffResult) => void) | null } = { resolve: null };
                    let signedInCalls = 0;
                    let completeCalls = 0;

                    const store = createHandoffStore({
                        handoff,
                        signedIn: () => {
                            signedInCalls += 1;
                            return new Promise<boolean>((resolve) => {
                                signedInDeferred.resolve = resolve;
                            });
                        },
                        complete: () => {
                            completeCalls += 1;
                            return new Promise<HandoffResult>((resolve) => {
                                completeDeferred.resolve = resolve;
                            });
                        },
                    });

                    let explicitConfirmSucceeded = false;
                    let cancelled = false;
                    let activeSignInBeforeConfirm = false;

                    for (const action of actions) {
                        if (action === 'subscribe') {
                            store.subscribe(() => {});
                        } else if (action === 'resolveSignedIn') {
                            const fn = signedInDeferred.resolve;
                            if (fn) {
                                signedInDeferred.resolve = null;
                                fn(signedInOnLoad);
                                await flushMicrotasks();
                            }
                        } else if (action === 'confirm') {
                            const ok = store.confirm();
                            if (ok) explicitConfirmSucceeded = true;
                        } else if (action === 'cancel') {
                            const ok = store.cancel();
                            if (ok) cancelled = true;
                        } else if (action === 'afterSignIn') {
                            const prevView = store.getSnapshot();
                            const ok = store.afterSignIn();
                            if (ok && (prevView === 'signin' || prevView === 'checking')) {
                                activeSignInBeforeConfirm = true;
                            }
                        } else if (action === 'resolveComplete') {
                            const fn = completeDeferred.resolve;
                            if (fn) {
                                completeDeferred.resolve = null;
                                fn(result);
                                await flushMicrotasks();
                            }
                        }

                        // Invariant 1: at-most-once completion and at-most-once signedIn check
                        expect(completeCalls).toBeLessThanOrEqual(1);
                        expect(signedInCalls).toBeLessThanOrEqual(hasValidParam ? 1 : 0);

                        // Invariant 2: if cancelled, complete is NEVER called and view remains 'cancelled'
                        if (cancelled) {
                            expect(completeCalls).toBe(0);
                            expect(store.getSnapshot()).toBe('cancelled');
                        }

                        // Invariant 3: if signed in on load and user did not actively sign in before check resolved,
                        // complete NEVER fires without explicit confirm()
                        if (signedInOnLoad && !activeSignInBeforeConfirm && !explicitConfirmSucceeded) {
                            expect(completeCalls).toBe(0);
                        }

                        // Invariant 4: without a valid param, store stays 'none' and never calls signedIn or complete
                        if (!hasValidParam) {
                            expect(store.getSnapshot()).toBe('none');
                            expect(signedInCalls).toBe(0);
                            expect(completeCalls).toBe(0);
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: NUM_RUNS },
        );
    });

    it('P-HANDOFF-02: system.<domain> always disables handoff regardless of valid ?handoff= param and action sequence', async () => {
        await fc.assert(
            fc.asyncProperty(
                VALID_ID_ARB,
                fc.array(ACTION_ARB, { minLength: 1, maxLength: 12 }),
                async (id, actions) => {
                    const handoff = resolveHandoffParam(`?handoff=${id}&next=%2Fsystem`, true);
                    expect(handoff).toBeNull();

                    let signedInCalls = 0;
                    let completeCalls = 0;

                    const store = createHandoffStore({
                        handoff,
                        signedIn: async () => {
                            signedInCalls += 1;
                            return true;
                        },
                        complete: async () => {
                            completeCalls += 1;
                            return 'done';
                        },
                    });

                    for (const action of actions) {
                        if (action === 'subscribe') store.subscribe(() => {});
                        else if (action === 'confirm') expect(store.confirm()).toBe(false);
                        else if (action === 'cancel') expect(store.cancel()).toBe(false);
                        else if (action === 'afterSignIn') expect(store.afterSignIn()).toBe(false);
                        await flushMicrotasks();

                        expect(store.getSnapshot()).toBe('none');
                        expect(signedInCalls).toBe(0);
                        expect(completeCalls).toBe(0);
                    }
                },
            ),
            { seed: SEED, numRuns: NUM_RUNS },
        );
    });
});
