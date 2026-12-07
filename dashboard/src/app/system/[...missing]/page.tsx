'use client';

/**
 * Any /system path with no page of its own: the menu stays, and the page says so (instead of the
 * public site's 404). Pages that exist always win over this catch-all.
 */
import Link from 'next/link';
import { Construction } from 'lucide-react';
import { Card, EmptyState } from '@/components/system';

export default function SystemMissingPage() {
    return (
        <Card>
            <EmptyState icon={Construction} title="This page is not here yet"
                body="It is in the menu because it is being built. Everything else in the menu works."
                action={
                    <Link href="/system" className="inline-flex h-9 items-center rounded-md border bg-white px-3.5 text-sm font-semibold hover:bg-zinc-50"
                        style={{ borderColor: 'var(--sys-border)', color: 'var(--sys-text)' }}>Back to Home</Link>
                } />
        </Card>
    );
}
