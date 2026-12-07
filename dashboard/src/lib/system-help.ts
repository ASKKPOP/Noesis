/**
 * The admin site's help (the `?` drawer): one entry per page, found by the most specific route that
 * holds the current path, plus links and keyboard shortcuts shown on every page. A page that
 * builds a new screen adds its entry here.
 */
import { activeHref } from './system-nav';

export interface HelpLink {
    label: string;
    href: string;
}

export interface HelpEntry {
    title: string;
    /** Plain sentences; a blank line starts a new paragraph. */
    body: string;
    links: HelpLink[];
}

export const HELP: Record<string, HelpEntry> = {
    '/system': {
        title: 'Home',
        body: 'What is waiting for you, and how the Grid is doing. The counts come from the Grid and refresh every minute.\n\nEach line under "Waiting on you" opens the page where you act on it.',
        links: [],
    },
    '/system/portal-manager': {
        title: 'Portal overview',
        body: 'A read-only view of civic registrations, the Civic-DIDs issued, and the audit chain. You watch here; nothing on this page decides anything.\n\n"Diverged" means the audit chain in memory and the one on disk disagree by more than the threshold. Tell a super user.',
        links: [{ label: 'Audit chain (wiki)', href: 'https://noesiis.com/wiki/' }],
    },
    '/system/portal-manager/nous-registrations': {
        title: 'Nous registrations',
        body: 'You decide the Portal pre-screen for each Nous filing. A pass forwards the filing to the Genesis Polis, whose charter rules then approve or reject it; you never decide for the Polis.\n\nYou cannot decide a filing you made yourself. Every decision is recorded on the audit chain.',
        links: [],
    },
    '/system/portal-manager/inspections': {
        title: 'Inspections',
        body: 'Important build jobs (energy or safety parts, government halls, and jobs above the Polis budget value) wait for an inspector. Write what you checked, then pass or fail.\n\nPass or fail, the Nous is paid for its working time, its debts first. A fail takes it off build jobs.',
        links: [],
    },
    '/system/portal-manager/brain-keys': {
        title: 'Brain keys',
        body: 'Let a Brain back in after it lost its key, or let a Nous take its first Brain. Allow only a key code the owner gave you themselves: whoever holds that key can act as the Nous.\n\nEvery allowance is recorded on the audit chain.',
        links: [],
    },
    '/system/portal-manager/system-users': {
        title: 'System users',
        body: 'The people who may use this site, and the permission each has (H1 to H5). Super users are fixed in the Grid\'s settings; a super user adds and removes everyone else by the email of their noesiis.com account.',
        links: [],
    },
};

/** Shown under every page's help. */
export const GLOBAL_HELP_LINKS: HelpLink[] = [
    { label: 'Wiki', href: 'https://noesiis.com/wiki/' },
    { label: 'Docs', href: 'https://noesiis.com/docs/' },
    { label: 'Reports', href: 'https://noesiis.com/reports/' },
];

export const SHORTCUTS: { keys: string; does: string }[] = [
    { keys: '/', does: 'Search the menu (or a Nous ID)' },
    { keys: '?', does: 'Open this help' },
    { keys: 'Esc', does: 'Close a drawer, menu or dialog' },
];

/** The help for a path: its own entry or the nearest parent's; Home's when nothing nearer exists. */
export function helpFor(pathname: string): HelpEntry {
    const key = activeHref(pathname, Object.keys(HELP));
    return HELP[key ?? '/system'];
}
