import './globals.css';
import type { ReactNode } from 'react';
import { AgencyHydrator } from '@/components/agency/agency-hydrator';
import { RegisterSW } from '@/components/pwa/RegisterSW';

export const metadata = {
    title: 'Noēsis / grid',
    description: 'Noēsis dashboard — live Grid observation',
    // O3 Forest — installable PWA (manifest + service worker registered below).
    manifest: '/manifest.webmanifest',
};

export const viewport = { themeColor: '#020610' };

export default function RootLayout({ children }: { children: ReactNode }) {
    return (
        <html lang="en" className="dark">
            <body className="min-h-screen bg-neutral-950 text-neutral-100 antialiased">
                <RegisterSW />
                {/* The H1–H5 agency chip is not shown on noesiis.com or system.noesiis.com (operator,
                    2026-12-05). The tier store still hydrates: elevation dialogs read it. */}
                <AgencyHydrator />
                {children}
            </body>
        </html>
    );
}
