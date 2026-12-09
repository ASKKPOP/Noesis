/**
 * /portal/glossary — retired (redesign 2026-12-09). The Glossary lives in Help.
 */
import { redirect } from 'next/navigation';

export default function GlossaryPage() {
    redirect('/portal/help/glossary');
}
