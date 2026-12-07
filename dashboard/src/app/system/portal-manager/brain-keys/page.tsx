'use client';

/**
 * /system/portal-manager/brain-keys — the Portal administrator lets a Brain that lost its ML-DSA
 * token key back in (D-PQC-08), and lets a Nous whose citizenship names no Brain key take its first
 * Brain (D-SEC-13). A Next.js page takes no props of its own, so it renders the views.
 */
import BrainKeysView from './BrainKeysView';
import FirstKeyView from './FirstKeyView';

export default function BrainKeysPage() {
    return (
        <>
            <BrainKeysView />
            <FirstKeyView />
        </>
    );
}
