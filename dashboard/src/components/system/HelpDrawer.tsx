'use client';

/** The help drawer (`?`): this page's help, the site's links, the keyboard shortcuts and who to ask. */
import { ExternalLink } from 'lucide-react';
import { SideDrawer } from './SideDrawer';
import { GLOBAL_HELP_LINKS, SHORTCUTS, helpFor, type HelpLink } from '@/lib/system-help';

export interface HelpDrawerProps {
    open: boolean;
    onClose: () => void;
    pathname: string;
    /** The site's help contact (system settings); hidden when empty. */
    contact?: string;
}

function Links({ links }: { links: HelpLink[] }) {
    return (
        <ul className="space-y-1">
            {links.map((l) => (
                <li key={l.href + l.label}>
                    <a href={l.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm hover:underline" style={{ color: 'var(--sys-terra-text)' }}>
                        {l.label}<ExternalLink size={12} aria-hidden="true" />
                    </a>
                </li>
            ))}
        </ul>
    );
}

const heading = 'mb-2 text-[11px] font-semibold uppercase tracking-wider';

export function HelpDrawer({ open, onClose, pathname, contact }: HelpDrawerProps) {
    const help = helpFor(pathname);
    return (
        <SideDrawer open={open} onClose={onClose} title={`Help · ${help.title}`}>
            <div className="space-y-6 px-5 py-4 text-sm" style={{ color: 'var(--sys-text-2)' }}>
                <section className="space-y-3">
                    {help.body.split('\n\n').map((p) => <p key={p} className="leading-relaxed">{p}</p>)}
                    {help.links.length > 0 ? <Links links={help.links} /> : null}
                </section>
                <section>
                    <h3 className={heading} style={{ color: 'var(--sys-muted)' }}>Read more</h3>
                    <Links links={GLOBAL_HELP_LINKS} />
                </section>
                <section>
                    <h3 className={heading} style={{ color: 'var(--sys-muted)' }}>Keyboard</h3>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
                        {SHORTCUTS.map((s) => (
                            <div key={s.keys} className="contents">
                                <dt><kbd className="sys-mono rounded border px-1.5 py-0.5 text-xs" style={{ borderColor: 'var(--sys-border)', color: 'var(--sys-text)' }}>{s.keys}</kbd></dt>
                                <dd>{s.does}</dd>
                            </div>
                        ))}
                    </dl>
                </section>
                {contact ? (
                    <section>
                        <h3 className={heading} style={{ color: 'var(--sys-muted)' }}>Need a person?</h3>
                        <p>{contact}</p>
                    </section>
                ) : null}
            </div>
        </SideDrawer>
    );
}
