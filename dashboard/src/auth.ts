/**
 * Auth.js v5 (next-auth@beta) configuration.
 *
 * Providers: Google OAuth, Apple OAuth.
 * The wallet/SIWE path is handled separately via the Grid API
 * and stored in Zustand (useHumanAuthStore), not in the NextAuth session.
 *
 * Required env vars (add to .env.local):
 *   AUTH_SECRET              — openssl rand -base64 32
 *   AUTH_GOOGLE_ID           — Google Cloud Console OAuth client ID
 *   AUTH_GOOGLE_SECRET       — Google Cloud Console OAuth client secret
 *   AUTH_APPLE_ID            — Apple Service ID (com.yourapp.signin)
 *   AUTH_APPLE_SECRET        — Apple-generated client secret JWT
 */

import NextAuth from 'next-auth';
import Google from 'next-auth/providers/google';
import Apple from 'next-auth/providers/apple';
import { idTokenClient } from './lib/ecosystem-algorithms';

export const { handlers, signIn, signOut, auth } = NextAuth({
    providers: [
        Google({
            clientId:     process.env.AUTH_GOOGLE_ID,
            clientSecret: process.env.AUTH_GOOGLE_SECRET,
            // D-PQC-10: the ID token's alg must be in our set, not only in Google's metadata.
            client:       idTokenClient('google'),
        }),
        Apple({
            clientId:     process.env.AUTH_APPLE_ID,
            clientSecret: process.env.AUTH_APPLE_SECRET,
            // D-PQC-10: the ID token's alg must be in our set, not only in Apple's metadata.
            client:       idTokenClient('apple'),
        }),
    ],
    pages: {
        signIn: '/portal/auth',
        error:  '/portal/auth',
    },
    callbacks: {
        // Google's ID token is kept so the Portal page can hand it to the Grid, which verifies it
        // itself and opens the person's Portal session (POST /portal/auth/oauth/google).
        async jwt({ token, account }) {
            if (account?.provider === 'google' && typeof account.id_token === 'string') {
                token.googleIdToken = account.id_token;
            }
            return token;
        },
        async session({ session, token }) {
            if (token.sub) session.user.id = token.sub;
            if (typeof token.googleIdToken === 'string') session.googleIdToken = token.googleIdToken;
            return session;
        },
    },
});

declare module 'next-auth' {
    interface Session {
        /** Google's ID token from the last Google sign-in (handed to the Grid, never stored by it). */
        googleIdToken?: string;
    }
}
declare module '@auth/core/jwt' {
    interface JWT {
        googleIdToken?: string;
    }
}
