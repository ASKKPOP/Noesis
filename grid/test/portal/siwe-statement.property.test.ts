/**
 * P-WALLETQR-01 (D-APP-17, 2026-12-09): the sign-in message both clients write — the Portal in a browser
 * and the Nous Mac app over WalletConnect — is one the Grid's SIWE library reads, so a wallet's signature
 * over it signs that wallet in. Found on the live Grid: the statement "Sign in to Noēsis Portal" was
 * refused (400 invalid_siwe_message), because EIP-4361 allows plain ASCII only, so no wallet could sign in.
 * Generated inputs; FC_SEED printed.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import { Wallet } from 'ethers';
import { SiweMessage } from 'siwe';
import { registerPortalAuthRoutes } from '../../src/api/portal/auth.js';
import { HumanRegistry } from '../../src/human/HumanRegistry.js';
import { AuditChain } from '../../src/audit/chain.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 1_000);
console.log(`[siwe-statement] seed=${SEED} runs=${RUNS}`);

const read = (path: string, pattern: RegExp): string => {
    const found = pattern.exec(readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8'));
    if (!found?.[1]) throw new Error(`no statement in ${path}`);
    return found[1];
};
const PORTAL = read('dashboard/src/lib/web3/siwe-auth.ts', /SIWE_STATEMENT = '([^']+)'/);
const APP = read('apps/nous-mac/Sources/NousMac/SiweText.swift', /static let statement = "([^"]+)"/);

describe('P-WALLETQR-01: the sign-in message the clients write is one the Grid reads', () => {
    it('the Portal and the app ask a wallet to sign the same plain-ASCII words', () => {
        expect(APP).toBe(PORTAL);
        expect(/^[\x20-\x7e]+$/.test(PORTAL)).toBe(true);
    });

    it('the library refuses a statement with any letter outside ASCII (why the old one failed)', () => {
        const fields = { domain: 'noesiis.com', address: Wallet.createRandom().address, uri: 'https://noesiis.com', version: '1', chainId: 1, nonce: 'abcdef1234567890' };
        expect(() => new SiweMessage({ ...fields, statement: 'Sign in to Noēsis Portal' })).toThrow();
        expect(() => new SiweMessage({ ...fields, statement: PORTAL })).not.toThrow();
    });

    it('a wallet that signs the message is signed in, for any wallet, site address, chain and time', async () => {
        const app = Fastify();
        await app.register(fastifyCookie);
        const services = { gridName: 'genesis', humanRegistry: new HumanRegistry(), audit: new AuditChain(), clock: { state: { tick: 1 } }, humanPool: undefined } as never;
        registerPortalAuthRoutes(app, services);
        const wallets = Array.from({ length: 8 }, () => Wallet.createRandom());
        const host = fc.oneof(fc.constantFrom('noesiis.com', 'localhost'), fc.domain());
        const port = fc.option(fc.integer({ min: 1, max: 65535 }), { nil: null });
        const when = fc.date({ min: new Date('2020-01-01T00:00:00Z'), max: new Date('2040-01-01T00:00:00Z'), noInvalidDate: true });
        await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 7 }), host, port, fc.constantFrom('https', 'http'),
            fc.oneof(fc.constantFrom(1, 10, 137, 8453), fc.integer({ min: 1, max: 2 ** 31 - 1 })), when, async (w, h, p, scheme, chainId, at) => {
                const wallet = wallets[w]!;
                const domain = p === null ? h : `${h}:${p}`;
                const { nonce } = (await app.inject({ method: 'GET', url: '/api/v1/portal/auth/nonce' })).json() as { nonce: string };
                const message = { domain, address: wallet.address, statement: APP, uri: `${scheme}://${domain}`, version: '1', chainId, nonce, issuedAt: at.toISOString() };
                const signature = await wallet.signMessage(new SiweMessage(message).prepareMessage());
                const answer = await app.inject({ method: 'POST', url: '/api/v1/portal/auth/verify', payload: { message, signature } });
                expect(answer.statusCode).toBe(200);
                // The Grid names the wallet in lower case.
                expect((answer.json() as { eth_address: string }).eth_address).toBe(wallet.address.toLowerCase());
                expect(String(answer.headers['set-cookie'])).toContain('noesis_portal_token=');
                // The same signature again signs no one in: the nonce is used.
                expect((await app.inject({ method: 'POST', url: '/api/v1/portal/auth/verify', payload: { message, signature } })).statusCode).toBe(401);
            }), { seed: SEED, numRuns: RUNS });
        await app.close();
    }, 300_000);
});
