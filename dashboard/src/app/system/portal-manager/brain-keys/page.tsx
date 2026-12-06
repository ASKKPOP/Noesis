'use client';

/**
 * /system/portal-manager/brain-keys — the Portal administrator lets a Brain that lost its ML-DSA
 * token key back in (D-PQC-08). A Next.js page takes no props of its own, so it renders the view.
 */
import BrainKeysView from './BrainKeysView';

export default function BrainKeysPage() {
    return <BrainKeysView />;
}
