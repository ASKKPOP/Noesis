import { createPublicKey } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { sha256, verifyStage0Release, verifyStage0ReleaseWithTrustedKey } from '../../src/api/brain-catalog/stage0-release-attestation.js';

it('the shared synthetic Rust, Python and Grid signature vector has the same canonical bytes',async()=>{
    const vector=JSON.parse(await readFile(new URL('../../../verification/fixtures/stage0-release-attestation-v1.json',import.meta.url),'utf8'));
    const message=Buffer.from(vector.message),signature=Buffer.from(vector.signatureHex,'hex');
    const publicKey=createPublicKey({key:{kty:'OKP',crv:'Ed25519',x:Buffer.from(vector.publicKeyHex,'hex').toString('base64url')},format:'jwk'});
    const initial={revision:0,envelopeSha256:null};
    expect(sha256(message)).toBe(vector.messageSha256);
    expect(verifyStage0ReleaseWithTrustedKey(message,signature,vector.identity,initial,publicKey)).toEqual({revision:2,envelopeSha256:vector.messageSha256});
    expect(verifyStage0Release(message,signature,vector.identity,initial)).toBeNull();
});
