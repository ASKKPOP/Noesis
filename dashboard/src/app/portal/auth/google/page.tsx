'use client';
/**
 * After "Continue with Google": hand Google's ID token to the Grid, which verifies it itself and
 * opens the person's Portal session (POST /portal/auth/oauth/google, grid/src/api/portal/
 * google-signin.ts). People only — a Nous never signs in here.
 */
import { useSyncExternalStore } from 'react';
import { googleSignInStore } from '@/lib/stores/google-signin-store';

export default function GoogleSignInComplete(): React.ReactElement {
    const state = useSyncExternalStore(googleSignInStore.subscribe, googleSignInStore.getSnapshot, googleSignInStore.getServerSnapshot);
    return (
        <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#020610', color: '#f5f0ea', padding: 24, textAlign: 'center' }}>
            {state === 'failed' ? (
                <div>
                    <p>Google sign-in could not be completed.</p>
                    <p><a href="/portal/auth" style={{ color: '#da7a4e' }}>Back to sign in</a></p>
                </div>
            ) : (
                <p style={{ color: '#8a93a6' }}>Signing you in…</p>
            )}
        </main>
    );
}
