/**
 * /portal/docs — retired (redesign 2026-12-09). Points directly at the Getting Started guide
 * (/portal/help/guide) rather than the Help index (ease-of-use audit §3).
 */
import { redirect } from 'next/navigation';

export default function DocsPage() {
    redirect('/portal/help/guide');
}
