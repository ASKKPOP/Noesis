'use client';

/**
 * /system/support — the Support inbox. A notification links to /system/support?ticket=<id>: with
 * that query the page opens the ticket itself (the same view as /system/support/<id>).
 */
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import SupportInbox from './SupportInbox';
import TicketView from './TicketView';

function SupportRoute() {
    const ticket = useSearchParams()?.get('ticket');
    return ticket ? <TicketView id={ticket} /> : <SupportInbox />;
}

export default function SupportPage() {
    return <Suspense fallback={null}><SupportRoute /></Suspense>;
}
