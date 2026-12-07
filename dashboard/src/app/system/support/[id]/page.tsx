'use client';

/** /system/support/<id> — one support ticket: the person's message, the answers, reply, close or reopen. */
import { useParams } from 'next/navigation';
import TicketView from '../TicketView';

export default function TicketPage() {
    const params = useParams<{ id: string }>();
    return params?.id ? <TicketView id={decodeURIComponent(params.id)} /> : null;
}
