'use client';

/**
 * /system/support — the Support inbox. One ticket has one URL (/system/support/<id>); an older
 * notification link carrying ?ticket=<id> redirects there immediately.
 */
import { Suspense } from 'react';
import { redirect, useSearchParams } from 'next/navigation';
import SupportInbox from './SupportInbox';

function SupportRoute() {
    const ticket = useSearchParams()?.get('ticket');
    if (ticket) redirect(`/system/support/${encodeURIComponent(ticket)}`);
    return <SupportInbox />;
}

export default function SupportPage() {
    return <Suspense fallback={null}><SupportRoute /></Suspense>;
}
