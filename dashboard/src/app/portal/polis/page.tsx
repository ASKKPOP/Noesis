/**
 * Unified Genesis Polis page (/portal/polis — D-36-15, ease-of-use audit §3):
 * one civic governance page covering Bills, Laws in force, and Proposals.
 * Ballots and proposal bodies stay redacted (VOTE-05: aggregate tallies & public Law DSL only).
 * Color accent: Polis green (#6bd968) per UI-SPEC §Color.
 */
import { COPY } from '../../../lib/portal-copy';
import { safeGridRead, readData } from '@/lib/server-grid-fetch';
import { borderCookieHeaders } from '@/lib/border-cookies';
import { InsideGridNotice } from '@/components/immigration/InsideGridNotice';
import { parseLaws, type LawExplained } from '@/components/worldmap/civic-facts';

const GRID_ORIGIN = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';

export type PolisTab = 'bills' | 'laws' | 'proposals';

interface PolisCandidate {
    display_name: string;
    civic_did_hash: string;
}

interface PolisTally {
    yes: number;
    no: number;
    abstain: number;
}

interface PolisBillSummary {
    id: string;
    title: string;
    sponsor: PolisCandidate;
    cosponsors_count: number;
    session_status: string;
    tallied: boolean;
    tally?: PolisTally;
}

interface PolisBillsResponse {
    bills: PolisBillSummary[];
}

interface ProposalSummary {
    proposal_id: string;
    status: 'open' | 'tallied';
    opened_at_tick: number;
    deadline_tick: number;
    commit_count?: number;
    reveal_count?: number;
    outcome?: 'passed' | 'rejected' | 'quorum_fail';
}

interface ProposalsResponse {
    proposals: ProposalSummary[];
}

const TABS: { key: PolisTab; label: string; href: string }[] = [
    { key: 'bills', label: 'Bills', href: '/portal/polis' },
    { key: 'laws', label: 'Laws in force', href: '/portal/polis?tab=laws' },
    { key: 'proposals', label: 'Proposals', href: '/portal/polis?tab=proposals' },
];

export function resolvePolisTab(raw?: string): PolisTab {
    return raw === 'laws' || raw === 'proposals' ? raw : 'bills';
}

export default async function PolisPage(props?: { searchParams?: Promise<{ tab?: string }> }) {
    const tab = resolvePolisTab((await props?.searchParams)?.tab);
    const headers = await borderCookieHeaders();

    if (tab === 'laws') {
        const read = await safeGridRead<unknown>(
            `${GRID_ORIGIN}/api/v1/governance/laws`,
            { cache: 'no-store', headers },
        );
        const laws: LawExplained[] = parseLaws(readData(read)) ?? [];
        return (
            <PolisShell tab={tab}>
                {read.state === 'refused' ? (
                    <InsideGridNotice />
                ) : laws.length === 0 ? (
                    <p className="text-sm text-[#6a6a76]">No active laws on record yet.</p>
                ) : (
                    <ul className="space-y-4">
                        {laws.map((law) => (
                            <li key={law.id} className="bg-[#15151a] border border-[#2a2a34] border-l-4 border-l-[#6bd968] rounded p-6">
                                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                                    <h2 className="text-lg font-semibold text-[#e8e8ec]">{law.title}</h2>
                                    {law.severity ? (
                                        <span className="text-xs font-mono uppercase tracking-widest text-[#6bd968]">{law.severity}</span>
                                    ) : null}
                                </div>
                                {law.description ? (
                                    <p className="text-sm text-[#9a9aa6] mb-3">{law.description}</p>
                                ) : null}
                                <div className="text-xs text-[#6a6a76] font-mono space-y-1">
                                    <div>When: {law.when}</div>
                                    <div>Rule: {law.then} · Sanction: {law.sanction}</div>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </PolisShell>
        );
    }

    if (tab === 'proposals') {
        const read = await safeGridRead<ProposalsResponse>(
            `${GRID_ORIGIN}/api/v1/governance/proposals`,
            { cache: 'no-store', headers },
        );
        const proposals: ProposalSummary[] = readData(read)?.proposals ?? [];
        return (
            <PolisShell tab={tab}>
                {read.state === 'refused' ? (
                    <InsideGridNotice />
                ) : proposals.length === 0 ? (
                    <p className="text-sm text-[#6a6a76]">No governance proposals opened yet.</p>
                ) : (
                    <ul className="space-y-4">
                        {proposals.map((p) => (
                            <li key={p.proposal_id} className="bg-[#15151a] border border-[#2a2a34] border-l-4 border-l-[#6bd968] rounded p-6">
                                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                                    <h2 className="text-lg font-semibold font-mono text-[#e8e8ec]">{p.proposal_id}</h2>
                                    <span className="text-xs font-mono uppercase tracking-widest text-[#6bd968]">
                                        {p.outcome ? `${p.status} · ${p.outcome.replace('_', ' ')}` : p.status}
                                    </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-4 text-xs text-[#6a6a76] font-mono">
                                    <span>Opened tick {p.opened_at_tick}</span>
                                    <span>Deadline tick {p.deadline_tick}</span>
                                    {typeof p.commit_count === 'number' ? <span>{p.commit_count} committed</span> : null}
                                    {typeof p.reveal_count === 'number' ? <span>{p.reveal_count} revealed</span> : null}
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </PolisShell>
        );
    }

    const read = await safeGridRead<PolisBillsResponse>(
        `${GRID_ORIGIN}/api/v1/polis/bills`,
        { cache: 'no-store', headers },
    );
    const bills: PolisBillSummary[] = readData(read)?.bills ?? [];

    return (
        <PolisShell tab={tab}>
            {read.state === 'refused' ? (
                <InsideGridNotice />
            ) : bills.length === 0 ? (
                <p className="text-sm text-[#6a6a76]">{COPY.POLIS_EMPTY}</p>
            ) : (
                <ul className="space-y-4">
                    {bills.map((bill) => (
                        <li
                            key={bill.id}
                            className="bg-[#15151a] border border-[#2a2a34] border-l-4 border-l-[#6bd968] rounded p-6"
                        >
                            <a href={`/portal/polis/${bill.id}`} className="block group">
                                <h2 className="text-xl font-semibold text-[#e8e8ec] group-hover:text-[#6bd968] mb-2">
                                    {bill.title}
                                </h2>
                            </a>
                            <div className="flex items-center gap-4 text-xs text-[#6a6a76] font-mono mb-2">
                                <span>Sponsor: {bill.sponsor.display_name}</span>
                                <span>{bill.cosponsors_count} cosponsor{bill.cosponsors_count !== 1 ? 's' : ''}</span>
                                <span className="uppercase tracking-widest">{bill.session_status}</span>
                            </div>
                            {bill.tallied && bill.tally && (
                                <div className="flex items-center gap-4 text-xs font-mono mt-2">
                                    <span className="text-[#6bd968]">{bill.tally.yes} yes</span>
                                    <span className="text-[#c084fc]">{bill.tally.no} no</span>
                                    <span className="text-[#6a6a76]">{bill.tally.abstain} abstain</span>
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </PolisShell>
    );
}

function PolisShell({ tab, children }: { tab: PolisTab; children: React.ReactNode }) {
    return (
        <main className="bg-[#0a0a0c] min-h-screen px-8 py-8 max-w-[960px] mx-auto">
            <h1 className="text-xl font-semibold text-[#e8e8ec] mb-2">Genesis Polis</h1>
            <p className="text-sm text-[#9a9aa6] mb-6">
                Laws in force, legislative bills, and governance proposals of the Genesis Grid Polis.
            </p>

            <nav aria-label="Polis sections" className="mb-8 flex gap-1 border-b border-[#2a2a34]">
                {TABS.map((t) => {
                    const active = t.key === tab;
                    return (
                        <a
                            key={t.key}
                            href={t.href}
                            aria-current={active ? 'page' : undefined}
                            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                                active
                                    ? 'border-[#6bd968] text-[#6bd968]'
                                    : 'border-transparent text-[#9a9aa6] hover:text-[#e8e8ec]'
                            }`}
                        >
                            {t.label}
                        </a>
                    );
                })}
            </nav>

            {children}

            <div className="mt-8">
                <a href="/portal" className="text-sm text-[#6bd968] hover:underline">
                    ← Back to Portal
                </a>
            </div>
        </main>
    );
}
