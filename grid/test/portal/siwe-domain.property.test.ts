/**
 * P-SIWE-01 (SECURITY 2026-12-01, D-SEC-11): a wallet sign-in is accepted only for a message signed for
 * one of this deployment's sites (GRID_SIWE_DOMAINS); a message signed for any other site — even with
 * one of our nonces and a valid signature — is refused and signs no one in. Generated inputs; FC_SEED printed.
 */
import { afterEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import { Wallet } from 'ethers';
import { SiweMessage } from 'siwe';
import { registerPortalAuthRoutes, siweDomainAllowed, siweDomains } from '../../src/api/portal/auth.js';
import { HumanRegistry } from '../../src/human/HumanRegistry.js';
import { AuditChain } from '../../src/audit/chain.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
console.log(`[siwe-domain] seed=${SEED} runs=${RUNS}`);
const ALLOWED = ['noesiis.com', 'portal.noesiis.com', 'system.noesiis.com'];

describe('P-SIWE-01: only messages signed for our own sites', () => {
    afterEach(() => { delete process.env['GRID_SIWE_DOMAINS']; });

    it('the judge: on the list (any case, outer spaces) or nothing', () => {
        const host = fc.oneof(fc.constantFrom(...ALLOWED, 'evil.example', 'noesiis.com.evil.example', 'portal.noesiis.co', ''), fc.domain(), fc.string());
        fc.assert(fc.property(host, fc.constantFrom('', ' ', 'UP'), (h, decor) => {
            const d = decor === 'UP' ? h.toUpperCase() : decor + h + decor;
            expect(siweDomainAllowed(d, ALLOWED)).toBe(ALLOWED.includes(h.trim().toLowerCase()));
            expect(siweDomainAllowed(d, null)).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
        expect(siweDomains({ GRID_SIWE_DOMAINS: ' noesiis.com, Portal.noesiis.com ,' } as NodeJS.ProcessEnv)).toEqual(['noesiis.com', 'portal.noesiis.com']);
        expect(siweDomains({} as NodeJS.ProcessEnv)).toBeNull();
    });

    it('the route: a valid signature over our nonce for another site is refused; for our site it signs in', async () => {
        process.env['GRID_SIWE_DOMAINS'] = ALLOWED.join(',');
        const app = Fastify();
        await app.register(fastifyCookie);
        const services = { gridName: 'genesis', humanRegistry: new HumanRegistry(), audit: new AuditChain(), clock: { state: { tick: 1 } }, humanPool: undefined } as never;
        registerPortalAuthRoutes(app, services);
        await app.ready();
        const wallet = Wallet.createRandom();
        for (const domain of ['evil.example', 'noesiis.com']) {
            const nonce = (await app.inject({ method: 'GET', url: '/api/v1/portal/auth/nonce' })).json().nonce as string;
            expect(nonce).toMatch(/^[a-zA-Z0-9]{8,}$/); // EIP-4361: a wallet message with this nonce parses
            const msg = new SiweMessage({ domain, address: wallet.address, statement: 'Sign in', uri: `https://${domain}`, version: '1', chainId: 1, nonce, issuedAt: new Date().toISOString() });
            const signature = await wallet.signMessage(msg.prepareMessage());
            const res = await app.inject({ method: 'POST', url: '/api/v1/portal/auth/verify', payload: { message: msg, signature } });
            if (domain === 'evil.example') {
                expect(res.statusCode).toBe(401);
                expect(res.json().error).toBe('siwe_domain_mismatch');
                expect(String(res.headers['set-cookie'] ?? '')).not.toContain('noesis_portal_token=');
            } else {
                expect([200, 201]).toContain(res.statusCode);
            }
        }
        await app.close();
    });
});
