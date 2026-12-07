'use client';

/**
 * /system/settings[/profile|preferences|notifications|sessions|system] — the signed-in system
 * user's settings. The shell has already read who is signed in; the view takes it as a prop.
 */
import { useParams } from 'next/navigation';
import { useSystemUser } from '@/components/system';
import SettingsView from '../SettingsView';

export default function SettingsPage() {
    const me = useSystemUser();
    const params = useParams<{ tab?: string[] }>();
    if (!me) return null;
    return <SettingsView me={me} tab={params?.tab?.[0] ?? null} />;
}
