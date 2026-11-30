/**
 * The Google sign-in hand-off as a store (house rule: no useEffect for work on mount — read it
 * through useSyncExternalStore). The first subscriber starts the hand-off once: Google's ID token
 * goes to the Grid, which opens the person's Portal session; on success the page moves on.
 */
import { completeGoogleSignIn, nextFrom } from '@/lib/google-signin-complete';

export type GoogleSignInState = 'pending' | 'done' | 'failed';

export function createGoogleSignInStore(deps: {
    complete: () => Promise<boolean>;
    goTo: (path: string) => void;
    search: () => string;
}) {
    let state: GoogleSignInState = 'pending';
    let started = false;
    const listeners = new Set<() => void>();
    const set = (s: GoogleSignInState): void => { state = s; for (const l of listeners) l(); };
    return {
        subscribe(listener: () => void): () => void {
            listeners.add(listener);
            if (!started) {
                started = true;
                deps.complete()
                    .then((ok) => {
                        if (ok) { set('done'); deps.goTo(nextFrom(deps.search())); } else set('failed');
                    })
                    .catch(() => set('failed'));
            }
            return () => { listeners.delete(listener); };
        },
        getSnapshot: (): GoogleSignInState => state,
        getServerSnapshot: (): GoogleSignInState => 'pending',
    };
}

/** The page's store: real fetch, real navigation (replace, so Back does not repeat the hand-off). */
export const googleSignInStore = createGoogleSignInStore({
    complete: () => completeGoogleSignIn(),
    goTo: (path) => { window.location.replace(path); },
    search: () => window.location.search,
});
