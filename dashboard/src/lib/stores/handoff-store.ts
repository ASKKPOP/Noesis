/**
 * The sign-in page's hand-off to the Nous app, as a store (house rule: no useEffect for work on
 * mount — read it through useSyncExternalStore).
 *
 * With no hand-off id the store stays 'none'. With one, the first subscriber asks whether the
 * person is already signed in: if so the hand-off is completed at once, else the page shows its
 * sign-in ('signin') and calls afterSignIn() when a sign-in succeeds. The hand-off is completed at
 * most once per page.
 */
import type { HandoffResult } from '../handoff';

export type HandoffView = 'none' | 'checking' | 'signin' | 'completing' | HandoffResult;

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
        if (!handoff || completing) return;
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
                        if (yes) complete();
                        else if (!completing) set('signin');
                    });
            }
            return () => { listeners.delete(listener); };
        },
        /** A sign-in on this page succeeded: complete the hand-off. False when there is none to complete. */
        afterSignIn(): boolean {
            if (!handoff) return false;
            complete();
            return true;
        },
        getSnapshot: (): HandoffView => view,
        getServerSnapshot: (): HandoffView => 'none',
    };
}

export type HandoffStore = ReturnType<typeof createHandoffStore>;
