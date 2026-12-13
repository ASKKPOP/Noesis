/**
 * The sign-in page's hand-off to the Nous app, as a store (house rule: no useEffect for work on
 * mount — read it through useSyncExternalStore). P-HANDOFF-01..02.
 *
 * With no hand-off id the store stays 'none'. With one, the first subscriber asks whether the
 * person is already signed in: if so the store transitions to 'confirm' and NEVER auto-completes
 * until the user explicitly calls confirm() (or cancel() to abort). If not signed in, the page
 * shows its sign-in ('signin') and calls afterSignIn() when a sign-in succeeds. The hand-off is
 * completed at most once per page.
 */
import type { HandoffResult } from '../handoff';
export { resolveHandoffParam } from '../handoff';

export type HandoffView = 'none' | 'checking' | 'confirm' | 'cancelled' | 'signin' | 'completing' | HandoffResult;

export function createHandoffStore(deps: {
    handoff: string | null;
    signedIn: () => Promise<boolean>;
    complete: (id: string) => Promise<HandoffResult>;
}) {
    const { handoff } = deps;
    let view: HandoffView = handoff ? 'checking' : 'none';
    let started = false;
    let completing = false;
    const listeners = new Set<() => void>();
    const set = (v: HandoffView): void => { view = v; for (const l of listeners) l(); };

    function complete(): void {
        if (!handoff || completing || view === 'cancelled') return;
        completing = true;
        set('completing');
        deps.complete(handoff).catch((): HandoffResult => 'error').then(set);
    }

    return {
        handoff,
        subscribe(listener: () => void): () => void {
            listeners.add(listener);
            if (handoff && !started) {
                started = true;
                deps.signedIn()
                    .catch(() => false)
                    .then((yes) => {
                        if (completing || view !== 'checking') return;
                        if (yes) set('confirm');
                        else set('signin');
                    });
            }
            return () => { listeners.delete(listener); };
        },
        /** Explicit user confirmation from the 'confirm' gate: complete the hand-off once. */
        confirm(): boolean {
            if (!handoff || view !== 'confirm' || completing) return false;
            complete();
            return true;
        },
        /** Explicit user cancellation from the 'confirm' gate: abort and never complete. */
        cancel(): boolean {
            if (!handoff || view !== 'confirm' || completing) return false;
            set('cancelled');
            return true;
        },
        /** A sign-in on this page succeeded: complete the hand-off. False when none, cancelled, or awaiting confirm. */
        afterSignIn(): boolean {
            if (!handoff || view === 'cancelled' || view === 'confirm') return false;
            if (!completing) complete();
            return true;
        },
        getSnapshot: (): HandoffView => view,
        getServerSnapshot: (): HandoffView => 'none',
    };
}

export type HandoffStore = ReturnType<typeof createHandoffStore>;
