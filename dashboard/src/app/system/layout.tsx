import type { ReactNode } from 'react';
import { SystemShell } from '@/components/system/SystemShell';

/** Every /system page sits in the administration frame (EMR design) behind its sign-in gate (D-SITE-01). */
export const metadata = { title: 'Noēsis · System' };

export default function SystemLayout({ children }: { children: ReactNode }) {
    return <SystemShell>{children}</SystemShell>;
}
