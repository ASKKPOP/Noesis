import crypto from 'crypto';
import { ulid } from 'ulid';
import type { Storage } from '../storage.js';
import type {
    CapabilityCaveats,
    CapabilityToken,
    CapabilityValidationInput,
    CapabilityValidationResult,
    IssueCapabilityInput,
    PersonaDomain,
} from './types.js';

interface TokenPayload {
    id: string;
    vaultId: string;
    serviceDid: string;
    scope: string;
    caveats: CapabilityToken['caveats'];
    issuedAt: number;
    expiresAt?: number;
    parentTokenId?: string;
}

function base64urlEncode(input: string): string {
    return Buffer.from(input, 'utf8').toString('base64url');
}

function base64urlDecode(input: string): string {
    return Buffer.from(input, 'base64url').toString('utf8');
}

function safeSplitToken(token: string): [string, string] | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    return [parts[0], parts[1]];
}

export class PersonaCapabilityManager {
    private signingSecret: string;

    constructor(private storage: Storage, secret?: string) {
        this.signingSecret =
            secret ||
            process.env.SOCIETY_PERSONA_CAP_SECRET ||
            crypto.randomBytes(32).toString('hex');
    }

    issue(input: IssueCapabilityInput & { vaultId: string }): CapabilityToken {
        const now = Date.now();
        const id = `cap_${ulid()}`;
        const expiresAt = input.caveats.expiresAt;

        const payload: TokenPayload = {
            id,
            vaultId: input.vaultId,
            serviceDid: input.serviceDid,
            scope: input.scope,
            caveats: input.caveats,
            issuedAt: now,
            expiresAt,
        };

        const payloadEncoded = base64urlEncode(JSON.stringify(payload));
        const sig = this.sign(payloadEncoded);
        const token = `${payloadEncoded}.${sig}`;
        const tokenHash = this.hashToken(token);

        this.storage.savePersonaCapability?.({
            id,
            vaultId: input.vaultId,
            serviceDid: input.serviceDid,
            scope: input.scope,
            caveats: input.caveats,
            tokenHash,
            status: 'active',
            issuedAt: now,
            expiresAt,
        });

        return {
            id,
            vaultId: input.vaultId,
            serviceDid: input.serviceDid,
            scope: input.scope,
            caveats: input.caveats,
            token,
            status: 'active',
            issuedAt: now,
            expiresAt,
        };
    }

    attenuate(tokenId: string, caveatsPatch: Partial<CapabilityCaveats>): CapabilityToken {
        const parent = this.storage.getPersonaCapability?.(tokenId);
        if (!parent) {
            throw new Error(`Parent capability not found: ${tokenId}`);
        }
        if (parent.status !== 'active') {
            throw new Error(`Parent capability is not active: ${tokenId}`);
        }
        const now = Date.now();
        if (parent.expiresAt !== undefined && now > parent.expiresAt) {
            this.storage.updatePersonaCapabilityStatus?.(parent.id, 'expired', 'expired', now);
            throw new Error(`Parent capability is expired: ${tokenId}`);
        }

        const nextCaveats = this.attenuateCaveats(parent.caveats, caveatsPatch);
        const id = `cap_${ulid()}`;
        const payload: TokenPayload = {
            id,
            vaultId: parent.vaultId,
            serviceDid: parent.serviceDid,
            scope: parent.scope,
            caveats: nextCaveats,
            issuedAt: now,
            expiresAt: nextCaveats.expiresAt,
            parentTokenId: parent.id,
        };

        const payloadEncoded = base64urlEncode(JSON.stringify(payload));
        const sig = this.sign(payloadEncoded);
        const token = `${payloadEncoded}.${sig}`;
        const tokenHash = this.hashToken(token);

        this.storage.savePersonaCapability?.({
            id,
            vaultId: parent.vaultId,
            serviceDid: parent.serviceDid,
            scope: parent.scope,
            caveats: nextCaveats,
            tokenHash,
            status: 'active',
            issuedAt: now,
            expiresAt: nextCaveats.expiresAt,
            parentTokenId: parent.id,
        });

        return {
            id,
            vaultId: parent.vaultId,
            serviceDid: parent.serviceDid,
            scope: parent.scope,
            caveats: nextCaveats,
            token,
            status: 'active',
            issuedAt: now,
            expiresAt: nextCaveats.expiresAt,
            parentTokenId: parent.id,
        };
    }

    revoke(tokenId: string, reason: string): void {
        this.storage.updatePersonaCapabilityStatus?.(tokenId, 'revoked', reason, Date.now());
    }

    validate(input: CapabilityValidationInput): CapabilityValidationResult {
        const split = safeSplitToken(input.token);
        if (!split) return { allowed: false, reason: 'Malformed token' };

        const [payloadEncoded, sig] = split;
        const expectedSig = this.sign(payloadEncoded);
        const expectedBuf = Buffer.from(expectedSig, 'utf8');
        const actualBuf = Buffer.from(sig, 'utf8');
        if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
            return { allowed: false, reason: 'Invalid signature' };
        }

        let payload: TokenPayload;
        try {
            payload = JSON.parse(base64urlDecode(payloadEncoded));
        } catch {
            return { allowed: false, reason: 'Invalid payload' };
        }

        const tokenHash = this.hashToken(input.token);
        const stored = this.storage.getPersonaCapabilityByHash?.(tokenHash);
        if (!stored) {
            return { allowed: false, reason: 'Capability not found' };
        }

        if (stored.status !== 'active') {
            return { allowed: false, reason: `Capability ${stored.status}` };
        }

        const now = Date.now();

        // Walk ancestor chain (with cycle protection) and reject if any ancestor is missing, non-active, or expired
        const visited = new Set<string>([stored.id]);
        let parentId = stored.parentTokenId ?? payload.parentTokenId;
        while (parentId) {
            if (visited.has(parentId)) {
                return { allowed: false, reason: 'Capability delegation cycle detected' };
            }
            visited.add(parentId);
            const ancestor = this.storage.getPersonaCapability?.(parentId);
            if (!ancestor) {
                return { allowed: false, reason: `Parent capability not found: ${parentId}` };
            }
            if (ancestor.status !== 'active') {
                return { allowed: false, reason: `Parent capability ${ancestor.status}` };
            }
            if (ancestor.expiresAt !== undefined && now > ancestor.expiresAt) {
                this.storage.updatePersonaCapabilityStatus?.(ancestor.id, 'expired', 'expired', now);
                return { allowed: false, reason: 'Parent capability expired' };
            }
            parentId = ancestor.parentTokenId;
        }

        if (payload.caveats.startsAt !== undefined && now < payload.caveats.startsAt) {
            return { allowed: false, reason: 'Capability not active yet' };
        }
        if (
            (payload.expiresAt !== undefined && now > payload.expiresAt) ||
            (stored.expiresAt !== undefined && now > stored.expiresAt)
        ) {
            this.storage.updatePersonaCapabilityStatus?.(stored.id, 'expired', 'expired', now);
            return { allowed: false, reason: 'Capability expired' };
        }

        if (payload.caveats.operations !== undefined && !payload.caveats.operations.includes(input.operation)) {
            return { allowed: false, reason: 'Operation not allowed' };
        }

        if (payload.caveats.domains !== undefined) {
            if (payload.caveats.domains.length === 0) {
                return { allowed: false, reason: 'Domain not allowed' };
            }
            if (!input.domain) {
                return { allowed: false, reason: 'Domain required' };
            }
            const domains = payload.caveats.domains as PersonaDomain[];
            if (!domains.includes(input.domain)) {
                return { allowed: false, reason: 'Domain not allowed' };
            }
        }

        if (payload.caveats.resources !== undefined) {
            if (payload.caveats.resources.length === 0) {
                return { allowed: false, reason: 'Resource not allowed' };
            }
            if (!input.resource) {
                return { allowed: false, reason: 'Resource required' };
            }
            const allowed = payload.caveats.resources.some((r) => input.resource?.startsWith(r));
            if (!allowed) {
                return { allowed: false, reason: 'Resource not allowed' };
            }
        }

        return {
            allowed: true,
            capability: {
                id: stored.id,
                vaultId: stored.vaultId,
                serviceDid: stored.serviceDid,
                scope: stored.scope,
                caveats: stored.caveats,
                token: input.token,
                status: stored.status,
                issuedAt: stored.issuedAt,
                expiresAt: stored.expiresAt,
                revokedAt: stored.revokedAt,
                parentTokenId: stored.parentTokenId,
            },
        };
    }

    private sign(payload: string): string {
        return crypto.createHmac('sha256', this.signingSecret).update(payload).digest('base64url');
    }

    private hashToken(token: string): string {
        return crypto.createHash('sha256').update(token).digest('hex');
    }

    private attenuateCaveats(parent: CapabilityCaveats, patch: Partial<CapabilityCaveats>): CapabilityCaveats {
        const out: CapabilityCaveats = { ...parent };
        if (patch.domains !== undefined) {
            out.domains = parent.domains !== undefined
                ? parent.domains.filter((d) => patch.domains!.includes(d))
                : [...patch.domains];
        }
        if (patch.operations !== undefined) {
            out.operations = parent.operations !== undefined
                ? parent.operations.filter((op) => patch.operations!.includes(op))
                : [...patch.operations];
        }
        if (patch.resources !== undefined) {
            if (parent.resources !== undefined) {
                const narrowed: string[] = [];
                for (const p of parent.resources) {
                    for (const c of patch.resources) {
                        if (c.startsWith(p)) {
                            narrowed.push(c);
                        } else if (p.startsWith(c)) {
                            narrowed.push(p);
                        }
                    }
                }
                out.resources = Array.from(new Set(narrowed));
            } else {
                out.resources = Array.from(new Set(patch.resources));
            }
        }
        if (patch.limit !== undefined) {
            out.limit = parent.limit !== undefined ? Math.min(parent.limit, patch.limit) : patch.limit;
        }
        if (patch.startsAt !== undefined) {
            out.startsAt = parent.startsAt !== undefined ? Math.max(parent.startsAt, patch.startsAt) : patch.startsAt;
        }
        if (patch.expiresAt !== undefined) {
            out.expiresAt = parent.expiresAt !== undefined ? Math.min(parent.expiresAt, patch.expiresAt) : patch.expiresAt;
        }
        if (patch.appendOnly !== undefined) {
            out.appendOnly = parent.appendOnly || patch.appendOnly;
        }
        if (patch.requireProofs) {
            out.requireProofs = parent.requireProofs?.length
                ? parent.requireProofs.filter((proof) => patch.requireProofs!.includes(proof))
                : [...patch.requireProofs];
        }
        return out;
    }
}
