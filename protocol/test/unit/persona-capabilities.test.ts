/**
 * PersonaCapabilityManager — Delegation, Caveat & Crypto Security Tests
 *
 * Uses an in-memory storage adapter so these security tests run everywhere
 * (including Node versions without native better-sqlite3 binaries).
 */

import { describe, it, expect } from 'vitest';
import { PersonaCapabilityManager } from '../../src/persona/capabilities.js';
import type { Storage, StoredPersonaCapability } from '../../src/storage.js';

class InMemoryCapabilityStorage {
    readonly byId = new Map<string, StoredPersonaCapability>();
    readonly byHash = new Map<string, StoredPersonaCapability>();

    savePersonaCapability(record: StoredPersonaCapability): void {
        const copy: StoredPersonaCapability = {
            ...record,
            caveats: { ...record.caveats },
        };
        this.byId.set(copy.id, copy);
        this.byHash.set(copy.tokenHash, copy);
    }

    getPersonaCapability(id: string): StoredPersonaCapability | undefined {
        return this.byId.get(id);
    }

    getPersonaCapabilityByHash(tokenHash: string): StoredPersonaCapability | undefined {
        return this.byHash.get(tokenHash);
    }

    updatePersonaCapabilityStatus(
        id: string,
        status: 'active' | 'revoked' | 'expired',
        _reason?: string,
        revokedAt?: number
    ): void {
        const rec = this.byId.get(id);
        if (!rec) return;
        rec.status = status;
        if (revokedAt !== undefined) {
            rec.revokedAt = revokedAt;
        }
    }
}

function createManager(secret?: string): {
    manager: PersonaCapabilityManager;
    store: InMemoryCapabilityStorage;
} {
    const store = new InMemoryCapabilityStorage();
    const manager = new PersonaCapabilityManager(store as unknown as Storage, secret);
    return { manager, store };
}

describe('PersonaCapabilityManager security guards', () => {
    it('cascades revocation across multi-level delegation chains', () => {
        const { manager } = createManager('test-secret-cascade');
        const root = manager.issue({
            vaultId: 'vault_1',
            serviceDid: 'did:key:z6MkService',
            scope: 'persona:read',
            caveats: {
                operations: ['read', 'write'],
                domains: ['work', 'general'],
                resources: ['persona://'],
                expiresAt: Date.now() + 60_000,
            },
        });
        const child = manager.attenuate(root.id, {
            operations: ['read'],
            resources: ['persona://work/'],
        });
        const grandchild = manager.attenuate(child.id, {
            domains: ['work'],
            resources: ['persona://work/docs/'],
        });

        // All active initially
        expect(
            manager.validate({
                token: grandchild.token,
                operation: 'read',
                domain: 'work',
                resource: 'persona://work/docs/spec.md',
            }).allowed
        ).toBe(true);

        // Revoke root -> both child and grandchild must be rejected
        manager.revoke(root.id, 'compromised root');

        const childRes = manager.validate({
            token: child.token,
            operation: 'read',
            domain: 'work',
            resource: 'persona://work/docs/spec.md',
        });
        expect(childRes.allowed).toBe(false);
        expect(childRes.reason).toContain('Parent capability revoked');

        const grandchildRes = manager.validate({
            token: grandchild.token,
            operation: 'read',
            domain: 'work',
            resource: 'persona://work/docs/spec.md',
        });
        expect(grandchildRes.allowed).toBe(false);
        expect(grandchildRes.reason).toContain('Parent capability revoked');
    });

    it('rejects child token when ancestor is expired, missing, or cyclic', () => {
        const { manager, store } = createManager('test-secret-ancestor');
        const root = manager.issue({
            vaultId: 'vault_1',
            serviceDid: 'did:key:z6MkService',
            scope: 'persona:read',
            caveats: {
                operations: ['read'],
                expiresAt: Date.now() + 60_000,
            },
        });
        const child = manager.attenuate(root.id, { operations: ['read'] });

        // Expire ancestor directly in storage
        const rootRec = store.byId.get(root.id)!;
        rootRec.expiresAt = Date.now() - 1;
        const expiredRes = manager.validate({ token: child.token, operation: 'read' });
        expect(expiredRes.allowed).toBe(false);
        expect(expiredRes.reason).toContain('expired');

        // Restore root, then introduce cycle root -> child -> root
        rootRec.status = 'active';
        rootRec.expiresAt = Date.now() + 60_000;
        rootRec.parentTokenId = child.id;
        const cycleRes = manager.validate({ token: child.token, operation: 'read' });
        expect(cycleRes.allowed).toBe(false);
        expect(cycleRes.reason).toContain('cycle');

        // Delete ancestor -> missing parent fails closed
        store.byId.delete(root.id);
        const missingRes = manager.validate({ token: child.token, operation: 'read' });
        expect(missingRes.allowed).toBe(false);
        expect(missingRes.reason).toContain('Parent capability not found');
    });

    it('fails closed when restricted domains or resources are omitted from validation input', () => {
        const { manager } = createManager('test-secret-fail-closed');
        const domainCap = manager.issue({
            vaultId: 'vault_1',
            serviceDid: 'did:key:z6MkService',
            scope: 'persona:read',
            caveats: {
                operations: ['read'],
                domains: ['health'],
            },
        });

        const noDomain = manager.validate({ token: domainCap.token, operation: 'read' });
        expect(noDomain.allowed).toBe(false);
        expect(noDomain.reason).toBe('Domain required');

        const resourceCap = manager.issue({
            vaultId: 'vault_1',
            serviceDid: 'did:key:z6MkService',
            scope: 'persona:read',
            caveats: {
                operations: ['read'],
                resources: ['persona://health/'],
            },
        });

        const noResource = manager.validate({ token: resourceCap.token, operation: 'read' });
        expect(noResource.allowed).toBe(false);
        expect(noResource.reason).toBe('Resource required');
    });

    it('narrows overlapping resource prefixes to the more specific prefix and denies disjoint intersections', () => {
        const { manager } = createManager('test-secret-narrow');
        const broad = manager.issue({
            vaultId: 'vault_1',
            serviceDid: 'did:key:z6MkService',
            scope: 'persona:read',
            caveats: {
                operations: ['read'],
                resources: ['persona://'],
            },
        });

        // Broad parent -> narrow patch keeps narrow prefix
        const narrow = manager.attenuate(broad.id, {
            resources: ['persona://work/'],
        });
        expect(narrow.caveats.resources).toEqual(['persona://work/']);
        expect(
            manager.validate({
                token: narrow.token,
                operation: 'read',
                resource: 'persona://finance/secret',
            }).allowed
        ).toBe(false);
        expect(
            manager.validate({
                token: narrow.token,
                operation: 'read',
                resource: 'persona://work/item',
            }).allowed
        ).toBe(true);

        // Narrow parent -> broad patch STILL keeps narrow prefix (cannot widen!)
        const attemptWiden = manager.attenuate(narrow.id, {
            resources: ['persona://'],
        });
        expect(attemptWiden.caveats.resources).toEqual(['persona://work/']);
        expect(
            manager.validate({
                token: attemptWiden.token,
                operation: 'read',
                resource: 'persona://finance/secret',
            }).allowed
        ).toBe(false);

        // Disjoint resources -> empty intersection denies all resources (never falls back to unrestricted!)
        const disjoint = manager.attenuate(narrow.id, {
            resources: ['persona://health/'],
        });
        expect(disjoint.caveats.resources).toEqual([]);
        expect(
            manager.validate({
                token: disjoint.token,
                operation: 'read',
                resource: 'persona://work/item',
            }).allowed
        ).toBe(false);
    });

    it('generates distinct cryptographic random fallback secrets per instance and rejects invalid signatures', () => {
        const prevEnv = process.env.SOCIETY_PERSONA_CAP_SECRET;
        delete process.env.SOCIETY_PERSONA_CAP_SECRET;
        try {
            const { manager: m1, store: s1 } = createManager();
            const { manager: m2 } = createManager();
            const cap = m1.issue({
                vaultId: 'vault_1',
                serviceDid: 'did:key:z6MkService',
                scope: 'persona:read',
                caveats: { operations: ['read'] },
            });
            // m2 has a different random fallback secret even when created in the same millisecond
            expect(m2.validate({ token: cap.token, operation: 'read' }).allowed).toBe(false);
            // Length-mismatched signature fails cleanly without throwing in timingSafeEqual
            expect(m1.validate({ token: `${cap.token.split('.')[0]}.short`, operation: 'read' }).allowed).toBe(false);
            // Valid token succeeds on m1
            expect(s1.byId.has(cap.id)).toBe(true);
            expect(m1.validate({ token: cap.token, operation: 'read' }).allowed).toBe(true);
        } finally {
            if (prevEnv !== undefined) {
                process.env.SOCIETY_PERSONA_CAP_SECRET = prevEnv;
            }
        }
    });
});
