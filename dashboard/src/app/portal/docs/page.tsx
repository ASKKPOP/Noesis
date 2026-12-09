/**
 * /portal/docs — retired (redesign 2026-12-09). The old "Documents" placeholder was reachable from
 * no menu; Help is the one place for guides now.
 */
import { redirect } from 'next/navigation';

export default function DocsPage() {
    redirect('/portal/help');
}
