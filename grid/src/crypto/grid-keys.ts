/**
 * D-PQC-02 — the Grid's own signing keys, from GRID_KEYS_DIR in the suite GRID_SIG_SUITE names
 * (crypto/suite.ts). Loaded once per process; main.ts awaits them at boot, so a bad key file or
 * config stops the Grid before it serves anyone. With a database the directory is required:
 * without it every restart would leave every issued credential unverifiable. Portal sessions are
 * not signed since D-PQC-04 (opaque ids, api/portal/session-store.ts); the old session key file
 * stays in the folder, never deleted.
 */
import { loadKeyring, parseSuiteConfig, type Keyring } from './suite.js';

type GridRole = 'credential';
const cache = new Map<GridRole, Promise<Keyring>>();

export function gridKeyring(role: GridRole): Promise<Keyring> {
    let p = cache.get(role);
    if (!p) {
        const dir = process.env['GRID_KEYS_DIR'] || null;
        p = Promise.resolve().then(() => loadKeyring(role, dir, parseSuiteConfig(process.env['GRID_SIG_SUITE'])[role]));
        cache.set(role, p);
    }
    return p;
}

/** Boot: refuse to start with a database and no key directory; load the keyrings now. */
export async function loadGridKeys(o: { requireDir: boolean }): Promise<void> {
    if (o.requireDir && !process.env['GRID_KEYS_DIR']) {
        throw new Error('GRID_KEYS_DIR is required when the Grid has a database '
            + '(credentials are signed with keys kept there; without it every restart would void them)');
    }
    if (!process.env['GRID_KEYS_DIR']) console.warn('[keys] GRID_KEYS_DIR unset: credential keys for this process only');
    await gridKeyring('credential');
}
