import type { ReactNode } from 'react';
import { SystemShell } from '@/components/system/SystemShell';

/** Every /system page sits in the administration frame: left menu + EMR theme (D-SITE-01). */
export default function SystemLayout({ children }: { children: ReactNode }) {
    return <SystemShell>{children}</SystemShell>;
}
