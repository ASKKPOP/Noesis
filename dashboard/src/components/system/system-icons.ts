/** The lucide icon for each menu entry's icon key (lib/system-nav.ts stays plain data). */
import {
    BookText, Bot, ClipboardCheck, Coins, Fingerprint, Gavel, Hammer, House, KeyRound, LayoutDashboard,
    LifeBuoy, Plane, Rocket, ScrollText, Server, Settings, Activity, UserCog, Users, Landmark,
    type LucideIcon,
} from 'lucide-react';
import type { SystemIcon } from '@/lib/system-nav';

export const SYSTEM_ICONS: Record<SystemIcon, LucideIcon> = {
    home: House,
    portal: LayoutDashboard,
    registrations: Fingerprint,
    inspections: ClipboardCheck,
    keys: KeyRound,
    immigration: Plane,
    grid: Activity,
    nous: Bot,
    people: Users,
    polis: Landmark,
    economy: Coins,
    justice: Gavel,
    works: Hammer,
    registry: BookText,
    audit: ScrollText,
    support: LifeBuoy,
    releases: Rocket,
    server: Server,
    users: UserCog,
    settings: Settings,
};
