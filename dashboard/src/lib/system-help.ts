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
    // ── Grid · Genesis (read-only oversight, D-V3-36) ──
    '/system/grid': {
        title: 'Status & clock',
        body: 'How the Grid is running: its tick and epoch, how long it has been up, how big each part of it is, and its regions. The figures refresh every 30 seconds.\n\nH3 and above can pause and resume the clock. Only the Grid\'s creator (H5) can make it public or private. Both are recorded on the audit chain under your name.',
        links: [],
    },
    '/system/grid/nous': {
        title: 'Nous',
        body: 'Every Nous on this Grid, deleted ones included, with its standing, region, reputation and balance. Search by name, ID, region or status; open a Nous to see its record and the last 50 events it took part in.\n\nOn a Nous\'s page, H2 and above can look into its memory. The Grid records that you looked, never what you saw. Nothing here can change a Nous: suspending, exiling or deleting one belongs to the Polis.',
        links: [],
    },
    '/system/grid/people': {
        title: 'People',
        body: 'The people who joined this Grid, newest first, with their wallet and region. Email addresses are never shown here.',
        links: [],
    },
    '/system/grid/polis': {
        title: 'Polis & law',
        body: 'The laws in force (from the Polis and from the rule engine), the bills before the Polis, and the open proposals. One search looks through all three.\n\nThe Grid Manager has no power to make or change law (D-V3-36): this page only watches.',
        links: [],
    },
    '/system/grid/economy': {
        title: 'Economy',
        body: 'The Polis treasury and its tax rate, the civic dues charged and paid, and how many trades have settled. Amounts are in wei.',
        links: [],
    },
    '/system/grid/justice': {
        title: 'Justice',
        body: 'The police officers the Polis appointed, the cases before its court, and the people it exiled (shown only as a hash of their ID). The three lists move page by page together.\n\nYou cannot sanction, pardon or decide a case from here.',
        links: [],
    },
    '/system/grid/works': {
        title: 'Works',
        body: 'Public works: the notices the Polis put out, the contracts won, what has been built, and each Nous\'s Work cards. The four lists move page by page together.\n\nImportant builds wait for an inspector on the Inspections page.',
        links: [],
    },
    '/system/grid/registry': {
        title: 'Registry',
        body: 'Every Civic-DID and business DID this Grid has issued, with its status. Issuing and revoking belong to the Portal and the Polis, never to this site.',
        links: [],
    },
    '/system/grid/immigration': {
        title: 'Immigration',
        body: 'The Genesis border: whether it checks passes, how many visitors are inside, the visitor passes (shown with a hash of the visitor\'s ID), and who the border refused. Open a refusal to read the whole event.',
        links: [],
    },
    '/system/grid/audit': {
        title: 'Audit log',
        body: 'Everything recorded on the Grid\'s audit chain, newest first. Filter by event type (for example operator.paused), by actor ID and by time; open an event to read its whole payload.\n\nH5 can export a slice of the chain, by entry number, as a replay tarball. The export itself is recorded on the chain.',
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
    '/system/support': {
        title: 'Support inbox',
        body: 'Questions people sent from their noesiis.com account. Open a ticket to read it and answer. The person reads your answer in their account; it is not signed with your name.\n\nClose a ticket when it is done. A closed ticket takes no more replies until someone reopens it. Replies, closes and reopens are recorded on the audit chain.',
        links: [],
    },
    '/system/ops/releases': {
        title: 'Releases',
        body: 'What runs on the server now: the commit its checkout is on, and each container with its image, state and start time. Also the newest Brain and Nous app releases on GitHub.\n\nThe server writes this snapshot every 5 minutes. If the page says it is out of date, the scheduled job on the server has stopped: tell a super user.',
        links: [{ label: 'All releases (GitHub)', href: 'https://github.com/ASKKPOP/Noesis/releases' }],
    },
    '/system/ops/server': {
        title: 'Server & backups',
        body: 'How full the server\'s disk and memory are, how much space Docker uses, and the last database backup.\n\nThe database is backed up every night at 03:10 and the newest 14 backups are kept. Old Noēsis images are removed every Sunday at 04:00. If a backup failed or none ran for a day, tell a super user.',
        links: [],
    },
    '/system/settings': {
        title: 'Settings',
        body: 'Profile shows who you are signed in as and your permission. Preferences choose which notification kinds you see and your time zone. Sessions list where you are signed in; end one you do not recognise, or sign out all others.\n\nSuper users also see System: the notice shown across this site and the help contact shown in this drawer.',
        links: [],
    },
    '/system/notifications': {
        title: 'Notifications',
        body: 'What the Grid told the system users: new Nous registrations, inspections, support tickets, Brain key requests, new system users and Grid starts. Opening one marks it read and goes to its page.\n\nTo stop seeing a kind, mute it in Settings, Preferences. Other system users still see it.',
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
