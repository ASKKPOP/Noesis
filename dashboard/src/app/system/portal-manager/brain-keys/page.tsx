'use client';

/**
 * /system/portal-manager/brain-keys — the Portal administrator lets a Brain that lost its ML-DSA
 * token key back in (D-PQC-08), and lets a Nous whose citizenship names no Brain key take its first
 * Brain (D-SEC-13). A Next.js page takes no props of its own, so it renders the views.
 */
import { PageHeader } from '@/components/system';
import BrainKeysView from './BrainKeysView';
import FirstKeyView from './FirstKeyView';

export default function BrainKeysPage() {
    return (
        <>
            <PageHeader title="Brain keys" description="Let a Brain back in after it lost its key, or let a Nous take its first Brain." />
            <div className="space-y-6">
                <BrainKeysView />
                <FirstKeyView />
            </div>
        </>
    );
}
