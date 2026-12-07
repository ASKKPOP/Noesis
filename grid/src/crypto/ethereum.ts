/**
 * D-PQC-10 (post-quantum plan P4) — the one place the Grid checks an Ethereum wallet's signature:
 * Sign-In with Ethereum (api/portal/auth.ts) and the Civic-DID → account link
 * (economy/account-link-store.ts). Ethereum chooses the algorithm (secp256k1, EIP-191), so the
 * accepted schemes are a set in crypto/ecosystem.ts (`ethereum-message`); a signature of any other
 * form is refused before ethers or siwe sees it (P-ALGSET-01). For the forms in the set the result is
 * exactly what ethers `verifyMessage` gives (P-ALGSET-03).
 * CI gate scripts/check-algorithm-sets.mjs: no other Grid file calls ethers `verifyMessage` /
 * `recoverAddress` / `verifyTypedData` or a SiweMessage's `verify`.
 */
import { verifyMessage } from 'ethers';
import type { SiweMessage, VerifyParams, SiweResponse } from 'siwe';
import { ecosystemAccepts, ethereumSchemeOf } from './ecosystem.js';

export class EthereumSignatureError extends Error {
    constructor(message = 'signature not accepted') { super(message); this.name = 'EthereumSignatureError'; }
}

/** P-ALGSET-01: true when `signature` has a form of the `ethereum-message` set. */
export function ethereumSignatureAccepted(signature: unknown): boolean {
    return ecosystemAccepts('ethereum-message', ethereumSchemeOf(signature));
}

/** The address that signed `message` (EIP-191). Throws EthereumSignatureError when the signature's
 *  form is not in the set or it does not recover. */
export function recoverEthereumSigner(message: string, signature: unknown): string {
    if (!ethereumSignatureAccepted(signature)) throw new EthereumSignatureError();
    try {
        return verifyMessage(message, signature as string);
    } catch {
        throw new EthereumSignatureError();
    }
}

/** A SIWE message's own check (domain, nonce, times, address), only for a signature of the set.
 *  Rejects (throws) like siwe's `verify` does when it fails. */
export async function verifySiwe(message: SiweMessage, params: VerifyParams): Promise<SiweResponse> {
    if (!ethereumSignatureAccepted(params.signature)) throw new EthereumSignatureError();
    return message.verify(params);
}
