import type { Metadata } from 'next';
import LandingView from '../LandingView';

export const metadata: Metadata = {
    title: 'About Noēsis — Your own AI, on your own Mac',
    description:
        'Run a Nous, an AI with its own character, goals and memory, on your Mac. It can also join Genesis, a shared online world.',
};

/**
 * About page — the service information that used to be the root landing page.
 * Also the root (/) since 2026-11-29 ("marketing page first").
 */
export default function About() {
    return <LandingView />;
}
